/**
 * Money moving between the user's OWN accounts, seen from one bank message.
 *
 * Banks often text only one side of a move: DFCC said "credited with
 * LKR158,350 · Transfer Credit-MobileBanking" and nothing about where it came
 * from; a USD→LKR conversion said "debited with USD1,800" and nothing about the
 * rupees. Neither is income or spending, so the review screen offers "moved
 * between my accounts" for them — and, near a month's end, the question every
 * real month raises: is this THIS month's funding, or NEXT month's sent early?
 */

import { periodKey } from '~/features/budget/logic/planning';

/** The last days of a month, when money sent is usually next month's. */
export const MONTH_END_DAYS = 10;

const shift = (period: string, by: number): string => {
  const [y, m] = period.split('-').map(Number);
  return periodKey(new Date(y!, m! - 1 + by, 1));
};

/**
 * The months a move on `at` could be funding for, best first.
 *
 * Only months whose funding is still open: a month already ticked is done and
 * a second tick would overwrite it. Near the month's end — or once this
 * month is done — next month comes first, because that is what the money is for.
 */
export function fundingPeriods({
  at,
  isFunded,
}: {
  at: Date;
  /** Whether that account's funding for `period` is already ticked. */
  isFunded: (period: string) => boolean;
}): string[] {
  const current = periodKey(at);
  const next = shift(current, 1);
  const daysInMonth = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  const nearEnd = daysInMonth - at.getDate() < MONTH_END_DAYS;
  const order = nearEnd || isFunded(current) ? [next, current] : [current, next];
  return order.filter((p) => !isFunded(p));
}

interface Movement {
  direction: string;
  amountMinor: number;
  account: string | null;
  date: string | null;
  time: string | null;
  raw: string;
}

const INTEREST = /\binterest\b|\bint\.?\s*pd\b/i;

/**
 * The interest a debit is the TAX on, when it is.
 *
 * Sri Lankan banks withhold tax on interest (5–10%) as a debit at the same
 * minute as the interest credit, under a name that says nothing — NDB's is
 * "Debit Arrangement". Same account, same moment, a small fraction of an
 * interest credit: that is the tax, not a purchase to file.
 */
export function interestTaxOf(debit: Movement, others: readonly Movement[]): { interestMinor: number; percent: number } | null {
  if (debit.direction !== 'debit' || debit.amountMinor <= 0 || !debit.date || !debit.time) return null;
  if (INTEREST.test(debit.raw)) return null;
  for (const o of others) {
    if (o === debit || o.direction !== 'credit' || !INTEREST.test(o.raw)) continue;
    if (o.account !== debit.account || o.date !== debit.date || o.time !== debit.time) continue;
    const ratio = debit.amountMinor / o.amountMinor;
    if (ratio > 0 && ratio <= 0.2) return { interestMinor: o.amountMinor, percent: Math.round(ratio * 100) };
  }
  return null;
}

/** Within a month: a second send of the same money is the NEXT month's. */
export const REPEAT_WINDOW_DAYS = 35;

/**
 * Two amounts a person would call "the same": exact, or rounded the way people
 * type a figure off a screen (158,346.77 sent as 158,350). Up to 0.2%, never
 * less than one whole unit.
 */
export function almostSame(a: number, b: number): boolean {
  if (a <= 0 || b <= 0) return false;
  return Math.abs(a - b) <= Math.max(100, Math.round(Math.max(a, b) * 0.002));
}

export interface FundingRecord {
  period: string;
  amountMinor: number;
  at: Date;
}

/**
 * "You already sent this here this month" — so this one is next month's.
 *
 * DFCC got 158,347 for November's loan on the 30th, then 158,350 three hours
 * later. Within a month, the same account, almost the same amount: the second
 * is December's money sent early. The caller ASKS — this never ticks a month
 * on its own, because a rebalance can coincide.
 */
export function earlyFunding({
  amountMinor,
  at,
  records,
  isFunded,
}: {
  amountMinor: number;
  at: Date;
  /** This account's funding ticks and moves in. */
  records: readonly FundingRecord[];
  isFunded: (period: string) => boolean;
}): { period: string; previous: FundingRecord } | null {
  const since = at.getTime() - REPEAT_WINDOW_DAYS * 86_400_000;
  const previous = records
    .filter((r) => r.at.getTime() >= since && r.at.getTime() <= at.getTime() && almostSame(r.amountMinor, amountMinor))
    .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (!previous) return null;
  const period = fundingPeriods({ at, isFunded }).find((p) => p > previous.period);
  return period ? { period, previous } : null;
}

/**
 * A move that IS a month's funding, sure enough to tick the month unasked:
 * the amount asked, or rounded UP to a figure people send (115,000 → 120,000,
 * at most 5% over). Less is a top-up; much more is a rebalance — both leave
 * the month for the user to tick.
 */
export function isFundingAmount(movedMinor: number, askedMinor: number): boolean {
  if (askedMinor <= 0) return false;
  return almostSame(movedMinor, askedMinor) || (movedMinor >= askedMinor && movedMinor <= askedMinor * 1.05);
}
