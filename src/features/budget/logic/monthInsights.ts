import type { Minor } from '~/shared/lib/money';
import { appliesToPeriod, monthlyAmountOf, type PlannedCategory } from '~/features/budget/logic/planning';

/**
 * The month in plain answers: what is still to pay, what the budgets have
 * left, how fast money is going, and where it went.
 *
 * Computed PER LINE. The old "Still to pay" was planned − paid for the whole
 * board, so one overspent budget (Others: 0 planned, 40K spent) silently
 * cancelled bills that were genuinely still due elsewhere. Here a line can
 * only ever contribute what IT still needs — never less than zero — and an
 * overspend is reported as an overspend, on its own.
 */

export interface InsightLine extends PlannedCategory {
  categoryName: string;
  /** A loan installment or a credit-card payment. */
  isDebt?: boolean;
  /** Day of month it is due, for bills. */
  dueDay?: number | null;
}

export interface CategoryInsight {
  name: string;
  plannedMinor: Minor;
  spentMinor: Minor;
}

/** One running budget (groceries, fuel…) — what Home's "Budgets to watch" ranks. */
export interface BudgetLine {
  id: string;
  name: string;
  categoryName: string;
  plannedMinor: Minor;
  spentMinor: Minor;
}

export interface OverLine {
  name: string;
  categoryName: string;
  overMinor: Minor;
}

export interface MonthInsights {
  /** Dated payments (bills, installments, card payments). */
  bills: { count: number; paidCount: number; dueMinor: Minor; next: { name: string; dueDay: number | null; amountMinor: Minor; yearly?: boolean; isDebt?: boolean }[] };
  /**
   * The part of `bills` that is debt: loan installments and credit-card
   * payments. Fixed commitments, so they never count toward "left to spend"
   * or the pace — a card payment settles purchases already counted where
   * they were made, and paying it again as "spending" would count them twice.
   */
  debt: { count: number; paidCount: number; dueMinor: Minor; paidMinor: Minor };
  /**
   * Running budgets (groceries, fuel…). `leftMinor` is per line (an overspend
   * never hides another budget's remainder — it feeds "still to pay");
   * `netLeftMinor` is planned − spent across them all, so an overrun on one
   * budget eats into what is truly safe to spend on the rest.
   */
  budgets: { plannedMinor: Minor; spentMinor: Minor; leftMinor: Minor; netLeftMinor: Minor };
  /** Bills still due + what the budgets have left. Never cancelled by an overspend. */
  stillToPayMinor: Minor;
  /** Real spending logged this month (card payments and income excluded). */
  spentMinor: Minor;
  /** The month's spending plan (same exclusions). */
  plannedSpendMinor: Minor;
  over: OverLine[];
  overMinor: Minor;
  /** Every running budget this month with a plan or a spend, unsorted. */
  budgetLines: BudgetLine[];
  categories: CategoryInsight[];
  /** Calendar position — only meaningful for the current month. */
  dayOfMonth: number;
  daysInMonth: number;
  daysLeft: number;
  /** What the budgets allow per remaining day (net of overspends); null outside the current month. */
  perDayMinor: Minor | null;
  /**
   * Budget pace: share of budgets spent minus share of the month gone, in
   * percentage points. Positive = spending faster than the calendar.
   */
  pacePts: number | null;
}

const dated = (line: InsightLine) => line.frequency !== 'ongoing';

