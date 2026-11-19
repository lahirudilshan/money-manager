/**
 * The same report, months apart: what got better, what got worse.
 *
 * People repeat a check-up every few months. The question the second report
 * answers is not "what is my LDL?" but "is it better than last time?" — so
 * every result is compared with the same test on the last EARLIER day, and
 * the verdict is said in one word: better, worse, the same, or first time.
 *
 * "Better" is not "lower". It is "closer to the normal range": an LDL going
 * down is better, a haemoglobin going down from low is worse. A result that
 * stays inside its range is "the same" however it wobbles — a normal value
 * moving within normal is not news. A high HDL is good, never off.
 *
 * Reports are compared by DAY, not by analysis: one visit's papers are often
 * read as several analyses on the same date, and they are one check-up.
 *
 * Pure: no database, no React.
 */

import { canonicalKey } from './healthMetrics';
import { isOutOfRange, type LabResultLike } from './labReports';

export type Trend = 'better' | 'worse' | 'same' | 'first';

export interface Comparison<R extends LabResultLike = LabResultLike> {
  testKey: string;
  current: R;
  /** The same test on the last earlier day, or null the first time. */
  previous: R | null;
  trend: Trend;
  /** current − previous, when both are numbers. */
  change: number | null;
}

export interface ReportComparison<R extends LabResultLike = LabResultLike> {
  /** The earlier check-up most results were compared with. */
  previousDate: Date | null;
  /** Worse first (most off first), then better, then the same, then first time. */
  items: Comparison<R>[];
  better: number;
  worse: number;
  same: number;
  first: number;
}

/** Small moves (under 2% of the normal band's width) are not a change. */
const NOISE = 0.02;

/** A day key, so one visit's papers count as one check-up. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * How far outside normal a result sits, in band widths; 0 inside.
 * Null when there is no number and no status to go by.
 */
export function distanceOff(row: LabResultLike): number | null {
  const key = canonicalKey(row.testKey);
  const { value, refLow, refHigh } = row;
  if (value === null || (refLow === null && refHigh === null)) {
    if (row.status === 'unknown') return null;
    return isOutOfRange(row.status) && !(key === 'hdl_cholesterol' && row.status === 'high') ? 1 : 0;
  }
  const span =
    refLow !== null && refHigh !== null && refHigh > refLow
      ? refHigh - refLow
      : Math.max(Math.abs(refHigh ?? refLow ?? 1), 1e-6);
  if (refLow !== null && value < refLow) return (refLow - value) / span;
  if (refHigh !== null && value > refHigh) {
    // A high "good" cholesterol is good news.
    if (key === 'hdl_cholesterol') return 0;
    return (value - refHigh) / span;
  }
  return 0;
}

/** One word for how a test moved between two check-ups. */
export function trendBetween(previous: LabResultLike, current: LabResultLike): Trend {
  const before = distanceOff(previous);
  const now = distanceOff(current);
  if (before === null || now === null) return 'same';
  if (before === 0 && now === 0) return 'same';
  if (now < before - NOISE) return 'better';
  if (now > before + NOISE) return 'worse';
  return 'same';
}

const ORDER: Record<Trend, number> = { worse: 0, better: 1, same: 2, first: 3 };

/**
 * Every result in `current` against the same test on the last earlier day in
 * `history` (which may include `current` itself — same-day rows are ignored).
 */
