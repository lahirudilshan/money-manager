/**
 * The "what does this category usually cost" numbers shown above a category's
 * payment history. Pure: takes the category's transactions (every month,
 * archived lines included) and returns the figures the screen reads.
 *
 * Direction: on an income category a positive amount is money IN; on a
 * spending category a negative amount is a refund (also money in). Only the
 * category's main direction counts toward the totals — a refund lowers a
 * month's spend, it isn't a second kind of spending.
 */

export interface InsightTxn {
  id: string;
  subcategoryId: string;
  period: string;
  name: string;
  amountMinor: number;
  date: Date | string | number;
}

export interface MonthTotal {
  period: string;
  /** Net in the category's direction: spend minus refunds, or income received. */
  totalMinor: number;
  count: number;
}

export interface CategoryInsights {
  months: MonthTotal[];
  /** Average over the COMPLETED months with activity (the current month is still running). */
  averageMinor: number | null;
  /** How many completed months the average is built from. */
  averageOver: number;
  current: MonthTotal | null;
  /** Current month vs average, as a fraction (+0.2 = 20 % above usual). Null without an average. */
  currentVsAverage: number | null;
  last: { txn: InsightTxn; daysAgo: number } | null;
  biggest: InsightTxn | null;
  /** Where the money most often goes (or comes from): name with the most payments, when it repeats. */
  topPlace: { name: string; count: number; totalMinor: number } | null;
  /** Months whose net beat the plan (spend over / income under), out of months with activity. */
  overPlanMonths: number;
}

const DAY = 24 * 60 * 60 * 1000;

export function computeCategoryInsights(
  txns: readonly InsightTxn[],
  opts: { income: boolean; currentPeriod: string; planMinor: number; now?: Date },
): CategoryInsights {
  // Positive is the category's own direction either way: received on an
  // income line, paid on a spending one. Negative is the reverse (a refund).
  const directional = (t: InsightTxn) => t.amountMinor;

  const byMonth = new Map<string, MonthTotal>();
  for (const t of txns) {
    const m = byMonth.get(t.period) ?? { period: t.period, totalMinor: 0, count: 0 };
    m.totalMinor += directional(t);
    m.count += 1;
    byMonth.set(t.period, m);
  }
  const months = [...byMonth.values()].sort((a, b) => b.period.localeCompare(a.period));

  const completed = months.filter((m) => m.period < opts.currentPeriod);
  const averageMinor = completed.length
    ? Math.round(completed.reduce((s, m) => s + m.totalMinor, 0) / completed.length)
    : null;
  const current = byMonth.get(opts.currentPeriod) ?? null;
  const currentVsAverage =
    averageMinor && averageMinor > 0 && current ? current.totalMinor / averageMinor - 1 : null;

  const time = (t: InsightTxn) => +new Date(t.date);
  const now = (opts.now ?? new Date()).getTime();
  let lastTxn: InsightTxn | null = null;
  let biggest: InsightTxn | null = null;
  for (const t of txns) {
    if (!lastTxn || time(t) > time(lastTxn)) lastTxn = t;
    if (directional(t) > 0 && (!biggest || directional(t) > directional(biggest))) biggest = t;
  }
  const last = lastTxn
    ? { txn: lastTxn, daysAgo: Math.max(0, Math.floor((startOfDay(now) - startOfDay(time(lastTxn))) / DAY)) }
    : null;

  const places = new Map<string, { name: string; count: number; totalMinor: number }>();
  for (const t of txns) {
    if (directional(t) <= 0) continue;
    const key = t.name.trim().toLowerCase();
    if (!key) continue;
    const p = places.get(key) ?? { name: t.name.trim(), count: 0, totalMinor: 0 };
    p.count += 1;
    p.totalMinor += directional(t);
    places.set(key, p);
  }
  const topPlace =
    [...places.values()].sort((a, b) => b.count - a.count || b.totalMinor - a.totalMinor)[0] ?? null;

  const overPlanMonths =
    opts.planMinor > 0
      ? months.filter((m) => (opts.income ? m.totalMinor < opts.planMinor : m.totalMinor > opts.planMinor)).length
      : 0;

  return {
    months,
    averageMinor,
    averageOver: completed.length,
    current,
    currentVsAverage,
    last,
    biggest,
    topPlace: topPlace && topPlace.count > 1 ? topPlace : null,
    overPlanMonths,
  };
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Bank SMS names arrive as "SPAR . .KELANIYA" or "KEELLS SUPER ....". Collapse
 * the stray dots/dashes and title-case shouty words, keeping short vowel-less
 * ones (TSC, PVT, LTD) as acronyms. Already mixed-case names are left alone.
 */
export function tidyName(raw: string): string {
  const cleaned = raw
    .replace(/(\s*[.\-_*]){2,}\s*/g, ' ')
    .replace(/\s+[.\-]\s*|\s*[.\-]\s+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return raw.trim();
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned
    .split(' ')
    .map((w) => (w.length <= 3 && !/[AEIOU]/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(' ');
}