export function monthInsights(
  lines: readonly InsightLine[],
  period: string,
  today: Date,
): MonthInsights {
  const [y, m] = period.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const current = today.getFullYear() === y && today.getMonth() + 1 === m;
  const past = today.getFullYear() > y || (today.getFullYear() === y && today.getMonth() + 1 > m);
  const dayOfMonth = current ? today.getDate() : past ? daysInMonth : 0;
  const daysLeft = current ? daysInMonth - today.getDate() + 1 : past ? 0 : daysInMonth;

  let billCount = 0;
  let billPaid = 0;
  let billDue = 0;
  const debt = { count: 0, paidCount: 0, dueMinor: 0, paidMinor: 0 };
  const next: MonthInsights['bills']['next'] = [];
  let budgetPlanned = 0;
  let budgetSpent = 0;
  let budgetLeft = 0;
  let spent = 0;
  let plannedSpend = 0;
  const over: OverLine[] = [];
  const budgetLines: BudgetLine[] = [];
  const cats = new Map<string, CategoryInsight>();

  for (const line of lines) {
    if (line.type === 'income') continue;
    if (!appliesToPeriod(line, period)) continue;
    const plan = monthlyAmountOf(line, line.plannedMinor);
    /*
     * A dated bill ticked paid with no figure typed cost its plan — the board
     * counts it so, and the account statement books it so. Reading it as 0
     * made the month screen's categories (and "spent so far") 64,000 under
     * the dashboard's SPENT for two ticked saving plans.
     */
    const actual = monthlyAmountOf(
      line,
      line.actualMinor ?? (dated(line) && line.status === 'paid' ? line.plannedMinor : 0),
    );
    const isSpend = !line.paysCardId;

    if (isSpend) {
      spent += actual;
      plannedSpend += plan;
      const cat = cats.get(line.categoryName) ?? { name: line.categoryName, plannedMinor: 0, spentMinor: 0 };
      cat.plannedMinor += plan;
      cat.spentMinor += actual;
      cats.set(line.categoryName, cat);
    }

    if (dated(line)) {
      if (plan === 0 && actual === 0) continue;
      billCount += 1;
      const settled = line.status === 'paid' || (plan > 0 && actual >= plan);
      if (line.isDebt) {
        debt.count += 1;
        debt.paidMinor += settled ? Math.max(actual, plan) : actual;
        if (settled) debt.paidCount += 1;
        else debt.dueMinor += Math.max(plan - actual, 0);
      }
      if (settled) billPaid += 1;
      else {
        const left = Math.max(plan - actual, 0);
        billDue += left;
        // A yearly line is a monthly set-aside, not a bill due this month.
        if (left > 0)
          next.push({
            name: line.name,
            dueDay: line.dueDay ?? null,
            amountMinor: left,
            ...(line.frequency === 'yearly' ? { yearly: true } : {}),
            ...(line.isDebt ? { isDebt: true } : {}),
          });
      }
    } else {
      budgetPlanned += plan;
      budgetSpent += actual;
      budgetLeft += Math.max(plan - actual, 0);
      if (isSpend && (plan > 0 || actual > 0))
        budgetLines.push({ id: line.id, name: line.name, categoryName: line.categoryName, plannedMinor: plan, spentMinor: actual });
    }
    // Under one unit over is rounding (a lease paid 0.41 more), not overspending.
    if (isSpend && actual - plan >= 100 && (plan > 0 || !dated(line))) {
      over.push({ name: line.name, categoryName: line.categoryName, overMinor: actual - plan });
    }
  }

  next.sort((a, b) => (a.dueDay ?? 99) - (b.dueDay ?? 99) || b.amountMinor - a.amountMinor);
  over.sort((a, b) => b.overMinor - a.overMinor);
  const elapsedPct = (dayOfMonth / daysInMonth) * 100;
  const spentPct = budgetPlanned > 0 ? (budgetSpent / budgetPlanned) * 100 : null;

  return {
    bills: { count: billCount, paidCount: billPaid, dueMinor: billDue, next },
    debt,
    budgets: {
      plannedMinor: budgetPlanned,
      spentMinor: budgetSpent,
      leftMinor: budgetLeft,
      netLeftMinor: Math.max(0, budgetPlanned - budgetSpent),
    },
    stillToPayMinor: billDue + budgetLeft,
    spentMinor: spent,
    plannedSpendMinor: plannedSpend,
    over,
    overMinor: over.reduce((s, o) => s + o.overMinor, 0),
    budgetLines,
    categories: [...cats.values()]
      .filter((c) => c.plannedMinor > 0 || c.spentMinor > 0)
      .sort((a, b) => b.spentMinor - a.spentMinor || b.plannedMinor - a.plannedMinor),
    dayOfMonth,
    daysInMonth,
    daysLeft,
    perDayMinor: current && daysLeft > 0 ? Math.floor(Math.max(0, budgetPlanned - budgetSpent) / daysLeft) : null,
    pacePts: current && spentPct != null ? Math.round(spentPct - elapsedPct) : null,
  };
}
