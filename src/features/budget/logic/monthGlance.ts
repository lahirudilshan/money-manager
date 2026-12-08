import type { Minor } from '~/shared/lib/money';
import type { BudgetLine, MonthInsights } from '~/features/budget/logic/monthInsights';

/**
 * Home's "This month" card, as decisions rather than totals.
 *
 * The old card led with a straight-line forecast ("214K over plan at this
 * pace") that one early lump — rent-sized groceries run, a friend's loan —
 * blew up out of all proportion, and it mixed bills (Debt 122.9K of 281.2K)
 * into "where it's going" beside a bar that only counted budgets. This keeps
 * the forecast but anchors it to two figures the user can act on:
 *   - how far ahead of the calendar the budgets are (spent vs "expected by
 *     today" = plan × days gone / days in month), and
 *   - the daily figure so far vs the daily figure that still lasts.
 * Budgets to watch are per LINE with their category, so two "Other" lines are
 * never shown as "Other +7K · Other +6.1K" again.
 */

export type GlanceStatus = 'noBudget' | 'upcoming' | 'fresh' | 'onTrack' | 'fast' | 'usedUp' | 'finished' | 'finishedOver';

export interface WatchLine extends BudgetLine {
  /** 'over' = past its plan; 'fast' = ahead of the calendar by ≥15 points; 'ok' otherwise; 'unplanned' = spent with no plan. */
  state: 'over' | 'fast' | 'ok' | 'unplanned';
  /** Spent / planned, 0–100+ (unclamped). */
  usedPct: number;
  /** Planned − spent; negative when over. */
  leftMinor: Minor;
}

export interface MonthGlance {
  status: GlanceStatus;
  current: boolean;
  plannedMinor: Minor;
  spentMinor: Minor;
  leftMinor: Minor;
  /** Share of the month gone, 0–100. */
  elapsedPct: number;
  /** What the plan allowed by today. Null outside the current month. */
  expectedByTodayMinor: Minor | null;
  /** Spent − expected by today. Positive = ahead of the calendar. */
  aheadMinor: Minor | null;
  /** Average budget spend per day so far. */
  avgPerDayMinor: Minor | null;
  /** What the budgets still allow per remaining day. */
  safePerDayMinor: Minor | null;
  /** Day of month the budgets run out at the average so far; null when they last. */
  runOutDay: number | null;
  /** Projected spend over the plan at the average so far (≤0 = spare). */
  projectedOverMinor: Minor | null;
  vsLast: { pct: number; thisMinor: Minor; lastMinor: Minor } | null;
  watch: WatchLine[];
  /** Budget lines past their plan (all of them, not only the shown ones). */
  overCount: number;
  overMinor: Minor;
}

/** Points ahead of the calendar before a budget counts as "fast". */
const FAST_PTS = 15;

export function monthGlance(
  month: MonthInsights & { budgetSpentToDateMinor: Minor; lastMonthToDateMinor: Minor | null },
  limit = 4,
): MonthGlance {
  const { budgets, dayOfMonth, daysInMonth, daysLeft } = month;
  const current = dayOfMonth > 0 && daysLeft > 0;
  const past = dayOfMonth > 0 && daysLeft === 0;
  const elapsedPct = daysInMonth > 0 ? (dayOfMonth / daysInMonth) * 100 : 0;
  const planned = budgets.plannedMinor;
  const spent = budgets.spentMinor;

  const expected = current ? Math.round((planned * dayOfMonth) / daysInMonth) : null;
  const avg = current && dayOfMonth > 0 ? Math.round(spent / dayOfMonth) : null;
  const projected = avg != null ? avg * daysInMonth : null;
  const runOutRaw = avg && avg > 0 ? Math.floor(planned / avg) : null;
  const runOutDay = runOutRaw != null && runOutRaw < daysInMonth ? Math.max(runOutRaw, dayOfMonth) : null;

  let status: GlanceStatus;
  if (planned <= 0) status = 'noBudget';
  else if (past) status = spent > planned ? 'finishedOver' : 'finished';
  else if (!current) status = 'upcoming';
  else if (budgets.netLeftMinor <= 0) status = 'usedUp';
  else if (dayOfMonth < 3 || spent === 0) status = 'fresh';
  else if (projected != null && projected - planned >= 100 && runOutDay != null) status = 'fast';
  else status = 'onTrack';

  const last = month.lastMonthToDateMinor;
  const vsLast =
    current && last != null && last > 0
      ? {
          pct: Math.round(((month.budgetSpentToDateMinor - last) / last) * 100),
          thisMinor: month.budgetSpentToDateMinor,
          lastMinor: last,
        }
      : null;

  const lines: WatchLine[] = month.budgetLines.map((l) => {
    const usedPct = l.plannedMinor > 0 ? (l.spentMinor / l.plannedMinor) * 100 : 0;
    const state: WatchLine['state'] =
      l.plannedMinor <= 0
        ? 'unplanned'
        : l.spentMinor - l.plannedMinor >= 100
          ? 'over'
          : current && usedPct - elapsedPct >= FAST_PTS
            ? 'fast'
            : 'ok';
    return { ...l, state, usedPct, leftMinor: l.plannedMinor - l.spentMinor };
  });
  const rank = (l: WatchLine) => (l.state === 'over' || l.state === 'unplanned' ? 0 : l.state === 'fast' ? 1 : 2);
  const watch = lines
    .filter((l) => l.spentMinor > 0 || l.state !== 'ok')
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        // Over/unplanned: biggest overspend first. Fast/ok: furthest ahead of the calendar first.
        (rank(a) === 0 ? a.leftMinor - b.leftMinor : b.usedPct - a.usedPct) ||
        b.spentMinor - a.spentMinor,
    )
    .slice(0, limit);
  const overLines = lines.filter((l) => l.state === 'over' || (l.state === 'unplanned' && l.spentMinor >= 100));

  return {
    status,
    current,
    plannedMinor: planned,
    spentMinor: spent,
    leftMinor: budgets.netLeftMinor,
    elapsedPct,
    expectedByTodayMinor: expected,
    aheadMinor: expected != null ? spent - expected : null,
    avgPerDayMinor: avg,
    safePerDayMinor: month.perDayMinor,
    runOutDay,
    projectedOverMinor: projected != null ? projected - planned : null,
    vsLast,
    watch,
    overCount: overLines.length,
    overMinor: overLines.reduce((s, l) => s - l.leftMinor, 0),
  };
}
