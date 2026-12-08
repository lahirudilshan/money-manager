import { percentOf, sumMinor, type Minor } from '~/shared/lib/money';

/**
 * The funding-board domain logic, as pure functions.
 *
 * Status lives at two independent levels, mirroring how the money actually
 * moves:
 *
 *   Category  pending -> transferred   the *bulk* money (e.g. salary) landing
 *                                       in the assigned account. Marked once.
 *   Subcategory  pending -> paid        each individual bill (rent, utilities)
 *                                       being paid out of that account.
 *
 * The two do not derive from each other: transferring the bulk money does not
 * pay any bill, and paying bills does not imply the bulk transfer happened.
 */

/** Per-bill state — has this individual line been paid this month. */
export type SubcategoryStatus = 'pending' | 'paid';

/** Per-category state — has the bulk money been moved to its account. */
export type CategoryFundingStatus = 'pending' | 'transferred';

/**
 * Back-compat alias. The stored column still uses the old 3-value enum; it is
 * mapped down to the 2-value `SubcategoryStatus` at the repository boundary
 * (`transferred`/`completed` both read as `paid`), so nothing above the DB
 * layer sees the legacy values.
 */
export type CategoryStatus = SubcategoryStatus;

/** The two subcategory states, in cycle order. */
export const STATUS_ORDER: SubcategoryStatus[] = ['pending', 'paid'];

export interface PlannedCategory {
  id: string;
  name: string;
  plannedMinor: Minor;
  /** Overrides plannedMinor when the real amount differed. */
  actualMinor?: Minor | null;
  status: SubcategoryStatus;
  /**
   * Whether this line is money going out or money coming in. Income lines live
   * on the board alongside expenses, but they are NOT planned spend — counting
   * them as such is what made a category's total (and the dashboard's PLANNED)
   * exceed the income it was supposed to be measured against.
   */
  type?: 'income' | 'expense';
  /** Card-payoff lines represent account transfers, not category spending. */
  paysCardId?: string | null;
  /**
   * How often the line recurs. Needed so a yearly bill can be spread across the
   * months it is actually saved for, rather than counted at full value every
   * month. Absent means monthly, the historic default.
   */
  frequency?: 'monthly' | 'one_time' | 'yearly' | 'ongoing';
  /**
   * "YYYY-MM" a one-time cost belongs to. A one-off is real spending in its own
   * month and nothing at all in any other, so it needs an anchor; without one
   * it would recur forever, which is exactly what a one-time cost is not.
   * Ignored for every other frequency.
   */
  period?: string;
}

/**
 * Whether a line counts toward a given month's plan.
 *
 * Only one-time costs are month-specific: they belong to the month they were
 * incurred and must not reappear in later ones. Everything else recurs (or, for
 * ongoing lines, is already scoped to the period by its transactions).
 */
export function appliesToPeriod(category: PlannedCategory, period: string): boolean {
  if (category.frequency !== 'one_time') return true;
  // No anchor means we cannot say it belongs elsewhere; count it, so an older
  // line without the field behaves as it always did rather than vanishing.
  if (!category.period) return true;
  return category.period === period;
}

/**
 * Amount that actually counts for a category — actual if set, else planned.
 *
 * A spending budget ("ongoing") is the exception, and it must be, because for
 * that kind of line `actualMinor` is a *running* total rather than a settled
 * figure. Taking the actual outright would shrink the month's plan every time
 * the user looked: a Rs 20,000 grocery budget with Rs 8,400 spent so far would
 * report as a Rs 8,400 plan, so the amount still to fund fell as the month went
 * on — the opposite of the truth.
 *
 * So a budget counts for whichever is larger: the budget it set aside, or what
 * has actually been spent when that has already overrun it. Money genuinely
 * spent is never hidden, and money still to be spent is still planned for.
 */
export function effectiveAmount(category: PlannedCategory): Minor {
  if (category.frequency === 'ongoing') {
    return Math.max(category.plannedMinor, category.actualMinor ?? 0);
  }
  return category.actualMinor ?? category.plannedMinor;
}

