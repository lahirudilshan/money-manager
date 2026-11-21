/**
 * Past periods, added at setup or later: typed by hand, or read by AI from a
 * screenshot of another period app, a calendar, or a few lines of notes.
 *
 * AI only READS dates. Everything it reads is cleaned here — future days,
 * duplicates and impossible spacings dropped — and the lengths come from
 * `cycleStats`, the same math the predictions use. A model never decides how
 * long a cycle is.
 *
 * Pure: no React, no database, no network.
 */

import { field } from '~/features/ai/logic/aiForm';
import { addDays, cycleStats, daysBetween, sortedPeriods, type CycleSettings, type PeriodInput } from './cycle';

/** Two starts closer than this are one period read twice, not two cycles. */
const SAME_PERIOD_DAYS = 10;
/** Further back than this says nothing about the next cycle. */
const OLDEST_DAYS = 2 * 365;

export interface PastPeriod {
  startsOn: string;
  endsOn: string | null;
}

/**
 * Tidy a batch of past periods against what is already logged.
 *
 * - drops future starts and anything older than two years;
 * - an end before its start, or more than 12 days after it, is dropped (the
 *   start is kept);
 * - starts within 10 days of a logged one, or of each other, are the same
 *   period: the logged one wins, else the first with an end.
 *
 * Returns only the NEW periods, oldest first.
 */
export function cleanPastPeriods(rows: readonly PastPeriod[], existing: readonly PeriodInput[], today: string): PastPeriod[] {
  const taken = existing.map((p) => p.startsOn);
  const out: PastPeriod[] = [];
  const sorted = [...rows].filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.startsOn)).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  for (const r of sorted) {
    const age = daysBetween(r.startsOn, today);
    if (age < 0 || age > OLDEST_DAYS) continue;
    let endsOn = r.endsOn && /^\d{4}-\d{2}-\d{2}$/.test(r.endsOn) ? r.endsOn : null;
    if (endsOn) {
      const len = daysBetween(r.startsOn, endsOn);
      if (len < 0 || len > 11 || daysBetween(endsOn, today) < 0) endsOn = null;
    }
    if (taken.some((t) => Math.abs(daysBetween(t, r.startsOn)) < SAME_PERIOD_DAYS)) continue;
    const twin = out.findIndex((o) => Math.abs(daysBetween(o.startsOn, r.startsOn)) < SAME_PERIOD_DAYS);
    if (twin >= 0) {
      if (!out[twin].endsOn && endsOn) out[twin] = { startsOn: out[twin].startsOn, endsOn };
      continue;
    }
    out.push({ startsOn: r.startsOn, endsOn });
  }
  return out;
}

/** A period length in days, as AI may give it instead of an end date. */
export function endFromDays(startsOn: string, days: number | null): string | null {
  if (days == null || !Number.isFinite(days) || days < 1 || days > 12) return null;
  return addDays(startsOn, Math.round(days) - 1);
}

export type HistoryFlag = 'short' | 'long' | 'irregular' | 'long-period';

export interface HistorySummary {
  /** Periods the summary rests on. */
  count: number;
  /** Completed cycles between them. */
  cycles: number;
  /** Rounded median — what the cycle-length setting becomes. */
  cycleLength: number | null;
  periodLength: number | null;
  shortest: number | null;
  longest: number | null;
  /** null below three cycles. */
  regular: boolean | null;
  /** Worth a doctor's look (FIGO 2018 / ACOG ranges); words in `flagLine`. */
  flags: HistoryFlag[];
}

/**
 * What a history says, for the setup screen and the AI explanation.
 * `cycleLength` / `periodLength` are null when nothing was learned, so the
 * caller keeps the typed setting.
 */
