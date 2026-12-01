/**
 * Which month a payment is filed under — ONE rule for every way money enters
 * the app: a Smart Detect confirm, an auto-received salary, and a payment
 * typed by hand on the Add screen.
 *
 * They used to differ: Smart Detect filed rent paid on 29 Nov as December's
 * (and asked about it in NEEDS YOU), while the same payment typed by hand was
 * filed by its calendar date — November paid twice, December unpaid. A user
 * whose bank sends no SMS (BOC, Commercial, People's…) got a worse app.
 */

import { expectedDateFor, fundsNextMonth, paymentMonth, WINDOW_DAYS } from '~/features/budget/logic/paymentMonth';
import { periodKey, shiftPeriod } from '~/features/budget/logic/planning';
import type { Subcategory, SubcategoryState, Transaction } from '~/db/schema';

export interface Filing {
  period: string;
  /** Filed early/late by the guess, not by the user: ask in NEEDS YOU. */
  monthCheck: 'late' | 'early' | null;
}

export function fileForMonth(
  history: { transactions: readonly Transaction[]; states: readonly SubcategoryState[] },
  line: Pick<Subcategory, 'id' | 'type' | 'frequency' | 'dueDay' | 'fundsNextMonth'>,
  occurredAt: Date,
  opts: {
    /** A refund or reversal never settles a month: calendar month, no question. */
    reversed?: boolean;
    /** The month the user picked — final. */
    period?: string | null;
    /** The user saw the month and chose it, so there is nothing to ask. */
    monthChecked?: boolean;
  } = {},
): Filing {
  const calendar = periodKey(occurredAt);
  if (opts.reversed) return { period: opts.period ?? calendar, monthCheck: null };

  const paidPeriods = new Set<string>([
    ...history.transactions
      .filter((t) => t.subcategoryId === line.id && t.deletedAt == null && t.amountMinor > 0)
      .map((t) => t.period),
    ...history.states.filter((st) => st.subcategoryId === line.id && st.status === 'paid').map((st) => st.period),
  ]);
  const guessed = paymentMonth({
    occurredAt,
    frequency: line.frequency,
    // The LINE's own day only — a category's day is just a default (often the 1st).
    dueDay: line.dueDay ?? null,
    paidPeriods,
    fundsNextMonth: fundsNextMonth(line),
  });
  const period = opts.period ?? guessed.period;

  if (opts.monthChecked || line.frequency !== 'monthly') return { period, monthCheck: null };
  const forward = fundsNextMonth(line);
  const nominal = forward ? shiftPeriod(calendar, 1) : calendar;
  if (period === nominal) return { period, monthCheck: null };

  /*
   * Ask only when it is GENUINELY unclear — NEEDS YOU is for what the app
   * cannot decide, not for every payment off its due date.
   *   early (for a later month): unclear only if an EARLIER month is still
   *     unpaid — then it may be that month's, paid late (tuition on 27 Oct
   *     with October unpaid);
   *   late (for an earlier month): unclear only if THIS month is also unpaid
   *     and due within the window — then it may be this month's, on time.
   * Otherwise the answer is certain (the Wifi bill due the 30th, paid 1 Dec,
   * is November's: December's is a month away) and it is filed silently.
   */
  // Months before the line's FIRST payment are before tracking began, not unpaid.
  const startPeriod = paidPeriods.size ? [...paidPeriods].sort()[0] : null;
  if (startPeriod == null) return { period, monthCheck: null };
  const open = (p: string) => !paidPeriods.has(p) && p >= startPeriod;
  let unclear = false;
  if (period > nominal) {
    for (let p = shiftPeriod(nominal, -1); p < period; p = shiftPeriod(p, 1)) {
      if (open(p)) unclear = true;
    }
  } else if (line.dueDay != null && open(nominal)) {
    const due = expectedDateFor(nominal, line.dueDay, forward).getTime();
    unclear = Math.abs(occurredAt.getTime() - due) <= WINDOW_DAYS * 86_400_000;
  }
  if (!unclear) return { period, monthCheck: null };
  return { period, monthCheck: period < nominal ? 'late' : 'early' };
}