/**
 * What a line costs *in a single month* — the figure the monthly plan should
 * be built from.
 *
 * A yearly bill is paid once but budgeted for all year, so its monthly cost is
 * a twelfth of its face value. Counting it at full value every month inflated
 * the plan roughly elevenfold for that line and made PLANNED exceed income on
 * boards that were actually affordable.
 *
 * Everything else already recurs monthly (or, for one-time and ongoing lines,
 * is a real cost in the month it appears) and is taken at face value.
 *
 * A saving plan is the exception among yearly lines: its `plannedMinor` is
 * already the monthly set-aside, so it must NOT be divided again. Callers pass
 * such lines with `frequency: 'monthly'`, or use `monthlyAmount` only where
 * that distinction has been resolved.
 */
export function monthlyAmount(category: PlannedCategory): Minor {
  return monthlyAmountOf(category, effectiveAmount(category));
}

/**
 * Spread an ARBITRARY figure over the year when the line is yearly.
 *
 * The same normalisation `monthlyAmount` applies, but to a figure the caller
 * chooses rather than to the effective amount — so the plan-only and
 * actual-only sums divide a yearly bill exactly as the blended total does.
 * Three figures on one row that normalised differently would not add up.
 *
 * Rounded to the cent: twelve months summing back to the annual figure
 * closely matters more than per-month exactness.
 */
export function monthlyAmountOf(category: PlannedCategory, amount: Minor): Minor {
  if (category.frequency !== 'yearly') return amount;
  return Math.round(amount / 12);
}

/**
 * True for category spending, excluding both income and linked card-payoff
 * transfers. Untyped lines keep the historic expense default.
 */
export function isSpend(category: PlannedCategory): boolean {
  return category.type !== 'income' && !category.paysCardId;
}

/** Toggle a bill between pending and paid — the only two states it has. */
export function nextStatus(current: SubcategoryStatus): SubcategoryStatus {
  return current === 'paid' ? 'pending' : 'paid';
}

/** True once a bill is paid. */
export function isPaid(status: SubcategoryStatus): boolean {
  return status === 'paid';
}

/**
 * Whether a line's obligation for the month is met.
 *
 * Two different things count as met, because the board holds two kinds of line:
 *
 *   - A DATED bill is met when it is ticked paid. It is a single obligation
 *     with a moment of settlement, and the tick is that moment.
 *   - An ONGOING line with a monthly budget is met when spending REACHES that
 *     budget. It has no tick — there is no one payment to settle — but a
 *     LKR 10,000 monthly transfer that has had LKR 10,000 logged against it is
 *     as done as a bill can be, and showing it as outstanding beside genuinely
 *     unpaid bills is simply wrong.
 *
 * Spending beyond the budget still counts as met. Going over is a real state
 * and worth flagging separately (see `overspent` on the board), but it is not
 * "unfinished" — the money has left.
 *
 * An ongoing line with NO budget is never met. There is no figure to reach, so
 * "done" has no meaning for it and claiming otherwise would mark every
 * open-ended budget complete the moment a single receipt landed.
 */
export function isObligationMet(line: {
  // The same inline union `PlannedCategory` uses — this module deliberately
  // imports no DB types, so the shape stays independent of the schema.
  frequency?: 'monthly' | 'one_time' | 'yearly' | 'ongoing' | null;
  status: SubcategoryStatus;
  plannedMinor: Minor;
  actualMinor?: Minor | null;
}): boolean {
  if (line.frequency !== 'ongoing') return isPaid(line.status);
  if (line.plannedMinor <= 0) return false;

  return (line.actualMinor ?? 0) >= line.plannedMinor;
}