export function summariseHistory(periods: readonly PeriodInput[], settings: CycleSettings): HistorySummary {
  const sorted = sortedPeriods(periods);
  const stats = cycleStats(sorted, settings);
  const hasEnds = sorted.some((p) => p.endsOn);
  const cycles = stats.lengths.length;
  const cycleLength = cycles === 0 ? null : stats.basis === 'history' ? stats.estimate : Math.round(stats.lengths.reduce((a, b) => a + b, 0) / cycles);
  const flags: HistoryFlag[] = [];
  if (cycles > 0 && stats.shortest != null && stats.shortest < 21) flags.push('short');
  if (cycles > 0 && stats.longest != null && stats.longest > 35) flags.push('long');
  if (stats.regular === false) flags.push('irregular');
  if (hasEnds && stats.periodLength > 7) flags.push('long-period');
  return {
    count: sorted.length,
    cycles,
    cycleLength,
    periodLength: hasEnds ? stats.periodLength : null,
    shortest: stats.shortest,
    longest: stats.longest,
    regular: stats.regular,
    flags,
  };
}

/** One plain line per flag — never alarming, always "worth asking". */
export function flagLine(flag: HistoryFlag): string {
  switch (flag) {
    case 'short':
      return 'Some cycles are shorter than 21 days — worth mentioning to a doctor.';
    case 'long':
      return 'Some cycles are longer than 35 days — worth mentioning to a doctor.';
    case 'irregular':
      return 'Cycle lengths vary by more than a week, so the days ahead are less sure.';
    case 'long-period':
      return 'Periods usually last more than 7 days — worth mentioning to a doctor.';
  }
}

/** "Cycles 27–31 days, usually 29 · periods about 5 days · regular" */
export function summaryLine(s: HistorySummary): string {
  if (s.cycles === 0) return s.count === 1 ? 'One period so far — add another to learn the cycle length.' : 'Add dates to learn the cycle length.';
  const range = s.shortest != null && s.longest != null && s.shortest !== s.longest ? `${s.shortest}–${s.longest} days, usually ${s.cycleLength}` : `${s.cycleLength} days`;
  const parts = [`${s.cycles === 1 ? 'One cycle' : 'Cycles'} ${range}`];
  if (s.periodLength) parts.push(`periods about ${s.periodLength} days`);
  if (s.regular != null) parts.push(s.regular ? 'regular' : 'irregular');
  return parts.join(' · ');
}

// ─── AI read ──────────────────────────────────────────────────────────────────

/** What AI reads from a screenshot or notes: dates only. */
export const PAST_PERIODS_FORM = {
  periods: field.list('Every period shown, one entry each, oldest or newest first as shown.', {
    startsOn: field.date('The first day of the period (bleeding started). YYYY-MM-DD.'),
    endsOn: field.date('The last day of the period, if shown. null when only a start or a length is shown.'),
    days: field.number('How many days it lasted, if shown as a number instead of an end date. null otherwise.', { min: 1, max: 12 }),
  }),
} as const;

export const PAST_PERIODS_DOCUMENT = 'a period or cycle history: a period-tracker screenshot, a calendar with marked days, or notes listing period dates';

export const PAST_PERIODS_PURPOSE = 'Read past menstrual period dates so a cycle tracker can learn the usual cycle length.';

/** Rules that need today's date: years are often missing on a screenshot. */
export function pastPeriodRules(today: string): string[] {
  return [
    `Today is ${today}. When a date has no year, use the most recent year that puts it on or before today.`,
    'A calendar where a run of days is marked or coloured as a period: one entry per run, its first day as startsOn and last as endsOn.',
    'Predicted or future periods (often drawn dashed, faded or labelled "predicted") are NOT past periods — leave them out.',
    'Do not guess a date that is not shown. Do not work out cycle lengths; only read dates.',
    'Ignore names, notes, symptoms and anything that is not a period date.',
  ];
}

/** AI's rows → past periods (end from `days` when only a length was given). */
export function fromAiRows(rows: readonly { startsOn: Date | null; endsOn: Date | null; days: number | null }[], toIso: (d: Date) => string): PastPeriod[] {
  const out: PastPeriod[] = [];
  for (const r of rows) {
    if (!r.startsOn) continue;
    const startsOn = toIso(r.startsOn);
    out.push({ startsOn, endsOn: r.endsOn ? toIso(r.endsOn) : endFromDays(startsOn, r.days) });
  }
  return out;
}