export function compareWithEarlier<R extends LabResultLike>(
  current: readonly R[],
  history: readonly R[],
): ReportComparison<R> {
  if (current.length === 0) {
    return { previousDate: null, items: [], better: 0, worse: 0, same: 0, first: 0 };
  }
  const reportDay = Math.min(...current.map((r) => startOfDay(r.measuredAt)));

  // Latest earlier row per test.
  const earlier = new Map<string, R>();
  for (const row of history) {
    if (startOfDay(row.measuredAt) >= reportDay) continue;
    const key = canonicalKey(row.testKey);
    const seen = earlier.get(key);
    if (!seen || seen.measuredAt.getTime() < row.measuredAt.getTime()) earlier.set(key, row);
  }

  const items: Comparison<R>[] = current.map((row) => {
    const testKey = canonicalKey(row.testKey);
    const previous = earlier.get(testKey) ?? null;
    return {
      testKey,
      current: row,
      previous,
      trend: previous ? trendBetween(previous, row) : 'first',
      change:
        previous && previous.value !== null && row.value !== null ? row.value - previous.value : null,
    };
  });

  items.sort(
    (a, b) =>
      ORDER[a.trend] - ORDER[b.trend] ||
      (distanceOff(b.current) ?? 0) - (distanceOff(a.current) ?? 0),
  );

  // The day most compared results came from — "compared with 12 Jun".
  const counts = new Map<string, { at: Date; n: number }>();
  for (const item of items) {
    if (!item.previous) continue;
    const k = dayKey(item.previous.measuredAt);
    const entry = counts.get(k) ?? { at: item.previous.measuredAt, n: 0 };
    entry.n += 1;
    counts.set(k, entry);
  }
  const previousDate =
    [...counts.values()].sort((a, b) => b.n - a.n || b.at.getTime() - a.at.getTime())[0]?.at ?? null;

  const count = (t: Trend) => items.filter((i) => i.trend === t).length;
  return {
    previousDate,
    items,
    better: count('better'),
    worse: count('worse'),
    same: count('same'),
    first: count('first'),
  };
}

/** How one test's history moved at its latest check-up. */
export function latestTrend<R extends LabResultLike>(
  history: readonly R[],
): Comparison<R> | null {
  if (history.length === 0) return null;
  const sorted = [...history].sort((a, b) => a.measuredAt.getTime() - b.measuredAt.getTime());
  const current = sorted[sorted.length - 1];
  return compareWithEarlier([current], sorted).items[0] ?? null;
}

/*
 * ---------------------------------------------------------------------------
 * Side by side — every check-up as a column
 * ---------------------------------------------------------------------------
 */

export interface CompareColumn {
  key: string;
  date: Date;
}

export interface CompareRow<R extends LabResultLike = LabResultLike> {
  testKey: string;
  testName: string;
  category: string;
  unit: string | null;
  /** One cell per column, newest first; null when not tested that day. */
  cells: (R | null)[];
  /** Latest against the one before it. */
  trend: Trend;
}

export interface CompareTable<R extends LabResultLike = LabResultLike> {
  columns: CompareColumn[];
  rows: CompareRow<R>[];
}

/**
 * Every check-up day as a column (newest first) and every test as a row.
 * Tests seen only once still get a row, so nothing is hidden; rows that
 * moved come first, and within those, worse before better.
 */
export function compareTable<R extends LabResultLike>(
  results: readonly R[],
  maxColumns = 6,
): CompareTable<R> {
  const days = new Map<string, Date>();
  for (const r of results) {
    const k = dayKey(r.measuredAt);
    const seen = days.get(k);
    if (!seen || seen.getTime() < r.measuredAt.getTime()) days.set(k, r.measuredAt);
  }
  const columns = [...days.entries()]
    .map(([key, date]) => ({ key, date }))
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .slice(0, maxColumns);
  const index = new Map(columns.map((c, i) => [c.key, i]));

  const byTest = new Map<string, R[]>();
  for (const r of results) {
    const k = canonicalKey(r.testKey);
    byTest.set(k, [...(byTest.get(k) ?? []), r]);
  }

  const rows: CompareRow<R>[] = [];
  for (const [testKey, list] of byTest) {
    const cells: (R | null)[] = columns.map(() => null);
    for (const r of list) {
      const i = index.get(dayKey(r.measuredAt));
      if (i === undefined) continue;
      const held = cells[i];
      if (!held || held.measuredAt.getTime() < r.measuredAt.getTime()) cells[i] = r;
    }
    if (cells.every((c) => c === null)) continue;
    const latest = cells.find((c) => c !== null) as R;
    rows.push({
      testKey,
      testName: latest.testName,
      category: latest.category,
      unit: latest.unit,
      cells,
      trend: latestTrend(list)?.trend ?? 'first',
    });
  }

  rows.sort(
    (a, b) =>
      ORDER[a.trend] - ORDER[b.trend] ||
      a.category.localeCompare(b.category) ||
      a.testName.localeCompare(b.testName),
  );
  return { columns, rows };
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
