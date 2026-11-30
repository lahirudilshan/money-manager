/**
 * "Has my salary come in?" — answered from the bank's SMS, on its own, only
 * when the app is sure.
 *
 * A credit is scored against each monthly income line from independent pieces
 * of evidence, fused noisy-OR (each one alone leaves room for doubt; together
 * they rarely all line up by accident):
 *
 *   exact amount   the line's own figure, in the currency it is set in (USD
 *                  2,500.00 for a dollar salary) — or the home amount exactly
 *   own account    the message names the account the line is paid into
 *   on time        within a few days of the date it is expected
 *   seen before    an earlier arrival on this line had this same amount
 *
 * Hard gates come first — a credit, a month still open, inside the
 * `paymentMonth` window, and an amount that matches at all. Anything short of
 * `AUTO_RECEIVE_CONFIDENCE` stays a draft for the user to confirm; the app
 * never ticks income on a guess.
 */

import { expectedDateFor, fundsNextMonth, paymentMonth } from './paymentMonth';

/** Auto-mark received only at or above this. */
export const AUTO_RECEIVE_CONFIDENCE = 0.95;

const DAY_MS = 86_400_000;

/** How much each piece of evidence alone convinces, before fusing. */
const EVIDENCE = {
  exactForeign: 0.8,
  exactHome: 0.8,
  /** A home-currency figure within 2% — a converted salary at a moved rate. */
  nearHome: 0.4,
  ownAccount: 0.7,
  onTime: 0.6,
  inWindow: 0.2,
  seenBefore: 0.5,
} as const;

export interface IncomeLineLike {
  id: string;
  type: 'income' | 'expense';
  frequency?: string | null;
  dueDay?: number | null;
  fundsNextMonth?: boolean | null;
  plannedMinor: number;
  foreignAmountMinor?: number | null;
  foreignCurrency?: string | null;
  archivedAt?: Date | number | null;
}

export interface IncomeArrivalInput {
  sms: {
    direction: 'debit' | 'credit';
    /** In the message's currency. */
    amountMinor: number;
    currency?: string | null;
    occurredAt: Date;
  };
  /** The message's amount in home currency (`SmsDraft.amountMinor`). */
  homeAmountMinor: number;
  homeCurrency: string;
  line: IncomeLineLike;
  /** The message's account is the one this line is paid into. */
  ownAccount: boolean;
  /** Months this line already has money for. */
  paidPeriods: ReadonlySet<string>;
  /** Amounts (message currency, minor) of earlier arrivals on this line. */
  pastAmounts: readonly number[];
}

export interface IncomeArrival {
  confidence: number;
  /** The month it is received FOR — null when a gate failed. */
  period: string | null;
  /** Why, in words — for the SMS log. */
  reasons: string[];
}

const NONE: IncomeArrival = { confidence: 0, period: null, reasons: [] };

export function scoreIncomeArrival(input: IncomeArrivalInput): IncomeArrival {
  const { sms, line } = input;
  if (sms.direction !== 'credit' || line.type !== 'income' || line.archivedAt != null) return NONE;
  if (line.frequency !== 'monthly' || line.dueDay == null) return NONE;

  const forward = fundsNextMonth(line);
  const month = paymentMonth({
    occurredAt: sms.occurredAt,
    frequency: 'monthly',
    dueDay: line.dueDay,
    paidPeriods: input.paidPeriods,
    fundsNextMonth: forward,
  });
  const expected = expectedDateFor(month.period, line.dueDay, forward);
  const distance = Math.abs(startOfDay(sms.occurredAt) - expected.getTime()) / DAY_MS;
  // `paymentMonth` falls back to the calendar month when nothing fits; that
  // fallback is not a match, and a month already paid is not open.
  if (distance > 12 || input.paidPeriods.has(month.period)) return NONE;

  const evidence: number[] = [];
  const reasons: string[] = [];
  const currency = (sms.currency || input.homeCurrency).toUpperCase();
  const lineForeign = line.foreignCurrency?.toUpperCase() ?? null;
  const foreignMatch =
    lineForeign != null && line.foreignAmountMinor != null && currency === lineForeign && sms.amountMinor === line.foreignAmountMinor;
  if (foreignMatch) {
    evidence.push(EVIDENCE.exactForeign);
    reasons.push(`exactly ${lineForeign} ${(sms.amountMinor / 100).toFixed(2)}`);
  } else if (line.plannedMinor > 0 && input.homeAmountMinor === line.plannedMinor) {
    evidence.push(EVIDENCE.exactHome);
    reasons.push('exactly the expected amount');
  } else if (line.plannedMinor > 0 && Math.abs(input.homeAmountMinor - line.plannedMinor) <= line.plannedMinor * 0.02) {
    evidence.push(EVIDENCE.nearHome);
    reasons.push('within 2% of the expected amount');
  } else {
    return NONE;
  }

  if (input.ownAccount) {
    evidence.push(EVIDENCE.ownAccount);
    reasons.push('into its own account');
  }
  if (distance <= 3) {
    evidence.push(EVIDENCE.onTime);
    reasons.push(distance === 0 ? 'on the day' : `${Math.round(distance)} day(s) from the expected date`);
  } else {
    evidence.push(EVIDENCE.inWindow);
  }
  if (input.pastAmounts.includes(sms.amountMinor)) {
    evidence.push(EVIDENCE.seenBefore);
    reasons.push('same amount as before');
  }

  const confidence = 1 - evidence.reduce((doubt, p) => doubt * (1 - p), 1);
  return { confidence, period: month.period, reasons };
}

/** The most likely income line for a credit, when one is sure enough to tick. */
export function confidentIncomeArrival(
  candidates: readonly (IncomeArrival & { lineId: string })[],
): (IncomeArrival & { lineId: string }) | null {
  const sure = candidates.filter((c) => c.period != null && c.confidence >= AUTO_RECEIVE_CONFIDENCE);
  // Two lines both "sure" is a contradiction — let the user choose.
  return sure.length === 1 ? sure[0] : null;
}

/**
 * Re-file a forward income's past arrivals into the month they fund.
 *
 * Before `fundsNextMonth` existed the salary landing on 26 Nov was filed to
 * November, so December read "0/2 received" with the money already in. Walks
 * the line's arrivals oldest first, as confirming them would have.
 */
export function planForwardRefile(
  lines: readonly IncomeLineLike[],
  transactions: readonly { id: string; subcategoryId: string; period: string; amountMinor: number; date: Date; deletedAt?: Date | number | null }[],
): { txnId: string; period: string }[] {
  const moves: { txnId: string; period: string }[] = [];
  for (const line of lines) {
    if (line.archivedAt != null || !fundsNextMonth(line) || line.dueDay == null) continue;
    const own = transactions
      .filter((t) => t.subcategoryId === line.id && t.deletedAt == null)
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    const paid = new Set<string>();
    for (const txn of own) {
      if (txn.amountMinor <= 0) continue;
      const month = paymentMonth({
        occurredAt: txn.date,
        frequency: 'monthly',
        dueDay: line.dueDay,
        paidPeriods: paid,
        fundsNextMonth: true,
      });
      paid.add(month.period);
      if (month.period !== txn.period) moves.push({ txnId: txn.id, period: month.period });
    }
  }
  return moves;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