export interface CategorySummary {
  /** Sum of every subcategory's effective amount. */
  totalMinor: Minor;
  /** Sum of what was PLANNED, ignoring what has been logged. */
  plannedTotalMinor: Minor;
  /** Sum of what has actually been LOGGED, ignoring the plan. */
  actualTotalMinor: Minor;
  /** Sum actually transferred onto the card for this period. */
  fundedMinor: Minor;
  /** Still to transfer; never negative. */
  shortfallMinor: Minor;
  /** Transferred beyond the plan; never negative. */
  surplusMinor: Minor;
  /** 0-100, clamped — safe for progress bars. */
  fundedPct: number;
  /** Value of subcategories marked paid. */
  paidMinor: Minor;
  /** Value still awaiting payment. */
  outstandingMinor: Minor;
  counts: Record<SubcategoryStatus, number>;
  subcategoryCount: number;
  /** True when every subcategory is paid (and there is at least one). */
  isSettled: boolean;
  /** True when transfers cover the full plan. */
  isFullyFunded: boolean;
  /**
   * Money *expected in* from this category's income lines. Kept separate from
   * `totalMinor` (which is spend only) so a category holding both can report
   * each without one masking the other.
   */
  incomeMinor: Minor;
  /**
   * The income lines' own checklist — what an Income card shows. Every
   * spend-side figure above is 0 for a category holding only income, so the
   * Income card read "+LKR 0 · 0/0 received" while 1.1M had arrived.
   */
  income: {
    /** Sum of the income lines' plans (monthly-normalised). */
    expectedMinor: Minor;
    /** Sum of what has actually arrived on them. */
    receivedMinor: Minor;
    /** Income lines whose money has arrived (any amount, or ticked). */
    received: number;
    lineCount: number;
  };
}

/**
 * Roll a category's lines into the figures the board displays.
 *
 * Only *spend* lines contribute to `totalMinor`, `paidMinor` and the funding
 * maths: an income line sitting in a category is money arriving, so adding it
 * to the planned total would overstate what the category costs — and, summed
 * across the board, would push PLANNED above INCOME on the dashboard.
 */
