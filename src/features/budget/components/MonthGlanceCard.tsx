import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import type { BudgetFit } from '~/features/budget/logic/budgetFit';
import { View } from 'react-native';
import { monthGlance, type GlanceStatus, type WatchLine } from '~/features/budget/logic/monthGlance';
import type { MonthInsights } from '~/features/budget/logic/monthInsights';
import { Button, Label, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney, type Minor } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const k = (minor: Minor) => formatMoney(minor, { compact: true, showCurrency: false });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = { fontVariant: ['tabular-nums' as const] };

/**
 * Home's "This month" — the spending side, as decisions:
 *   1. How much is left to spend, and is the month on track? (status word + icon)
 *   2. Am I ahead of the calendar? (bar with an "expected by today" tick)
 *   3. What a day have I been spending vs what a day still lasts?
 *   4. Am I spending more than last month by this same day?
 *   5. Which budgets need attention? (per line, with its category)
 *   6. Which budgets are the wrong size, judged on the last finished months
 *      (raise / lower in one tap — `budgetFit`).
 *   7. Loans & cards, then other bills: what is still due, and the next one.
 *      Debt is never part of "left to spend": it is fixed, not paced, and a
 *      card payment settles purchases already counted where they were made.
 * All the arithmetic lives in `monthGlance` (tested); this only lays it out.
 */
