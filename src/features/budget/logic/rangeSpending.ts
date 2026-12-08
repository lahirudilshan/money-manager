import type { DateSpan } from '~/shared/lib/period';
import type { Minor } from '~/shared/lib/money';

/**
 * Money in and out over ANY date range — today, last week, last year, a custom
 * span — optionally narrowed to one category.
 *
 * The plan board answers "how is THIS month going against the plan". This
 * answers the other everyday question, "what did I spend on X between these
 * dates", from the payments themselves. A split payment counts each part on
 * its own line (exactly as the board does), a refund (negative amount) comes
 * off what was spent, and a credit-card payment is reported on its own —
 * paying a card moves debt, it is not new spending, and counting it would
 * count every card purchase twice.
 */

export type RangeKey =
  | 'today'
  | 'yesterday'
  | 'thisWeek'
  | 'lastWeek'
  | 'thisMonth'
  | 'lastMonth'
  | 'last3Months'
  | 'thisYear'
  | 'lastYear'
  | 'custom';

export const RANGE_OPTIONS: { key: RangeKey; label: string }[] = [
  { key: 'thisMonth', label: 'This month' },
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'thisWeek', label: 'This week' },
  { key: 'lastWeek', label: 'Last week' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'last3Months', label: 'Last 3 months' },
  { key: 'thisYear', label: 'This year' },
  { key: 'lastYear', label: 'Last year' },
  { key: 'custom', label: 'Custom…' },
];

export type { DateSpan } from '~/shared/lib/period';

const day = (y: number, m: number, d: number) => new Date(y, m, d);

