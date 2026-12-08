import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { formatMoney, type Minor } from '~/shared/lib/money';
import { formatPeriod } from '~/features/budget/logic/planning';
import {
  selectMonthInsights,
  selectRatios,
  selectTotalIncome,
  useAppStore,
} from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const k = (minor: Minor) => formatMoney(minor, { compact: true });
const pct = (part: number, whole: number) => (whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0);

/**
 * The month in detail — opened by tapping Home's headline card or "This month".
 *
 * Home shows the verdict; this explains it — as pictures first, words second.
 * Each block leads with one figure and one coloured word that says what to do
 * (save, slow down, pay next), and the bars carry the rest:
 *   1. Where the income goes: one split bar (debt · living · free).
 *   2. What is still to pay, as a due-day timeline.
 *   3. Budget pace: spent bar against a "today" marker, and the safe daily figure.
 *   4. Lines over plan.  5. Spend by category.  6. Daily pace vs last month.
 * Every figure is per line (see `monthInsights`), so an overspend shows as an
 * overspend instead of quietly shrinking "still to pay".
 */
export default function MonthScreen() {
  const closeModal = useModalClose();
  const router = useRouter();
  const { colors, space, radius } = useTheme();
  const state = useAppStore();
  const month = useMemo(() => selectMonthInsights(state), [state]);
  const ratios = useMemo(() => selectRatios(state), [state]);
  const income = useMemo(() => selectTotalIncome(state), [state]);
  const left = ratios.disposableMinor;
  const debt = ratios.loanMinor;
  const living = Math.max(0, income - left - debt);
  const maxCat = Math.max(1, ...month.categories.map((c) => Math.max(c.plannedMinor, c.spentMinor)));
  const pm = Number(state.period.split('-')[1]);
  const monthShort = MONTHS[pm - 1] ?? '';
  const current = month.dayOfMonth > 0 && month.daysLeft > 0;

  // ── 1. The plan's verdict, one word. ──
  const planVerdict: Verdict =
    income <= 0
      ? { icon: 'help-circle', fg: colors.inkSecondary, bg: colors.surfaceSunken, word: 'No income yet' }
      : left < 0
        ? { icon: 'alert-circle', fg: colors.danger, bg: colors.dangerSoft, word: 'Over income' }
        : ratios.freePct >= 20
          ? { icon: 'checkmark-circle', fg: colors.completed, bg: colors.completedSoft, word: 'Room to save' }
          : { icon: 'warning', fg: colors.pending, bg: colors.pendingSoft, word: 'Tight' };
  const splitWhole = Math.max(income, debt + living);
  const segments = [
    { key: 'Debt', minor: debt, color: colors.pending },
    { key: 'Living', minor: living, color: colors.accent },
    { key: 'Free', minor: Math.max(0, left), color: colors.completed },
  ];

  // ── 3. Pace. ──
  const pace = month.pacePts;
  const paceVerdict: Verdict | null =
    pace == null
      ? null
      : pace > 5
        ? { icon: 'speedometer', fg: pace > 10 ? colors.danger : colors.pending, bg: pace > 10 ? colors.dangerSoft : colors.pendingSoft, word: 'Spending too fast' }
        : pace < -5
          ? { icon: 'leaf', fg: colors.completed, bg: colors.completedSoft, word: 'Comfortably slow' }
          : { icon: 'checkmark-circle', fg: colors.completed, bg: colors.completedSoft, word: 'On pace' };
  const budgetsUsedPct = pct(month.budgets.spentMinor, month.budgets.plannedMinor);
  const usedUp = month.budgets.plannedMinor > 0 && month.budgets.netLeftMinor <= 0;
  const budgetFill = usedUp ? colors.danger : paceVerdict?.fg ?? colors.accent;

  // ── 6. Budget spending vs last month, both cut at the same day. ──
  const thisToDate = month.dayOfMonth > 0 ? month.budgetSpentToDateMinor : null;
  const lastToDate = month.lastMonthToDateMinor;
  const vsLast =
    thisToDate != null && lastToDate != null && lastToDate > 0
      ? Math.round(((thisToDate - lastToDate) / lastToDate) * 100)
      : null;
  const compareMax = Math.max(1, thisToDate ?? 0, lastToDate ?? 0);

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      eyebrow="This month"
      title={formatPeriod(state.period)}
      icon="pie-chart-outline"
      iconColor={colors.accent}
      scroll
    >
      {/* 1. Where the income goes. */}
      <Surface style={{ gap: space.md }}>
        <Row justify="space-between" align="center">
          <Label>WHERE THE INCOME GOES</Label>
          <Pill v={planVerdict} />
        </Row>
        <View style={{ gap: 2 }}>
          <Text variant="caption" tone="secondary">
            {left >= 0 ? 'Left after the plan' : 'Plan is over income by'}
          </Text>
          <Text variant="title" color={left >= 0 ? colors.completed : colors.danger} style={{ fontVariant: ['tabular-nums'] }}>
            {formatMoney(Math.abs(left))}
          </Text>
          <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {`of ${formatMoney(income)} income`}
          </Text>
        </View>
        {splitWhole > 0 ? (
          <>
            <View
              style={{
                flexDirection: 'row',
                height: 12,
                borderRadius: 999,
                overflow: 'hidden',
                backgroundColor: colors.surfaceSunken,
                gap: 2,
              }}
            >
              {segments
                .filter((s) => s.minor > 0)
                .map((s) => (
                  <View key={s.key} style={{ width: `${pct(s.minor, splitWhole)}%`, backgroundColor: s.color }} />
                ))}
            </View>
            <Row gap={space.sm} align="stretch">
              {segments.map((s) => (
                <View key={s.key} style={{ flex: 1, gap: 2 }}>
                  <Row gap={6} align="center">
                    <View style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: s.color }} />
                    <Text variant="label" tone="muted">
                      {s.key.toUpperCase()}
                    </Text>
                  </Row>
                  <Text variant="figure" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                    {k(s.minor)}
                  </Text>
                  <Text variant="caption" tone="muted">{`${Math.round(pct(s.minor, income))}%`}</Text>
                </View>
              ))}
            </Row>
          </>
        ) : null}
        {left < 0 ? (
          <Hint icon="cut-outline" color={colors.danger}>
            Trim a budget or move a payment
          </Hint>
        ) : ratios.freePct >= 20 ? (
          <Hint icon="arrow-forward-circle-outline" color={colors.completed}>
            {`Move ${k(left)} to savings`}
          </Hint>
        ) : null}
      </Surface>

      {/* 2. Still to pay, as a due-day timeline. */}
      <Surface style={{ gap: space.md }}>
        <Row justify="space-between" align="center">
          <Label>STILL TO PAY</Label>
          <Text variant="figureLarge" color={month.stillToPayMinor > 0 ? colors.pending : colors.completed}>
            {month.stillToPayMinor > 0 ? k(month.stillToPayMinor) : 'All paid'}
          </Text>
        </Row>
        <Row gap={space.sm} align="stretch">
          <MiniTile
            label="BILLS"
            value={k(month.bills.dueMinor)}
            progress={pct(month.bills.paidCount, month.bills.count)}
            note={`${month.bills.paidCount} of ${month.bills.count} paid`}
            fill={colors.completed}
          />
          <MiniTile
            label="IN BUDGETS"
            value={k(month.budgets.leftMinor)}
            progress={pct(month.budgets.leftMinor, month.budgets.plannedMinor)}
            note="still to spend"
            fill={colors.accent}
          />
        </Row>
        {month.bills.next.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Divider />
            {month.bills.next.slice(0, 6).map((bill) => {
              const dated = !bill.yearly && bill.dueDay != null && bill.dueDay > 0;
              const late = current && dated && bill.dueDay! < month.dayOfMonth;
              const soon = current && dated && !late && bill.dueDay! - month.dayOfMonth <= 3;
              const tone = late ? colors.danger : soon ? colors.pending : colors.inkSecondary;
              const wash = late ? colors.dangerSoft : soon ? colors.pendingSoft : colors.surfaceSunken;
              return (
                <Row key={`${bill.name}-${bill.dueDay}`} gap={space.md} align="center">
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: radius.md,
                      backgroundColor: wash,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {dated ? (
                      <>
                        <Text variant="figure" color={tone} style={{ lineHeight: 17 }}>
                          {bill.dueDay}
                        </Text>
                        <Text variant="label" color={tone} style={{ fontSize: 9, lineHeight: 11 }}>
                          {monthShort.toUpperCase()}
                        </Text>
                      </>
                    ) : (
                      <Ionicons name={bill.yearly ? 'calendar-outline' : 'time-outline'} size={16} color={tone} />
                    )}
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {bill.name}
                    </Text>
                    {late || soon || bill.yearly ? (
                      <Text variant="caption" color={tone} style={{ fontWeight: late || soon ? '700' : '500' }}>
                        {late ? 'Overdue' : soon ? 'Due soon' : 'Yearly · this month’s set-aside'}
                      </Text>
                    ) : null}
                  </View>
                  <Text variant="figure" style={{ fontVariant: ['tabular-nums'] }}>
                    {k(bill.amountMinor)}
                  </Text>
                </Row>
              );
            })}
            {month.bills.next.length > 6 ? (
              <Text variant="caption" tone="muted">{`+ ${month.bills.next.length - 6} more`}</Text>
            ) : null}
          </View>
        ) : null}
      </Surface>

      {/* 3. Budget pace and the daily figure. */}
      {month.budgets.plannedMinor > 0 ? (
        <Surface style={{ gap: space.md }}>
          <Row justify="space-between" align="center">
            <Label>BUDGET PACE</Label>
            {usedUp ? (
              <Pill v={{ icon: 'alert-circle', fg: colors.danger, bg: colors.dangerSoft, word: 'Used up' }} />
            ) : paceVerdict ? (
              <Pill v={paceVerdict} />
            ) : null}
          </Row>
          <View style={{ gap: space.xs }}>
            <View style={{ height: 10, borderRadius: 999, backgroundColor: colors.surfaceSunken, overflow: 'hidden' }}>
              <View style={{ width: `${budgetsUsedPct}%`, height: '100%', borderRadius: 999, backgroundColor: budgetFill }} />
              {current ? (
                <View
                  style={{
                    position: 'absolute',
                    left: `${(month.dayOfMonth / month.daysInMonth) * 100}%`,
                    top: 0,
                    bottom: 0,
                    width: 2,
                    backgroundColor: colors.ink,
                  }}
                />
              ) : null}
            </View>
            <Row justify="space-between">
              <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                {`${k(month.budgets.spentMinor)} spent`}
              </Text>
              {current ? (
                <Text variant="caption" tone="muted">{`| today, day ${month.dayOfMonth}`}</Text>
              ) : null}
              <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                {`of ${k(month.budgets.plannedMinor)}`}
              </Text>
            </Row>
          </View>
          {month.perDayMinor != null ? (
            <Row
              gap={space.md}
              align="center"
              style={{ backgroundColor: colors.surfaceSunken, borderRadius: radius.md, padding: space.md }}
            >
              <Ionicons name="wallet-outline" size={20} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text variant="label" tone="muted">
                  SAFE TO SPEND A DAY
                </Text>
                <Text variant="caption" tone="secondary">
                  {`for the ${month.daysLeft} ${month.daysLeft === 1 ? 'day' : 'days'} left`}
                </Text>
              </View>
              <Text
                variant="figureLarge"
                color={month.budgets.netLeftMinor > 0 ? colors.ink : colors.danger}
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {k(month.perDayMinor)}
              </Text>
            </Row>
          ) : null}
        </Surface>
      ) : null}

      {/* 4. Over plan. */}
      {month.over.length > 0 ? (
        <Surface style={{ gap: space.sm }}>
          <Row justify="space-between" align="center">
            <Row gap={6} align="center">
              <Ionicons name="alert-circle" size={14} color={colors.danger} />
              <Label color={colors.danger}>OVER PLAN</Label>
            </Row>
            <Text variant="figure" color={colors.danger}>
              +{k(month.overMinor)}
            </Text>
          </Row>
          {month.over.map((o) => (
            <Row key={`${o.categoryName}-${o.name}`} gap={space.sm}>
              <Text variant="small" style={{ flex: 1 }} numberOfLines={1}>
                {o.name}
                <Text variant="caption" tone="muted">{`  ${o.categoryName}`}</Text>
              </Text>
              <Text variant="small" color={colors.danger} style={{ fontWeight: '700' }}>
                +{k(o.overMinor)}
              </Text>
            </Row>
          ))}
          <Text variant="caption" tone="muted">
            No plan on a line = all of it counts as over.
          </Text>
        </Surface>
      ) : null}

      {/* 5. Where it went, by category: spent against plan. */}
      {month.categories.length > 0 ? (
        <Surface style={{ gap: space.md }}>
          <Row justify="space-between" align="center">
            <Label>WHERE IT WENT</Label>
            <Row gap={space.md} align="center">
              <Swatch color={colors.hairlineStrong} label="Plan" />
              <Swatch color={colors.accent} label="Spent" />
            </Row>
          </Row>
          {month.categories.map((c) => {
            const over = c.spentMinor > c.plannedMinor && c.plannedMinor > 0;
            return (
              <View key={c.name} style={{ gap: 4 }}>
                <Row justify="space-between">
                  <Text variant="small" numberOfLines={1} style={{ flex: 1 }}>
                    {c.name}
                  </Text>
                  <Text variant="caption" color={over ? colors.danger : colors.inkSecondary} style={{ fontVariant: ['tabular-nums'] }}>
                    {`${k(c.spentMinor)} / ${k(c.plannedMinor)}`}
                  </Text>
                </Row>
                <View style={{ height: 6, borderRadius: 999, backgroundColor: colors.surfaceSunken, overflow: 'hidden' }}>
                  <View
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${pct(c.plannedMinor, maxCat)}%`,
                      backgroundColor: colors.hairlineStrong,
                    }}
                  />
                  <View
                    style={{
                      width: `${pct(c.spentMinor, maxCat)}%`,
                      height: '100%',
                      backgroundColor: over ? colors.danger : colors.accent,
                    }}
                  />
                </View>
              </View>
            );
          })}
        </Surface>
      ) : null}

      {/* 6. Daily spend vs last month. */}
      <Surface style={{ gap: space.md }}>
        <Row justify="space-between" align="center">
          <Label>BUDGETS VS LAST MONTH</Label>
          {vsLast != null ? (
            <Pill
              v={
                vsLast > 0
                  ? { icon: 'arrow-up', fg: colors.pending, bg: colors.pendingSoft, word: `${vsLast}% more` }
                  : vsLast < 0
                    ? { icon: 'arrow-down', fg: colors.completed, bg: colors.completedSoft, word: `${-vsLast}% less` }
                    : { icon: 'remove', fg: colors.inkSecondary, bg: colors.surfaceSunken, word: 'Same' }
              }
            />
          ) : null}
        </Row>
        {lastToDate != null && thisToDate != null ? (
          <View style={{ gap: space.sm }}>
            <PaceBar label="This month" minor={thisToDate} max={compareMax} color={colors.accent} />
            <PaceBar label="Last month" minor={lastToDate} max={compareMax} color={colors.hairlineStrong} />
            <Text variant="caption" tone="muted">
              {`Both to day ${month.dayOfMonth} · last month ended at ${k(month.lastMonthSpentMinor ?? 0)} · bills not included`}
            </Text>
          </View>
        ) : (
          <Text variant="small" tone="muted">
            Not set — nothing logged last month
          </Text>
        )}
      </Surface>

      <Button
        label="Open the full plan"
        variant="secondary"
        icon="list-outline"
        onPress={() => {
          closeModal();
          router.navigate('/(tabs)/list');
        }}
      />
    </BottomSheet>
  );
}

interface Verdict {
  icon: IconName;
  fg: string;
  bg: string;
  word: string;
}

/** A status word with its icon on a soft wash — the block's decision at a glance. */
function Pill({ v }: { v: Verdict }) {
  const { space } = useTheme();
  return (
    <Row
      gap={4}
      align="center"
      style={{ backgroundColor: v.bg, borderRadius: 999, paddingHorizontal: space.sm, paddingVertical: 3 }}
    >
      <Ionicons name={v.icon} size={13} color={v.fg} />
      <Text variant="caption" color={v.fg} style={{ fontWeight: '700' }}>
        {v.word}
      </Text>
    </Row>
  );
}

/** The one thing to do next, under a block. */
function Hint({ icon, color, children }: { icon: IconName; color: string; children: React.ReactNode }) {
  return (
    <Row gap={6} align="center">
      <Ionicons name={icon} size={15} color={color} />
      <Text variant="small" color={color} style={{ fontWeight: '700' }}>
        {children}
      </Text>
    </Row>
  );
}

function MiniTile({
  label,
  value,
  note,
  progress,
  fill,
}: {
  label: string;
  value: string;
  note: string;
  progress: number;
  fill: string;
}) {
  const { colors, space, radius } = useTheme();
  return (
    <View style={{ flex: 1, gap: 4, backgroundColor: colors.surfaceSunken, borderRadius: radius.md, padding: space.md }}>
      <Text variant="label" tone="muted">
        {label}
      </Text>
      <Text variant="figure" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
        {value}
      </Text>
      <View style={{ height: 4, borderRadius: 999, backgroundColor: colors.hairline, overflow: 'hidden' }}>
        <View style={{ width: `${progress}%`, height: '100%', backgroundColor: fill }} />
      </View>
      <Text variant="caption" tone="muted" numberOfLines={1}>
        {note}
      </Text>
    </View>
  );
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <Row gap={4} align="center">
      <View style={{ width: 10, height: 6, borderRadius: 999, backgroundColor: color }} />
      <Text variant="caption" tone="muted">
        {label}
      </Text>
    </Row>
  );
}

function PaceBar({ label, minor, max, color }: { label: string; minor: Minor | null; max: number; color: string }) {
  const { colors, space } = useTheme();
  return (
    <Row gap={space.sm} align="center">
      <Text variant="caption" tone="secondary" style={{ width: 76 }}>
        {label}
      </Text>
      <View style={{ flex: 1, height: 8, borderRadius: 999, backgroundColor: colors.surfaceSunken, overflow: 'hidden' }}>
        <View style={{ width: `${pct(minor ?? 0, max)}%`, height: '100%', borderRadius: 999, backgroundColor: color }} />
      </View>
      <Text variant="small" style={{ fontWeight: '700', minWidth: 64, textAlign: 'right', fontVariant: ['tabular-nums'] }}>
        {minor != null ? k(minor) : 'Not set'}
      </Text>
    </Row>
  );
}
