import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Label, Row, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { historyBars, historySummary, monthLabel, type MonthlySpend } from '~/features/budget/logic/spendHistory';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Height of the bar area; figures above the bars get LABEL_ROOM on top. */
const PLOT_HEIGHT = 120;
const LABEL_ROOM = 22;

/**
 * Columns share the card's full width; below MIN_COLUMN each they stop
 * shrinking and the chart scrolls instead. The bar is half its column, capped.
 */
const MIN_COLUMN = 48;
const MAX_BAR = 36;
const GAP = 6;
/** Strip right of the plot holding the "avg" / "plan" tags. */
const GUTTER = 38;
const TAG_HEIGHT = 22;
/** Lines are their tag's colour, faded so the bars stay the first read. */
const LINE_FADE = 0.3;
/** The plan line: thin and faded yellow — a reference, not a mark. */
const PLAN_FADE = 0.3;

/** Two-digit hex alpha suffixes for theme colours. */
const FADE = '40';
const TINT = '22';

/**
 * A bill's month-by-month spend, drawn as content for a card the caller owns
 * (the bill screen puts this and the payment history in ONE card).
 *
 *   [↘] Oct was 12% lower than usual — 4.2K less.
 *        35K   31K
 *        ▇▇    ▇▇        - - - plan line
 *        Sep   Oct
 *              ▼12%
 *   ── Plan 35K   ● Over plan
 *   [ USUAL 33K ] [ RANGE 31K–35K ] [ VS PLAN −6% ]
 *
 * Slim bars in the accent colour, a vertical gradient so they read as soft
 * rather than as solid blocks; the selected month is full strength, the rest
 * faded. A month over the plan turns red — the one colour that means "look".
 * The plan is a dashed line explained in the legend, never a tag drawn on top
 * of a bar's figure. The scale includes the plan, so the line always lands
 * inside the plot.
 *
 * Renders nothing below two months — one bar compares with nothing.
 */