/** Monday-start weeks, as Sri Lankan and most calendars print them. */
function mondayOf(date: Date): Date {
  const d = day(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7;
  return day(d.getFullYear(), d.getMonth(), d.getDate() - offset);
}

export function spanFor(key: Exclude<RangeKey, 'custom'>, today: Date): DateSpan {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  switch (key) {
    case 'today':
      return { from: day(y, m, d), to: day(y, m, d + 1) };
    case 'yesterday':
      return { from: day(y, m, d - 1), to: day(y, m, d) };
    case 'thisWeek': {
      const from = mondayOf(today);
      return { from, to: day(from.getFullYear(), from.getMonth(), from.getDate() + 7) };
    }
    case 'lastWeek': {
      const thisMonday = mondayOf(today);
      return {
        from: day(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7),
        to: thisMonday,
      };
    }
    case 'thisMonth':
      return { from: day(y, m, 1), to: day(y, m + 1, 1) };
    case 'lastMonth':
      return { from: day(y, m - 1, 1), to: day(y, m, 1) };
    case 'last3Months':
      // The two full months before this one, plus this month so far.
      return { from: day(y, m - 2, 1), to: day(y, m + 1, 1) };
    case 'thisYear':
      return { from: day(y, 0, 1), to: day(y + 1, 0, 1) };
    case 'lastYear':
      return { from: day(y - 1, 0, 1), to: day(y, 0, 1) };
  }
}

/** The span of the same length immediately before — "vs the previous week". */
export function previousSpan(span: DateSpan, key: RangeKey): DateSpan {
  const { from, to } = span;
  if (key === 'thisMonth' || key === 'lastMonth') {
    return { from: day(from.getFullYear(), from.getMonth() - 1, 1), to: from };
  }
  if (key === 'last3Months') {
    return { from: day(from.getFullYear(), from.getMonth() - 3, 1), to: from };
  }
  if (key === 'thisYear' || key === 'lastYear') {
    return { from: day(from.getFullYear() - 1, 0, 1), to: from };
  }
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  return { from: day(from.getFullYear(), from.getMonth(), from.getDate() - days), to: from };
}

export interface RangeTxn {
  id: string;
  subcategoryId: string;
  name: string;
  amountMinor: Minor;
  date: Date | number;
}

export interface RangeSplit {
  transactionId: string;
  subcategoryId: string;
  amountMinor: Minor;
}

export interface RangeLine {
  id: string;
  name: string;
  type: 'income' | 'expense';
  categoryId: string;
  paysCardId?: string | null;
  /** An income line that only holds money MOVING in ("Bank transfers in") — not earned. */
  transferIn?: boolean;
}

export interface RangeCategory {
  id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
}

export interface RangeBucket {
  id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  outMinor: Minor;
  count: number;
}

export interface RangePayment {
  id: string;
  name: string;
  lineName: string;
  date: Date;
  amountMinor: Minor;
  incoming: boolean;
}

export interface RangeSpending {
  /** Spent, refunds taken off. Card payments excluded. */
  outMinor: Minor;
  /** Earned: arrived on income lines (transfers between own accounts excluded). */
  inMinor: Minor;
  /** Arrived on "Bank transfers in" lines — own money moving, shown apart. */
  transfersInMinor: Minor;
  /** Paid towards credit cards — moving debt, shown apart. */
  cardPaymentsMinor: Minor;
  /** Payments counted in `outMinor`. */
  count: number;
  /** Days the range covers up to today (a future part is not "spent" yet). */
  days: number;
  perDayMinor: Minor;
  /** By category, or by line when exactly one category is chosen. Biggest first. */
  buckets: RangeBucket[];
  /** The biggest single payments out. */
  top: RangePayment[];
}

export function rangeSpending(input: {
  transactions: readonly RangeTxn[];
  splits: readonly RangeSplit[];
  lines: readonly RangeLine[];
  categories: readonly RangeCategory[];
  span: DateSpan;
  /**
   * Narrow to these categories (empty or missing = all). With exactly one,
   * buckets break it down by line; with several, by category.
   */
  categoryIds?: readonly string[] | null;
  today: Date;
  topCount?: number;
}): RangeSpending {
  const { span, today } = input;
  const only = input.categoryIds && input.categoryIds.length > 0 ? new Set(input.categoryIds) : null;
  // One category chosen: show its bills. Several or all: show categories.
  const byLine = only?.size === 1;
  const lineById = new Map(input.lines.map((l) => [l.id, l]));
  const catById = new Map(input.categories.map((c) => [c.id, c]));
  const splitsBy = new Map<string, RangeSplit[]>();
  for (const s of input.splits) {
    const list = splitsBy.get(s.transactionId);
    if (list) list.push(s);
    else splitsBy.set(s.transactionId, [s]);
  }

  let out = 0;
  let incoming = 0;
  let cardPayments = 0;
  let transfersIn = 0;
  const counted = new Set<string>();
  const buckets = new Map<string, RangeBucket>();
  const top: RangePayment[] = [];
  const from = span.from.getTime();
  const to = span.to.getTime();

  for (const txn of input.transactions) {
    const at = new Date(txn.date).getTime();
    if (at < from || at >= to) continue;
    const parts = splitsBy.get(txn.id) ?? [{ transactionId: txn.id, subcategoryId: txn.subcategoryId, amountMinor: txn.amountMinor }];
    let txnOut = 0;
    let txnIn = 0;
    let txnLine: RangeLine | undefined;
    for (const part of parts) {
      const line = lineById.get(part.subcategoryId);
      if (!line) continue;
      if (only && !only.has(line.categoryId)) continue;
      txnLine ??= line;
      if (line.type === 'income' && line.transferIn) {
        transfersIn += part.amountMinor;
        continue;
      }
      if (line.type === 'income') {
        incoming += part.amountMinor;
        txnIn += part.amountMinor;
        continue;
      }
      if (line.paysCardId) {
        cardPayments += part.amountMinor;
        continue;
      }
      out += part.amountMinor;
      txnOut += part.amountMinor;
      const key = byLine ? line.id : line.categoryId;
      const cat = catById.get(line.categoryId);
      const bucket = buckets.get(key) ?? {
        id: key,
        name: byLine ? line.name : (cat?.name ?? 'Other'),
        icon: cat?.icon ?? null,
        color: cat?.color ?? null,
        outMinor: 0,
        count: 0,
      };
      bucket.outMinor += part.amountMinor;
      bucket.count += 1;
      buckets.set(key, bucket);
    }
    if (txnOut > 0) counted.add(txn.id);
    if (txnLine && (txnOut !== 0 || txnIn !== 0)) {
      top.push({
        id: txn.id,
        name: txn.name,
        lineName: txnLine.name,
        date: new Date(txn.date),
        amountMinor: txnOut !== 0 ? txnOut : txnIn,
        incoming: txnOut === 0,
      });
    }
  }

  const end = Math.min(to, day(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime());
  const days = Math.max(1, Math.round((end - from) / 86_400_000));

  return {
    outMinor: out,
    inMinor: incoming,
    transfersInMinor: transfersIn,
    cardPaymentsMinor: cardPayments,
    count: counted.size,
    days,
    perDayMinor: Math.round(out / days),
    buckets: [...buckets.values()].filter((b) => b.outMinor !== 0).sort((a, b) => b.outMinor - a.outMinor),
    top: top
      .filter((p) => !p.incoming && p.amountMinor > 0)
      .sort((a, b) => b.amountMinor - a.amountMinor)
      .slice(0, input.topCount ?? 5),
  };
}

/**
 * The previous span cut to the same number of elapsed days, so a period that
 * is still running is compared fairly: 6 days of this month against the first
 * 6 days of last month, not against all of it. A finished span is untouched.
 */
export function comparableSpan(prev: DateSpan, span: DateSpan, today: Date): DateSpan {
  const tomorrow = day(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (span.to.getTime() <= tomorrow.getTime()) return prev;
  const elapsed = Math.max(1, Math.round((tomorrow.getTime() - span.from.getTime()) / 86_400_000));
  const to = day(prev.from.getFullYear(), prev.from.getMonth(), prev.from.getDate() + elapsed);
  return { from: prev.from, to: to.getTime() < prev.to.getTime() ? to : prev.to };
}

/** Is the span still running (its end is after today)? */
export function isOngoing(span: DateSpan, today: Date): boolean {
  return span.to.getTime() > day(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
}
