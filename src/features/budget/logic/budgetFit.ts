import type { Minor } from '~/shared/lib/money';
import { shiftPeriod } from '~/features/budget/logic/planning';

/**
 * "Is this budget the right size?" — read from the last few FINISHED months.
 *
 * A budget that goes over every month is not a discipline problem worth a red
 * bar each month. The plan is wrong, and the red bar teaches the user to
 * ignore red. So when a running budget (groceries, fuel) went over in most of
 * the recent months, offer to raise it to what the user actually spends. When
 * it stayed far under for three months, offer to lower it and free the money.
 *
 * Plain arithmetic on the user's own history, no AI. The figure has to be
 * explainable in one line ("you spent 42K, 45K, 39K"), and an average is.
 * Only ongoing budgets are read: a bill's amount is set by the bill, not by
 * the user, and loans or card payments are not something to spend less on.
 */

export interface FitLine {
  id: string;
  name: string;
  categoryName: string;
  plannedMinor: Minor;
  /** YYYY-MM the line was created. Months before it are not "spent nothing". */
  createdPeriod: string | null;
  /** Spend per month, any order. Months missing here spent 0. */
  months: readonly { period: string; totalMinor: Minor }[];
}

export interface BudgetFit {
  id: string;
  name: string;
  categoryName: string;
  kind: 'raise' | 'lower';
  plannedMinor: Minor;
  suggestedMinor: Minor;
  averageMinor: Minor;
  /** Months read, oldest first. */
  history: { period: string; totalMinor: Minor }[];
  /** How many of those months went over the plan. */
  overMonths: number;
}

/** Finished months read. */
export const FIT_WINDOW = 3;

/** Under 5% (or one unit) over is noise: a rounding, a single coffee. */
const isOver = (spent: Minor, plan: Minor) => spent - plan >= Math.max(100, Math.round(plan * 0.05));

/** Round UP to a figure a person would type: 100s, 500s, 1,000s or 5,000s. */
export function niceBudget(minor: Minor): Minor {
  const major = minor / 100;
  const step = major < 2_000 ? 100 : major < 20_000 ? 500 : major < 200_000 ? 1_000 : 5_000;
  return Math.ceil(major / step) * step * 100;
}

export function budgetFit(lines: readonly FitLine[], period: string, window = FIT_WINDOW): BudgetFit[] {
  const out: BudgetFit[] = [];
  for (const line of lines) {
    const periods: string[] = [];
    for (let i = window; i >= 1; i--) {
      const p = shiftPeriod(period, -i);
      if (line.createdPeriod == null || p >= line.createdPeriod) periods.push(p);
    }
    if (periods.length < 2) continue;
    const byPeriod = new Map(line.months.map((m) => [m.period, m.totalMinor]));
    const history = periods.map((p) => ({ period: p, totalMinor: byPeriod.get(p) ?? 0 }));
    // A budget never used in this window says nothing about its size.
    if (history.every((h) => h.totalMinor <= 0)) continue;

    const plan = line.plannedMinor;
    const total = history.reduce((s, h) => s + h.totalMinor, 0);
    const average = Math.round(total / history.length);
    const overMonths = history.filter((h) => isOver(h.totalMinor, plan)).length;
    const base = { id: line.id, name: line.name, categoryName: line.categoryName, plannedMinor: plan, averageMinor: average, history, overMonths };

    // Raise: over in all but at most one month, the latest included, and the
    // average itself is over. "2 of 3" with last month under is a habit that
    // is already fixing itself.
    const lastOver = isOver(history[history.length - 1].totalMinor, plan);
    if (overMonths >= 2 && overMonths >= history.length - 1 && lastOver && isOver(average, plan)) {
      const suggested = niceBudget(average);
      if (suggested > plan) out.push({ ...base, kind: 'raise', suggestedMinor: suggested });
      continue;
    }

    // Lower: a full window, every month at most 70% used. Suggest the
    // highest month (rounded up), never the average — the average would make
    // the user's normal busy month "over".
    if (plan > 0 && history.length >= window && history.every((h) => h.totalMinor <= plan * 0.7)) {
      const suggested = niceBudget(Math.max(...history.map((h) => h.totalMinor)));
      if (plan - suggested >= Math.max(100_00, plan * 0.2))
        out.push({ ...base, kind: 'lower', suggestedMinor: suggested });
    }
  }
  return out.sort(
    (a, b) =>
      (a.kind === 'raise' ? 0 : 1) - (b.kind === 'raise' ? 0 : 1) ||
      Math.abs(b.suggestedMinor - b.plannedMinor) - Math.abs(a.suggestedMinor - a.plannedMinor),
  );
}