export function SpendHistoryChart({
  months,
  budgetMinor,
  currentPeriod,
  income = false,
}: {
  months: readonly MonthlySpend[];
  budgetMinor?: number | null;
  /** The month being viewed, drawn full strength. */
  currentPeriod?: string;
  /** Income line: more is good, and "over plan" is not a warning. */
  income?: boolean;
}) {
  const { colors, space, radius } = useTheme();
  const bars = historyBars(months, { budgetMinor, currentPeriod });
  const scroller = useRef<ScrollView>(null);
  /** Measured width of the chart row — the columns divide it. */
  const [width, setWidth] = useState(0);
  const [offset, setOffset] = useState(Number.MAX_SAFE_INTEGER);
  if (bars.length === 0) return null;

  const n = bars.length;
  const fitted = width > 0 ? (width - (n - 1) * GAP) / n : MIN_COLUMN;
  // (width is the ScrollView's, already net of the tag strip beside it.)
  const COLUMN = Math.max(fitted, MIN_COLUMN);
  const BAR = Math.min(Math.round(COLUMN * 0.5), MAX_BAR);
  const STEP = COLUMN + GAP;
  const scrollable = width > 0 && fitted < MIN_COLUMN;
  const visible = scrollable ? Math.max(Math.floor((width + GAP) / STEP), 1) : n;
  const maxOffset = Math.max(n - visible, 0);
  const at = Math.min(offset, maxOffset);

  const summary = historySummary(months)!;
  const plan = budgetMinor && budgetMinor > 0 ? budgetMinor : null;
  const peak = Math.max(...bars.map((b) => b.totalMinor), 0);
  // Include the plan in the scale unless it's wildly above everything spent.
  const scaleMax = Math.max(peak, plan && plan <= peak * 2 ? plan : 0) || 1;
  const planAt = plan && plan <= peak * 2 ? plan / scaleMax : null;
  const avgAt = summary.averageMinor > 0 ? summary.averageMinor / scaleMax : null;
  const hasCurrent = bars.some((b) => b.current);
  const short = (minor: number) => formatMoney(minor, { compact: true, showCurrency: false });
  const lineTags: { key: string; label: string; value: string; color: string; bottom: number }[] = [];
  if (avgAt !== null) {
    lineTags.push({ key: 'avg', label: 'avg', value: short(summary.averageMinor), color: colors.inkMuted, bottom: avgAt * PLOT_HEIGHT });
  }
  if (planAt !== null && plan) {
    lineTags.push({ key: 'plan', label: 'plan', value: short(plan), color: colors.pending, bottom: planAt * PLOT_HEIGHT });
  }
  if (lineTags.length === 2) {
    const [lo, hi] = [...lineTags].sort((a, b) => a.bottom - b.bottom);
    const gap = hi.bottom - lo.bottom;
    if (gap < TAG_HEIGHT) {
      const push = (TAG_HEIGHT - gap) / 2;
      hi.bottom += push;
      lo.bottom -= push;
    }
  }
  for (const tag of lineTags) {
    tag.bottom = Math.min(Math.max(tag.bottom, TAG_HEIGHT / 2), PLOT_HEIGHT + LABEL_ROOM - TAG_HEIGHT / 2);
  }
  const isOver = (total: number) => !income && plan !== null && total > plan * 1.02;
  const anyOver = bars.some((b) => isOver(b.totalMinor));
  const plotWidth = bars.length * COLUMN + (bars.length - 1) * GAP;

  const step = (direction: 1 | -1) => {
    const next = Math.min(Math.max(at + direction, 0), maxOffset);
    setOffset(next);
    scroller.current?.scrollTo({ x: next * STEP, animated: true });
  };

  const latest = bars[bars.length - 1];
  const takeaway = (() => {
    const name = monthLabel(latest.period);
    if (summary.vsAveragePct === null) return null;
    const pct = Math.abs(summary.vsAveragePct);
    if (pct < 5) {
      return { text: `${name} was right on your usual.`, color: colors.accent, icon: 'checkmark' as const };
    }
    const up = summary.vsAveragePct > 0;
    const good = income ? up : !up;
    return {
      text: `${name} was ${pct}% ${up ? 'higher' : 'lower'} than usual — ${formatMoney(Math.abs(summary.vsAverageMinor), { compact: true })} ${up ? 'more' : 'less'}.`,
      color: good ? colors.completed : colors.danger,
      icon: up ? ('trending-up' as const) : ('trending-down' as const),
    };
  })();

  const steady = summary.lowMinor === summary.highMinor;
  const vsPlanPct = plan ? Math.round((summary.averageMinor / plan - 1) * 100) : null;
  const stats: { label: string; value: string; color?: string}[] = [
    { label: 'USUAL', value: formatMoney(summary.averageMinor, { compact: true }) },
    {
      label: 'RANGE',
      value: steady
        ? 'Steady'
        : `${formatMoney(summary.lowMinor, { compact: true, showCurrency: false })}–${formatMoney(summary.highMinor, { compact: true, showCurrency: false })}`,
    },
  ];
  if (vsPlanPct !== null) {
    const good = Math.abs(vsPlanPct) < 3 ? null : income ? vsPlanPct > 0 : vsPlanPct < 0;
    stats.push({
      label: 'VS PLAN',
      value: Math.abs(vsPlanPct) < 3 ? 'On plan' : `${vsPlanPct > 0 ? '+' : '−'}${Math.abs(vsPlanPct)}%`,
      color: good === null ? colors.ink : good ? colors.completed : colors.danger,
    });
  }

  return (
    <View style={{ gap: space.md }}>
      {takeaway ? (
        <Row gap={space.sm} align="center">
          <View
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: takeaway.color + TINT,
            }}
          >
            <Ionicons name={takeaway.icon} size={16} color={takeaway.color} />
          </View>
          <Text variant="small" style={{ flex: 1, fontWeight: '600' }}>
            {takeaway.text}
          </Text>
        </Row>
      ) : null}

      <Row gap={space.xs} align="center">
        {scrollable ? (
          <Pressable
            onPress={() => step(-1)}
            disabled={at <= 0}
            accessibilityRole="button"
            accessibilityLabel="Earlier months"
            hitSlop={8}
            style={{ opacity: at <= 0 ? 0.25 : 1 }}
          >
            <Ionicons name="chevron-back" size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}

        <ScrollView
          horizontal
          ref={scroller}
          showsHorizontalScrollIndicator={false}
          scrollEnabled={scrollable}
          onLayout={(event) => {
            setWidth(event.nativeEvent.layout.width);
            scroller.current?.scrollToEnd({ animated: false });
          }}
          onScroll={(event) => setOffset(Math.round(event.nativeEvent.contentOffset.x / STEP))}
          scrollEventThrottle={16}
          style={{ flex: 1 }}
        >
          <View style={{ width: plotWidth }}>
            <View style={{ height: PLOT_HEIGHT + LABEL_ROOM, justifyContent: 'flex-end' }}>
              <View style={{ height: PLOT_HEIGHT }}>
                {/* Faint gridlines and a baseline give the bars a floor to stand on. */}
                {[0.5, 1]
                  // A gridline under the avg/plan line would grey it out — skip it.
                  .filter((g) => ![avgAt, planAt].some((at) => at !== null && Math.abs(at - g) * PLOT_HEIGHT < 4))
                  .map((g) => (
                  <View
                    key={g}
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: g * PLOT_HEIGHT,
                      height: 1,
                      backgroundColor: colors.hairline,
                      opacity: 0.5,
                    }}
                  />
                ))}
                <View
                  style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1, backgroundColor: colors.hairline }}
                />
                {/* The average: a faint grey dashed line, so "is this month normal?"
                    reads off the bars without competing with the plan line. */}
                {avgAt !== null ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: -4,
                      right: -4,
                      bottom: avgAt * PLOT_HEIGHT,
                    }}
                  >
                    <Dashes color={colors.inkMuted} thickness={1} opacity={LINE_FADE} />
                  </View>
                ) : null}
                {planAt !== null ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: -4,
                      right: -4,
                      bottom: planAt * PLOT_HEIGHT,
                    }}
                  >
                    <Dashes color={colors.pending} thickness={1} opacity={PLAN_FADE} />
                  </View>
                ) : null}

                {/* Bars after the lines and on top, so avg/plan run BEHIND them. */}
                <Row gap={GAP} align="flex-end" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 3 }}>
                  {bars.map((bar) => {
                    const over = isOver(bar.totalMinor);
                    const base = over ? colors.danger : colors.accent;
                    const strong = bar.current || !hasCurrent;
                    const h = Math.max((bar.totalMinor / scaleMax) * PLOT_HEIGHT, 4);
                    return (
                      <View key={bar.period} style={{ width: COLUMN, alignItems: 'center' }}>
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.7}
                          variant="caption"
                          style={{
                            // Card-coloured patch so the avg/plan lines pass BEHIND the figure.
                            backgroundColor: colors.surface,
                            paddingHorizontal: 3,
                            marginBottom: 5,
                            fontSize: 12,
                            fontWeight: '700',
                            color: over ? colors.danger : strong ? colors.ink : colors.inkSecondary,
                            fontVariant: ['tabular-nums'],
                          }}
                        >
                          {formatMoney(bar.totalMinor, { compact: true, showCurrency: false })}
                        </Text>
                        {/* Solid card-coloured backing: the gradient is translucent, and
                            without it the avg/plan lines showed through the bar. */}
                        <View
                          style={{
                            width: BAR,
                            height: h,
                            borderRadius: 7,
                            borderBottomLeftRadius: 3,
                            borderBottomRightRadius: 3,
                            overflow: 'hidden',
                            backgroundColor: colors.surface,
                          }}
                        >
                          <LinearGradient
                            accessibilityLabel={`${bar.label}, ${formatMoney(bar.totalMinor)}${over ? ', over plan' : ''}`}
                            colors={strong ? [base, base + '99'] : [base + '99', base + FADE]}
                            style={{ flex: 1 }}
                          />
                        </View>
                      </View>
                    );
                  })}
                </Row>
              </View>
            </View>

            <Row gap={GAP} style={{ marginTop: space.sm }} align="flex-start">
              {bars.map((bar) => {
                const pct = bar.changePct;
                const up = (bar.changeMinor ?? 0) > 0;
                const good = income ? up : !up;
                const show = pct !== null && Math.abs(pct) >= 1;
                return (
                  <View key={bar.period} style={{ width: COLUMN, alignItems: 'center', gap: 2 }}>
                    <Text
                      variant="caption"
                      numberOfLines={1}
                      style={{
                        fontSize: 12,
                        fontWeight: bar.current ? '800' : '600',
                        color: bar.current ? colors.ink : colors.inkSecondary,
                      }}
                    >
                      {bar.label}
                    </Text>
                    <Text
                      variant="caption"
                      numberOfLines={1}
                      style={{
                        fontSize: 10,
                        fontWeight: '700',
                        color: show ? (good ? colors.completed : colors.danger) : 'transparent',
                      }}
                    >
                      {show ? `${up ? '▲' : '▼'}${Math.abs(pct!)}%` : '·'}
                    </Text>
                  </View>
                );
              })}
            </Row>
          </View>
        </ScrollView>

        {/*
          Line labels, in their own strip right of the plot so they never sit
          on a bar's figure. Each tag is centred on its line's height; when avg
          and plan land close together they're nudged apart to stay legible.
        */}
        {lineTags.length > 0 ? (
          <View style={{ width: GUTTER, height: PLOT_HEIGHT + LABEL_ROOM, alignSelf: 'flex-start' }}>
            {lineTags.map((tag) => (
              <View
                key={tag.key}
                style={{ position: 'absolute', left: 4, right: 0, bottom: tag.bottom - TAG_HEIGHT / 2, height: TAG_HEIGHT, justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 9, lineHeight: 10, fontWeight: '700', color: tag.color }}>{tag.label}</Text>
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  style={{ fontSize: 10, lineHeight: 12, fontWeight: '700', color: tag.color, fontVariant: ['tabular-nums'] }}
                >
                  {tag.value}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {scrollable ? (
          <Pressable
            onPress={() => step(1)}
            disabled={at >= maxOffset}
            accessibilityRole="button"
            accessibilityLabel="Later months"
            hitSlop={8}
            style={{ opacity: at >= maxOffset ? 0.25 : 1 }}
          >
            <Ionicons name="chevron-forward" size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </Row>

      {/* No Avg/Plan legend: each line is labelled at its right end in the chart. */}
      {anyOver ? (
        <Row gap={space.lg} justify="center">
          {anyOver ? (
            <Row gap={6} align="center">
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger }} />
              <Text variant="caption" tone="muted">
                Over plan
              </Text>
            </Row>
          ) : null}
        </Row>
      ) : null}

      <Row gap={space.sm}>
        {stats.map((stat) => (
          <View
            key={stat.label}
            style={{
              flex: 1,
              gap: 2,
              paddingVertical: space.sm,
              paddingHorizontal: space.md,
              borderRadius: radius.md,
              backgroundColor: colors.surfaceSunken,
            }}
          >
            <Label>{stat.label}</Label>
            <Text
              variant="small"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              color={stat.color ?? colors.ink}
              style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}
            >
              {stat.value}
            </Text>
          </View>
        ))}
      </Row>
    </View>
  );
}

/**
 * A horizontal dashed line built from segments. iOS ignores `borderStyle:
 * 'dashed'` on a single-side border, which left the avg/plan lines invisible.
 * Fills its parent's width; extra segments are clipped.
 */
function Dashes({ color, thickness, opacity }: { color: string; thickness: number; opacity: number }) {
  return (
    <View style={{ flexDirection: 'row', overflow: 'hidden', height: thickness, opacity, gap: 3 }}>
      {Array.from({ length: 80 }, (_, i) => (
        <View key={i} style={{ width: 5, height: thickness, borderRadius: thickness / 2, backgroundColor: color }} />
      ))}
    </View>
  );
}