export function summariseCategory(
  subcategories: readonly PlannedCategory[],
  fundedMinor: Minor,
  /**
   * The month being summarised, so a one-time cost only counts in its own.
   * Optional: omitting it keeps every line, which is the pre-existing behaviour
   * and what callers that summarise a whole board (rather than a month) want.
   */
  period?: string,
): CategorySummary {
  const applicable = period
    ? subcategories.filter((s) => appliesToPeriod(s, period))
    : subcategories;
  const spend = applicable.filter(isSpend);
  // Monthly cost, not face value — a yearly bill is spread over the year it is
  // saved for rather than charged in full every month.
  const total = sumMinor(spend.map(monthlyAmount));

  /*
   * Plan and actual as SEPARATE sums, beside the blended one.
   *
   * `totalMinor` is each line's effective amount — the actual where one was
   * logged, the plan where none was — which is the right figure for "what does
   * this category cost this month" and a useless one for "am I over". A
   * category planned at 50,000 that has spent 62,000 reports 62,000, and
   * nothing on the row says whether that is the plan or the overspend.
   *
   * Both are monthly-normalised the same way `totalMinor` is, so a yearly bill
   * contributes a twelfth to each and the two stay comparable.
   */
  const plannedTotal = sumMinor(
    spend.map((s) => monthlyAmountOf(s, s.plannedMinor)),
  );
  const actualTotal = sumMinor(
    spend.map((s) => monthlyAmountOf(s, s.actualMinor ?? 0)),
  );
  const incomeLines = applicable.filter((s) => s.type === 'income');
  const incomeMinor = sumMinor(incomeLines.map(monthlyAmount));
  const income = {
    expectedMinor: sumMinor(incomeLines.map((s) => monthlyAmountOf(s, s.plannedMinor))),
    /*
     * A line ticked received with no amount logged counts at its plan — else
     * the bar stayed empty while the count read "1/1 received".
     */
    receivedMinor: sumMinor(
      incomeLines.map((s) => s.actualMinor ?? (s.status === 'paid' ? monthlyAmountOf(s, s.plannedMinor) : 0)),
    ),
    /*
     * Received = settled: ticked, or what arrived reached what was planned. Any
     * amount at all read "1/1 received" for a freelancer with 136K of a 150K
     * month in.
     */
    received: incomeLines.filter(
      (s) => s.status === 'paid' || ((s.actualMinor ?? 0) > 0 && (s.actualMinor ?? 0) >= s.plannedMinor),
    ).length,
    lineCount: incomeLines.length,
  };

  const counts: Record<SubcategoryStatus, number> = { pending: 0, paid: 0 };

  /*
   * An ongoing line counts as done once its BUDGET is met.
   *
   * `status` is the only signal a dated bill has, and the only one it needs.
   * An ongoing line never carries `paid` — there is no single payment to tick —
   * so counting on status alone left a LKR 10,000 monthly transfer with
   * LKR 10,000 logged against it sitting in the "still to pay" column forever,
   * and its category could never read as settled. See `isObligationMet`.
   */
  let paid = 0;
  for (const subcategory of spend) {
    const met = isObligationMet({
      frequency: subcategory.frequency,
      status: subcategory.status,
      plannedMinor: subcategory.plannedMinor,
      actualMinor: subcategory.actualMinor,
    });

    counts[met ? 'paid' : 'pending'] += 1;
    /*
     * An ongoing line has PAID whatever has been spent from it, met or not.
     *
     * Counting it only once the budget was met made "Paid so far" (and the
     * dashboard's SPENT) read 0 for a grocery budget with 30,000 of 50,000
     * already gone, while "Still to pay" claimed the whole 50,000 was owed.
     * Its effective amount is max(plan, spent), so paid never exceeds it and
     * `outstanding` is exactly what is left of the budget.
     */
    if (subcategory.frequency === 'ongoing') paid += subcategory.actualMinor ?? 0;
    else if (met) paid += monthlyAmount(subcategory);
  }

  const difference = fundedMinor - total;

  return {
    totalMinor: total,
    plannedTotalMinor: plannedTotal,
    actualTotalMinor: actualTotal,
    fundedMinor,
    shortfallMinor: Math.max(0, -difference),
    surplusMinor: Math.max(0, difference),
    fundedPct: total > 0 ? Math.min(100, Math.max(0, percentOf(fundedMinor, total))) : 0,
    paidMinor: paid,
    outstandingMinor: total - paid,
    counts,
    // Counts describe the checklist, which is the spend lines — an income line
    // is never "paid", so including it would leave a category always unsettled.
    subcategoryCount: spend.length,
    isSettled: spend.length > 0 && counts.paid === spend.length,
    isFullyFunded: total > 0 && fundedMinor >= total,
    incomeMinor,
    income,
  };
}

/**
 * What a category still needs transferred. Callers use this to prefill the
 * "fund this category" action, so it is clamped at zero — never suggest
 * moving a negative amount.
 */
export function amountToFund(summary: CategorySummary): Minor {
  return summary.shortfallMinor;
}

/**
 * Which card a subcategory's money actually goes to. A subcategory can
 * override its parent category's default card; the more specific override
 * wins.
 */
export function resolveCardId(
  subcategoryCardId: string | null | undefined,
  categoryCardId: string | null | undefined,
): string | null {
  return subcategoryCardId ?? categoryCardId ?? null;
}

export interface BoardTotals {
  plannedMinor: Minor;
  fundedMinor: Minor;
  paidMinor: Minor;
  outstandingMinor: Minor;
  categoryCount: number;
  settledCategoryCount: number;
  fullyFundedCategoryCount: number;
}

/** Roll every category up into the numbers shown on the board header. */
export function summariseBoard(summaries: readonly CategorySummary[]): BoardTotals {
  let planned = 0;
  let funded = 0;
  let paid = 0;
  let settled = 0;
  let fullyFunded = 0;

  /*
   * Only categories that hold something to settle are counted.
   *
   * `categoryCount` is the denominator of "settled 0 of N", and an income-only
   * category has no bills to pay — `isSettled` is false for it by design, so
   * including it made a fully-settled board read "0 of 1" with nothing the user
   * could ever do about it. An empty category is skipped for the same reason.
   */
  let countable = 0;

  for (const summary of summaries) {
    planned += summary.totalMinor;
    funded += summary.fundedMinor;
    paid += summary.paidMinor;
    if (summary.subcategoryCount > 0) countable += 1;
    if (summary.isSettled) settled += 1;
    if (summary.isFullyFunded) fullyFunded += 1;
  }

  return {
    plannedMinor: planned,
    fundedMinor: funded,
    paidMinor: paid,
    outstandingMinor: planned - paid,
    categoryCount: countable,
    settledCategoryCount: settled,
    fullyFundedCategoryCount: fullyFunded,
  };
}