export function MonthGlanceCard({
  month,
  period,
  fits = [],
  onApplyFit,
  onPress,
}: {
  /** Budgets the last finished months say are the wrong size. */
  fits?: readonly BudgetFit[];
  onApplyFit?: (fit: BudgetFit) => void;
  month: MonthInsights & { budgetSpentToDateMinor: Minor; lastMonthToDateMinor: Minor | null };
  /** YYYY-MM */
  period: string;
  onPress: () => void;
}) {
  const { colors, space, radius } = useTheme();
  const g = useMemo(() => monthGlance(month), [month]);
  const monthShort = MONTHS[Number(period.split('-')[1]) - 1] ?? '';
  const tone = statusTone(g.status, colors);
  const { bills, debt } = month;
  // Bills OTHER than loans and cards; debt gets its own row.
  const other = {
    count: bills.count - debt.count,
    paid: bills.paidCount - debt.paidCount,
    dueMinor: bills.dueMinor - debt.dueMinor,
  };
  const nextOf = (isDebt: boolean) => {
    const pool = bills.next.filter((b) => Boolean(b.isDebt) === isDebt);
    return pool.find((b) => !b.yearly) ?? pool[0];
  };
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const shownFits = fits.filter((f) => !hidden.has(f.id)).slice(0, 2);

  // The one sentence that turns the two daily figures into a decision.
  let paceLine: string | null = null;
  if (g.status === 'fast' && g.runOutDay != null)
    paceLine = `At ${k(g.avgPerDayMinor ?? 0)} a day, budgets run out around ${g.runOutDay} ${monthShort}. Keep to ${k(g.safePerDayMinor ?? 0)} a day to last.`;
  else if (g.status === 'onTrack' && g.projectedOverMinor != null)
    paceLine = `At this pace you finish about ${k(Math.max(0, -g.projectedOverMinor))} under plan.`;
  else if (g.status === 'usedUp')
    paceLine = `Budgets are spent with ${month.daysLeft} ${month.daysLeft === 1 ? 'day' : 'days'} to go. Spend only what is planned.`;

  return (
    <Surface style={{ gap: space.lg }} onPress={onPress}>
      <Row justify="space-between" align="center">
        <Label>THIS MONTH</Label>
        <Row gap={space.xs} align="center">
          {g.current ? (
            <Text variant="caption" tone="muted">
              {`Day ${month.dayOfMonth} of ${month.daysInMonth}`}
            </Text>
          ) : null}
          <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
        </Row>
      </Row>

      {/* 1. Left to spend + status */}
      <View style={{ gap: space.sm }}>
        <Row gap={4} align="center" style={{ alignSelf: 'flex-start', backgroundColor: tone.bg, borderRadius: radius.pill, paddingHorizontal: space.sm + 2, paddingVertical: 4 }}>
          <Ionicons name={tone.icon} size={13} color={tone.fg} />
          <Text variant="label" color={tone.fg}>
            {tone.word}
          </Text>
        </Row>
        {g.status === 'noBudget' ? (
          <View style={{ gap: 2 }}>
            <Text variant="display" style={num}>{`${k(month.spentMinor)}`}</Text>
            <Text variant="small" tone="secondary">
              spent so far · add a budget to see your pace
            </Text>
          </View>
        ) : (
          <View style={{ gap: 2 }}>
            <Row gap={space.sm} align="flex-end">
              <Text variant="display" style={num} color={g.leftMinor > 0 ? colors.ink : colors.danger}>
                {k(g.leftMinor)}
              </Text>
              <Text variant="body" tone="secondary" style={{ marginBottom: 4 }}>
                {g.status === 'finished' || g.status === 'finishedOver' ? 'left over' : 'left to spend'}
              </Text>
            </Row>
            <Text variant="small" tone="secondary" style={num}>
              {`of ${k(g.plannedMinor)} in budgets`}
              {g.current ? ` · ${month.daysLeft} ${month.daysLeft === 1 ? 'day' : 'days'} left` : ''}
            </Text>
          </View>
        )}
      </View>

      {/* 2. Spent vs where the plan expected you to be today */}
      {g.plannedMinor > 0 ? (
        <View style={{ gap: space.xs }}>
          <PaceBar usedPct={(g.spentMinor / g.plannedMinor) * 100} markPct={g.current ? g.elapsedPct : null} fill={tone.fg} height={10} />
          <Row justify="space-between" align="center">
            <Text variant="caption" tone="secondary" style={num}>
              {`${k(g.spentMinor)} spent`}
            </Text>
            {g.aheadMinor != null && g.status !== 'fresh' ? (
              <Row gap={2} align="center">
                {Math.abs(g.aheadMinor) >= 100 ? (
                  <Ionicons
                    name={g.aheadMinor > 0 ? 'arrow-up' : 'arrow-down'}
                    size={12}
                    color={g.aheadMinor > 0 ? colors.pending : colors.completed}
                  />
                ) : null}
                <Text
                  variant="caption"
                  color={Math.abs(g.aheadMinor) < 100 ? colors.inkSecondary : g.aheadMinor > 0 ? colors.pending : colors.completed}
                  style={[num, { fontWeight: '700' }]}
                >
                  {Math.abs(g.aheadMinor) < 100
                    ? 'right on plan'
                    : `${k(Math.abs(g.aheadMinor))} ${g.aheadMinor > 0 ? 'ahead of' : 'under'} plan`}
                </Text>
              </Row>
            ) : null}
          </Row>
          {g.current && g.expectedByTodayMinor != null ? (
            <Text variant="caption" tone="muted" style={num}>
              {`The line marks today · plan by now ${k(g.expectedByTodayMinor)}`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* 3. The daily decision */}
      {g.current && g.plannedMinor > 0 && g.status !== 'fresh' ? (
        <View style={{ gap: space.sm }}>
          <Row gap={space.sm} align="stretch">
            <Tile
              label="SPENT A DAY"
              value={k(g.avgPerDayMinor ?? 0)}
              valueColor={g.status === 'fast' || g.status === 'usedUp' ? colors.pending : undefined}
              note={`average, ${month.dayOfMonth} ${month.dayOfMonth === 1 ? 'day' : 'days'}`}
            />
            <Tile
              label="SAFE A DAY"
              value={g.leftMinor > 0 ? k(g.safePerDayMinor ?? 0) : '0'}
              valueColor={g.leftMinor > 0 ? colors.completed : colors.danger}
              note={`for ${month.daysLeft} ${month.daysLeft === 1 ? 'day' : 'days'}`}
            />
          </Row>
          {paceLine ? (
            <Text variant="small" tone="secondary" style={num}>
              {paceLine}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* 4. Against last month, same day */}
      {g.vsLast ? (
        <Row gap={space.sm} align="center" style={{ backgroundColor: colors.surfaceSunken, borderRadius: radius.md, padding: space.md }}>
          <Ionicons
            name={g.vsLast.pct > 0 ? 'trending-up' : g.vsLast.pct < 0 ? 'trending-down' : 'remove'}
            size={18}
            color={g.vsLast.pct > 0 ? colors.pending : g.vsLast.pct < 0 ? colors.completed : colors.inkSecondary}
          />
          <View style={{ flex: 1 }}>
            <Text variant="small" style={[num, { fontWeight: '700' }]}>
              {g.vsLast.pct === 0
                ? 'Same as last month'
                : `${Math.abs(g.vsLast.pct)}% ${g.vsLast.pct > 0 ? 'more' : 'less'} than last month`}
            </Text>
            <Text variant="caption" tone="secondary" style={num}>
              {`${k(g.vsLast.thisMinor)} vs ${k(g.vsLast.lastMinor)} by day ${month.dayOfMonth} · budgets only`}
            </Text>
          </View>
        </Row>
      ) : null}

      {/* 5. Budgets to watch */}
      {g.watch.length > 0 ? (
        <View style={{ gap: space.md }}>
          <Row justify="space-between" align="center">
            <Label>{g.overCount > 0 || g.watch.some((w) => w.state === 'fast') ? 'BUDGETS TO WATCH' : 'BIGGEST BUDGETS'}</Label>
            {g.overCount > 0 ? (
              <Text variant="caption" color={colors.danger} style={[num, { fontWeight: '700' }]}>
                {`${g.overCount} over · +${k(g.overMinor)}`}
              </Text>
            ) : null}
          </Row>
          {g.watch.map((line) => (
            <WatchRow key={`${line.categoryName}/${line.name}`} line={line} markPct={g.current ? g.elapsedPct : null} />
          ))}
        </View>
      ) : null}

      {/* 6. Budgets the recent months say are the wrong size */}
      {shownFits.length > 0 ? (
        <View style={{ gap: space.md }}>
          <Label>BUDGET CHECK</Label>
          {shownFits.map((fit) => (
            <FitRow
              key={fit.id}
              fit={fit}
              onApply={onApplyFit ? () => onApplyFit(fit) : undefined}
              onDismiss={() => setHidden((h) => new Set(h).add(fit.id))}
            />
          ))}
        </View>
      ) : null}

      {/* 7. Loans & cards, then other bills */}
      {bills.count > 0 ? (
        <View style={{ gap: space.md, borderTopWidth: 1, borderTopColor: colors.hairline, paddingTop: space.md }}>
          {debt.count > 0 ? (
            <DueRow
              icon="card-outline"
              title={debt.paidCount < debt.count ? `${k(debt.dueMinor)} to loans & cards` : 'Loans & cards paid'}
              detail={`${debt.paidCount} of ${debt.count} paid${debt.paidMinor > 0 ? ` · ${k(debt.paidMinor)} so far` : ''}`}
              next={debt.paidCount < debt.count ? nextOf(true) : undefined}
              monthShort={monthShort}
            />
          ) : null}
          {other.count > 0 ? (
            <DueRow
              icon="calendar-outline"
              title={other.paid < other.count ? `${k(other.dueMinor)} in bills still due` : 'All bills paid'}
              detail={`${other.paid} of ${other.count} paid`}
              next={other.paid < other.count ? nextOf(false) : undefined}
              monthShort={monthShort}
            />
          ) : null}
        </View>
      ) : null}
    </Surface>
  );
}

function statusTone(
  status: GlanceStatus,
  colors: ReturnType<typeof useTheme>['colors'],
): { icon: IconName; fg: string; bg: string; word: string } {
  switch (status) {
    case 'fast':
      return { icon: 'speedometer', fg: colors.pending, bg: colors.pendingSoft, word: 'Spending fast' };
    case 'usedUp':
      return { icon: 'alert-circle', fg: colors.danger, bg: colors.dangerSoft, word: 'Budgets used up' };
    case 'finishedOver':
      return { icon: 'alert-circle', fg: colors.danger, bg: colors.dangerSoft, word: 'Finished over budget' };
    case 'finished':
      return { icon: 'checkmark-circle', fg: colors.completed, bg: colors.completedSoft, word: 'Finished under budget' };
    case 'fresh':
      return { icon: 'sparkles', fg: colors.completed, bg: colors.completedSoft, word: 'Fresh month' };
    case 'upcoming':
      return { icon: 'time', fg: colors.inkSecondary, bg: colors.surfaceSunken, word: 'Not started' };
    case 'noBudget':
      return { icon: 'wallet', fg: colors.inkSecondary, bg: colors.surfaceSunken, word: 'No budgets yet' };
    default:
      return { icon: 'checkmark-circle', fg: colors.completed, bg: colors.completedSoft, word: 'On track' };
  }
}

/** Clamped bar with an optional "today" tick. Over 100% is said in words, never drawn. */
function PaceBar({ usedPct, markPct, fill, height = 8 }: { usedPct: number; markPct: number | null; fill: string; height?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ height, borderRadius: 999, backgroundColor: colors.surfaceSunken }}>
      <View
        style={{
          width: `${Math.max(0, Math.min(100, usedPct))}%`,
          height: '100%',
          borderRadius: 999,
          backgroundColor: fill,
        }}
      />
      {markPct != null ? (
        <View
          style={{
            position: 'absolute',
            left: `${Math.max(0, Math.min(100, markPct))}%`,
            top: -3,
            bottom: -3,
            width: 2,
            marginLeft: -1,
            borderRadius: 1,
            backgroundColor: colors.ink,
          }}
        />
      ) : null}
    </View>
  );
}

function WatchRow({ line, markPct }: { line: WatchLine; markPct: number | null }) {
  const { colors, space } = useTheme();
  const fg =
    line.state === 'over' || line.state === 'unplanned'
      ? colors.danger
      : line.state === 'fast'
        ? colors.pending
        : colors.accent;
  const note =
    line.state === 'unplanned'
      ? 'no plan'
      : line.leftMinor < 0
        ? `${k(-line.leftMinor)} over`
        : `${k(line.leftMinor)} left`;
  return (
    <View style={{ gap: space.xs }}>
      {/* Category and subcategory on their own lines: "Living" above "Other", never "Other Living". */}
      <Row justify="space-between" align="flex-end" gap={space.sm}>
        <View style={{ flexShrink: 1, gap: 1 }}>
          {line.categoryName ? (
            <Text variant="label" tone="muted" numberOfLines={1}>
              {line.categoryName.toUpperCase()}
            </Text>
          ) : null}
          <Text variant="bodyStrong" numberOfLines={1}>
            {line.name}
          </Text>
        </View>
        <Text variant="small" color={line.state === 'ok' ? colors.inkSecondary : fg} style={[num, { fontWeight: '700' }]}>
          {note}
        </Text>
      </Row>
      <PaceBar usedPct={line.state === 'unplanned' ? 100 : line.usedPct} markPct={markPct} fill={fg} height={6} />
      <Text variant="caption" tone="muted" style={num}>
        {line.plannedMinor > 0 ? `${k(line.spentMinor)} of ${k(line.plannedMinor)}` : `${k(line.spentMinor)} spent`}
      </Text>
    </View>
  );
}

function Tile({ label, value, note, valueColor }: { label: string; value: string; note: string; valueColor?: string }) {
  const { colors, space, radius } = useTheme();
  return (
    <View style={{ flex: 1, gap: 2, backgroundColor: colors.surfaceSunken, borderRadius: radius.md, padding: space.md }}>
      <Text variant="label" tone="muted" numberOfLines={1}>
        {label}
      </Text>
      <Text variant="figureLarge" color={valueColor ?? colors.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={num}>
        {value}
      </Text>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {note}
      </Text>
    </View>
  );
}

function DueRow({
  icon,
  title,
  detail,
  next,
  monthShort,
}: {
  icon: IconName;
  title: string;
  detail: string;
  next?: { name: string; dueDay: number | null; amountMinor: Minor };
  monthShort: string;
}) {
  const { colors, space } = useTheme();
  return (
    <Row gap={space.md} align="center">
      <Ionicons name={next ? icon : 'checkmark-circle'} size={18} color={next ? colors.inkSecondary : colors.completed} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="small" style={[num, { fontWeight: '700' }]}>
          {title}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1} style={num}>
          {detail}
          {next ? ` · next ${next.name}${next.dueDay ? ` on ${next.dueDay} ${monthShort}` : ''} ${k(next.amountMinor)}` : ''}
        </Text>
      </View>
    </Row>
  );
}

function FitRow({ fit, onApply, onDismiss }: { fit: BudgetFit; onApply?: () => void; onDismiss: () => void }) {
  const { colors, space, radius } = useTheme();
  const raise = fit.kind === 'raise';
  const months = fit.history.length;
  const spends = fit.history.map((h) => k(h.totalMinor)).join(', ');
  const why = raise
    ? fit.plannedMinor > 0
      ? `Over in ${fit.overMonths} of the last ${months} months · spent ${spends}`
      : `No budget, but spent ${spends} in the last ${months} months`
    : `Used at most ${k(Math.max(...fit.history.map((h) => h.totalMinor)))} a month for ${months} months`;
  const change = Math.abs(fit.suggestedMinor - fit.plannedMinor);
  return (
    <View style={{ gap: space.sm, backgroundColor: raise ? colors.pendingSoft : colors.completedSoft, borderRadius: radius.md, padding: space.md }}>
      <Row justify="space-between" align="flex-start" gap={space.sm}>
        <View style={{ flexShrink: 1, gap: 1 }}>
          {fit.categoryName ? (
            <Text variant="label" tone="muted" numberOfLines={1}>
              {fit.categoryName.toUpperCase()}
            </Text>
          ) : null}
          <Text variant="bodyStrong" numberOfLines={1}>
            {raise
              ? fit.plannedMinor > 0
                ? `${fit.name}: ${k(fit.plannedMinor)} is too low`
                : `${fit.name} needs a budget`
              : `${fit.name}: ${k(fit.plannedMinor)} is more than you use`}
          </Text>
        </View>
        <Ionicons name="close" size={18} color={colors.inkMuted} onPress={onDismiss} accessibilityLabel="Not now" />
      </Row>
      <Text variant="caption" tone="secondary" style={num}>
        {why}
      </Text>
      {onApply ? (
        <Button
          size="sm"
          variant="secondary"
          icon={raise ? 'arrow-up' : 'arrow-down'}
          label={
            raise
              ? `${fit.plannedMinor > 0 ? 'Raise' : 'Set'} to ${k(fit.suggestedMinor)}${fit.plannedMinor > 0 ? ` (+${k(change)})` : ''}`
              : `Lower to ${k(fit.suggestedMinor)} (frees ${k(change)})`
          }
          onPress={onApply}
        />
      ) : null}
    </View>
  );
}
