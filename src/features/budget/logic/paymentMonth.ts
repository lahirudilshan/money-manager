/**
 * Which month a payment is FOR, as opposed to the month it landed in.
 *
 * A monthly salary due on the 25th that arrives on 2 Nov is October's salary,
 * paid late. Filed by calendar date it made October read "salary not received"
 * and November read two salaries. The same for bills: rent due on the 1st, paid
 * on 28 Nov, is December's rent paid early.
 *
 * The rule (the recurring-match approach Quicken Simplifi documents: ±10 days
 * around the expected date) picks, among the month before, the month of, and
 * the month after the payment:
 *   1. only months still OPEN (nothing paid on the line for that month);
 *   2. only within `WINDOW_DAYS` of that month's due date;
 *   3. the nearest due date wins; a tie goes to the EARLIER month (catching up
 *      beats paying ahead).
 * Nothing qualifying → the calendar month, exactly as before. So a second
 * payment in a month, a line with no due day, an ongoing budget or a one-time
 * cost are all filed as they always were.
 */

import { dueDateFor, isFlexibleDueDay, periodKey, shiftPeriod } from './planning';

/** How far from its due date a payment may land and still be that month's. */
export const WINDOW_DAYS = 12;

const DAY_MS = 86_400_000;

export interface PaymentMonthInput {
  /** When the money actually moved. */
  occurredAt: Date;
  frequency: 'monthly' | 'one_time' | 'yearly' | 'ongoing' | null | undefined;
  /** The line's own due day, else its category's. Null / flexible → calendar. */
  dueDay: number | null | undefined;
  /** Months ("YYYY-MM") this line already has a payment for. */
  paidPeriods: ReadonlySet<string>;
  /**
   * The payment funds the FOLLOWING month: month P's due date is `dueDay` of
   * P-1. The salary landing on 26 Nov is December's. See `fundsNextMonth`.
   */
  fundsNextMonth?: boolean;
}

/** The day from which a monthly income is taken to fund the next month. */
export const FUNDS_NEXT_MONTH_FROM_DAY = 20;

/**
 * Does this income line's pay fund the month AFTER it lands?
 *
 * The user's explicit choice wins; unset, a monthly income arriving on the
 * 20th or later does — a salary on the 25th is spent through the next month,
 * and that month's board is where "received" belongs. Spend lines never.
 */
export function fundsNextMonth(line: {
  type: 'income' | 'expense';
  frequency?: string | null;
  dueDay?: number | null;
  fundsNextMonth?: boolean | null;
}): boolean {
  if (line.type !== 'income' || line.frequency !== 'monthly') return false;
  if (line.fundsNextMonth != null) return line.fundsNextMonth;
  return line.dueDay != null && !isFlexibleDueDay(line.dueDay) && line.dueDay >= FUNDS_NEXT_MONTH_FROM_DAY;
}

/** When month `period`'s payment is expected — a month early for `fundsNextMonth`. */
export function expectedDateFor(period: string, dueDay: number, forward: boolean): Date {
  return dueDateFor(forward ? shiftPeriod(period, -1) : period, dueDay);
}

export interface PaymentMonth {
  period: string;
  /** True when the month differs from the calendar month of `occurredAt`. */
  shifted: boolean;
  /** "late" — for an earlier month; "early" — for a later one. */
  timing: 'on_time' | 'late' | 'early';
}

export function paymentMonth(input: PaymentMonthInput): PaymentMonth {
  const calendar = periodKey(input.occurredAt);
  const fallback: PaymentMonth = { period: calendar, shifted: false, timing: 'on_time' };

  // Only a bill that recurs MONTHLY on a fixed day has a "which month" question.
  if (input.frequency !== 'monthly') return fallback;
  if (input.dueDay == null || isFlexibleDueDay(input.dueDay) || input.dueDay < 1) return fallback;

  const at = startOfDayMs(input.occurredAt);
  const forward = input.fundsNextMonth === true;
  // The month the payment is nominally for: next month's, for a forward income.
  const nominal = forward ? shiftPeriod(calendar, 1) : calendar;
  let best: { period: string; distance: number } | null = null;
  for (const offset of [-1, 0, 1]) {
    const period = shiftPeriod(nominal, offset);
    if (input.paidPeriods.has(period)) continue;
    const due = expectedDateFor(period, input.dueDay, forward).getTime();
    const distance = Math.round(Math.abs(at - due) / DAY_MS);
    if (distance > WINDOW_DAYS) continue;
    // Strictly nearer wins; offsets run earliest first, so a tie keeps the earlier month.
    if (!best || distance < best.distance) best = { period, distance };
  }
  if (!best) return fallback;

  return {
    period: best.period,
    shifted: best.period !== calendar,
    timing: best.period < nominal ? 'late' : best.period > nominal ? 'early' : 'on_time',
  };
}

function startOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