/**
 * Money left after every planned rupee is accounted for.
 * Negative means the plan exceeds income — the number the user most needs.
 */
export function disposableIncome(incomeMinor: Minor, plannedMinor: Minor): Minor {
  return incomeMinor - plannedMinor;
}

export interface Ratios {
  /** Share of income committed to categories flagged as debt. */
  loanPct: number;
  /** Share of income going to everything else. */
  livingPct: number;
  /** Share left over. */
  freePct: number;
  disposableMinor: Minor;
  /** The debt figure `loanPct` is a share of — loans plus card payments. */
  loanMinor: Minor;
}

/**
 * The spreadsheet's "Others Info" block, generalised. Returns zeros rather
 * than NaN when income is zero, so the UI never guards a divide.
 */
export function calculateRatios(params: {
  incomeMinor: Minor;
  loanMinor: Minor;
  livingMinor: Minor;
}): Ratios {
  const { incomeMinor, loanMinor, livingMinor } = params;
  const disposable = incomeMinor - loanMinor - livingMinor;

  return {
    loanPct: percentOf(loanMinor, incomeMinor),
    livingPct: percentOf(livingMinor, incomeMinor),
    freePct: percentOf(disposable, incomeMinor),
    disposableMinor: disposable,
    loanMinor,
  };
}

/**
 * How healthy a month's plan is, as one of four steps.
 *
 * The whole point of this app is the gap between income and commitments, so the
 * headline cards colour themselves by that gap rather than always reading
 * celebratory. The thresholds follow the common "pay yourself first" guidance
 * the plan is built around:
 *
 *   healthy   — 20%+ of income still free. Enough left to actually save.
 *   tight     — 5–20% free. It balances, but there is no room for a surprise.
 *   critical  — 0–5% free. Committed to nearly every rupee that comes in.
 *   overspent — commitments exceed income. The plan does not balance at all.
 *
 * `unknown` covers a plan with no income recorded yet: every percentage is zero
 * and colouring that "overspent" would be a false alarm during onboarding.
 */
export type PlanHealth = 'healthy' | 'tight' | 'critical' | 'overspent' | 'unknown';

/** Free-income thresholds, as percentages. Named so the tests read as intent. */
export const HEALTH_THRESHOLDS = { healthy: 20, tight: 5 } as const;

/**
 * Grade a month from its free share of income.
 *
 * Takes `disposableMinor` alongside `freePct` because the sign of the actual
 * money is the honest test for overspending: a rounded percentage can read 0
 * while the underlying figure is a few cents negative.
 */
export function planHealth(params: {
  incomeMinor: Minor;
  freePct: number;
  disposableMinor: Minor;
}): PlanHealth {
  const { incomeMinor, freePct, disposableMinor } = params;

  // No income on record yet — nothing to be a share *of*.
  if (incomeMinor <= 0) return 'unknown';

  if (disposableMinor < 0) return 'overspent';
  if (freePct >= HEALTH_THRESHOLDS.healthy) return 'healthy';
  if (freePct >= HEALTH_THRESHOLDS.tight) return 'tight';
  return 'critical';
}

/** "YYYY-MM" key for a date — the period all state is bucketed by. */
export function periodKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Parse a "YYYY-MM" key back to the first day of that month. */
export function periodToDate(period: string): Date {
  const [year, month] = period.split('-').map(Number);
  return new Date(year, (month ?? 1) - 1, 1);
}

/** Shift a period by whole months, e.g. previous month for the trend row. */
export function shiftPeriod(period: string, months: number): string {
  const date = periodToDate(period);
  date.setMonth(date.getMonth() + months);
  return periodKey(date);
}

/** Human label for a period key, e.g. "July 2026". */
export function formatPeriod(period: string): string {
  return periodToDate(period).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

/**
 * The actual calendar date a due-day falls on within a period. Days beyond the
 * month's length clamp to its last day, so "due on the 31st" still resolves in
 * February rather than rolling into March.
 */
/**
 * Sentinel day meaning "no fixed date" — the bill is paid whenever, so it
 * never becomes overdue and is left out of due-date reminders.
 */
export const FLEXIBLE_DUE_DAY = 0;

/** True when a bill has no fixed payment date. */
export function isFlexibleDueDay(dueDay: number | null | undefined): boolean {
  return dueDay === FLEXIBLE_DUE_DAY;
}

export function dueDateFor(period: string, dueDay: number): Date {
  const base = periodToDate(period);
  const lastDay = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  return new Date(base.getFullYear(), base.getMonth(), Math.min(Math.max(1, dueDay), lastDay));
}

/**
 * The next calendar date a recurring due-day falls on, counting from `today`.
 *
 * `dueDateFor` answers a different question — "where does day N sit inside
 * period P" — which is right for a month's plan and wrong for a reminder. A
 * reminder is about what is coming NEXT, so browsing to a past month must not
 * turn its lines into a pile of overdue ones, and browsing forward must not
 * hide a bill that is due this week.
 *
 * Today itself counts as due (a bill due on the 5th is due all of the 5th, not
 * yesterday's problem at one minute past midnight). Anything earlier in the
 * month rolls to the same day next month, clamped to that month's length so a
 * "31st" bill resolves in February.
 */
export function nextDueDate(dueDay: number, today = new Date()): Date {
  const day = Math.max(1, dueDay);

  const inMonth = (year: number, month: number) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(day, lastDay));
  };

  const thisMonth = inMonth(today.getFullYear(), today.getMonth());

  // Compare by date, not by time: a bill due today is not overdue at 09:00.
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (thisMonth >= startOfToday) return thisMonth;

  return inMonth(today.getFullYear(), today.getMonth() + 1);
}

/**
 * How a still-unpaid line sits relative to today: already overdue, due within
 * the next week, or simply upcoming. Drives the dashboard's reminder list,
 * which is the product's reason to exist — the user forgets whether a payment
 * went out.
 */
export type DueUrgency = 'overdue' | 'due_soon' | 'upcoming';

export function urgencyFor(dueDate: Date, today: Date): DueUrgency {
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

  const days = Math.round((startOfDay(dueDate) - startOfDay(today)) / 86_400_000);
  if (days < 0) return 'overdue';
  if (days <= 7) return 'due_soon';
  return 'upcoming';
}

// ----------------------------------------------------- saving plans

/**
 * A large bill paid at a future date that you save toward monthly — vehicle
 * insurance, a 6-month subscription, a credit-card installment plan.
 *
 * The user may know either side of the equation, so both are supported:
 *   - total + due date  -> the monthly set-aside is derived
 *   - monthly + term    -> the total and due date are derived
 * Whichever they enter, the stored shape is always total + due date, and the
 * monthly figure is recomputed from what is *left* to save, so falling behind
 * one month raises the following months rather than silently under-funding.
 */
export interface SavingPlan {
  targetMinor: Minor;
  dueDate: Date;
  startDate: Date;
}

export interface SavingPlanProgress {
  targetMinor: Minor;
  /** Set aside so far. */
  savedMinor: Minor;
  /** Still to collect; never negative. */
  remainingMinor: Minor;
  /** Whole months from today until the due date; 0 once due. */
  monthsRemaining: number;
  /** What to set aside this month to stay on track. */
  monthlyMinor: Minor;
  /** 0-100, clamped — safe for progress bars. */
  progressPct: number;
  /** Days until the bill is due; negative once overdue. */
  daysUntilDue: number;
  isComplete: boolean;
  isOverdue: boolean;
}

/**
 * Whole months between two dates, rounded up and floored at zero — the number
 * of contributions still available before the due date.
 */
export function monthsBetween(from: Date, to: Date): number {
  const months =
    (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  // A due date later in the same month still leaves one contribution.
  const partial = to.getDate() > from.getDate() ? 1 : 0;
  return Math.max(0, months + partial);
}

/**
 * Derive the monthly set-aside and progress for a plan, given what has been
 * saved so far. Dividing the *remaining* amount by the *remaining* months
 * keeps the plan self-correcting.
 */
export function savingPlanProgress(
  plan: SavingPlan,
  savedMinor: Minor,
  today = new Date(),
): SavingPlanProgress {
  const remaining = Math.max(0, plan.targetMinor - savedMinor);
  const monthsRemaining = monthsBetween(today, plan.dueDate);
  const days = daysUntil(plan.dueDate, today);

  return {
    targetMinor: plan.targetMinor,
    savedMinor,
    remainingMinor: remaining,
    monthsRemaining,
    // With no months left, the whole remainder is due now.
    monthlyMinor: monthsRemaining > 0 ? Math.ceil(remaining / monthsRemaining) : remaining,
    progressPct:
      plan.targetMinor > 0
        ? Math.min(100, Math.max(0, (savedMinor / plan.targetMinor) * 100))
        : 0,
    daysUntilDue: days,
    isComplete: remaining === 0,
    isOverdue: days < 0 && remaining > 0,
  };
}

/**
 * Build a plan from "I pay X per month for N months", the other entry mode.
 * Starts today and runs N whole months forward.
 */
export function planFromMonthly(
  monthlyMinor: Minor,
  months: number,
  startDate = new Date(),
): SavingPlan {
  const dueDate = new Date(startDate);
  dueDate.setMonth(dueDate.getMonth() + Math.max(1, Math.round(months)));
  return {
    targetMinor: monthlyMinor * Math.max(1, Math.round(months)),
    dueDate,
    startDate,
  };
}

/** True when a plan's due date is close enough to warn about. */
export function isPlanExpiringSoon(
  plan: SavingPlan,
  remindDaysBefore: number,
  today = new Date(),
): boolean {
  const days = daysUntil(plan.dueDate, today);
  return days >= 0 && days <= remindDaysBefore;
}

/** Whole days from `today` to `dueDate`; negative once past due. */
export function daysUntil(dueDate: Date, today: Date): number {
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((startOfDay(dueDate) - startOfDay(today)) / 86_400_000);
}

/**
 * The actual for a DATED bill.
 *
 * A dated line is paid once a month — rent, the electricity bill, a
 * subscription — so what it cost is a single typed figure, and that is the
 * whole rule. Entries belong to ONGOING lines, whose spend is the sum of them.
 *
 * The entry total is still accepted and still wins, for one narrow case: a line
 * switched from ongoing to dated has its entries summed into the typed actual
 * (see `updateSubcategory`), and this covers the moment before that write
 * lands, plus any row left behind by an older build.
 */
export function billActual(
  entryTotalMinor: Minor | undefined,
  typedActualMinor: Minor | null | undefined,
): Minor | null {
  const entry = entryTotalMinor ?? 0;
  if (entry > 0) return entry;
  return typedActualMinor ?? null;
}

/**
 * Whether a dated bill counts as settled.
 *
 * Money having moved IS the bill being paid: if an entry was logged — by hand
 * or by accepting a Smart Detect draft — the user has already told us the
 * payment happened, and then asking them to tick a box as well is asking the
 * same question twice. So an entry settles the line.
 *
 * The stored flag still wins when it says paid, so ticking a bill off without
 * logging money (the common "I paid it, I am not itemising it" case) keeps
 * working, and an entry that was a mistake can be removed to un-settle it.
 *
 * Ongoing lines never reach here: they accumulate rather than settle.
 */
export function billStatus(
  storedStatus: SubcategoryStatus | undefined,
  entryTotalMinor: Minor | undefined,
): SubcategoryStatus {
  if (storedStatus === 'paid') return 'paid';
  return (entryTotalMinor ?? 0) > 0 ? 'paid' : 'pending';
}
