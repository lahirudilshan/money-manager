/**
 * Cycle add-on: which days a pregnancy is likely, worked out on the phone.
 *
 * Nothing here is AI. The dates come from published fertility research and the
 * periods the user logged, so the same history always gives the same days and
 * nothing leaves the phone to get them. AI only ever EXPLAINS the result (see
 * services/cycleAi.ts).
 *
 * The model, and where each number comes from:
 *
 * 1. Conception chance by day relative to ovulation — Wilcox, Weinberg & Baird,
 *    "Timing of sexual intercourse in relation to ovulation", NEJM 1995
 *    (221 women, 625 cycles, ovulation dated by urinary hormones). Intercourse
 *    on one day only: 5 days before ≈ 10%, 4 ≈ 16%, 3 ≈ 14%, 2 ≈ 27%,
 *    1 ≈ 31%, ovulation day ≈ 33%, the day after ≈ 0. That is the six-day
 *    fertile window.
 * 2. Ovulation sits a luteal phase BEFORE the next period. Bull et al.,
 *    npj Digital Medicine 2019 (612,613 cycles): mean cycle 29.3 days, mean
 *    luteal phase 12.4 days, and only 13% of cycles are 28 days long. The
 *    classic figure (Lenton 1984) is about 14. 13 is used, between the two.
 * 3. We do not KNOW the ovulation day, so the per-day chance is the Wilcox
 *    curve averaged over where ovulation could fall: a normal spread around
 *    the estimate, as wide as this person's cycles vary (plus the luteal
 *    phase's own variation). Regular cycles give a sharp window; irregular
 *    ones honestly give a wide, flat one.
 * 4. A positive LH (ovulation) test overrides the estimate: ovulation follows
 *    the surge by about a day (24–36 hours), so the window snaps to it.
 * 5. For avoiding a pregnancy the window is deliberately wider: the union of
 *    any day with a chance of 1% or more and the calendar-rhythm rule
 *    (Ogino–Knaus: first fertile cycle day = shortest cycle − 18, last =
 *    longest − 11), or, with too few cycles logged, the Standard Days Method
 *    (days 8–19, for cycles of 26–32 days; Arévalo et al., Contraception 2002).
 */

export type Goal = 'conceive' | 'avoid' | 'track';
export type Level = 'low' | 'medium' | 'high' | 'peak';
export type Phase = 'period' | 'predicted-period' | 'fertile' | 'ovulation' | 'follicular' | 'luteal';

/** Wilcox 1995 — chance of conceiving from intercourse on day (ovulation + k). */
export const WILCOX_CHANCE: Readonly<Record<number, number>> = {
  [-5]: 0.1,
  [-4]: 0.16,
  [-3]: 0.14,
  [-2]: 0.27,
  [-1]: 0.31,
  [0]: 0.33,
};

export const LUTEAL_DAYS = 13;
/** Within-person luteal variation, in days. */
const LUTEAL_SD = 1.5;
/** Cycle-to-cycle variation assumed until three cycles are logged. */
const DEFAULT_CYCLE_SD = 3;
/** A gap longer than this is a period that was not logged, not a cycle. */
const MAX_CYCLE = 60;
const MIN_CYCLE = 15;

const MS_DAY = 86_400_000;

// ─── Day arithmetic on YYYY-MM-DD, free of time zones and DST ─────────────────

export function dayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / MS_DAY);
}

export function isoOf(n: number): string {
  return new Date(n * MS_DAY).toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  return isoOf(dayNumber(iso) + days);
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** A local Date as the day the person sees on their calendar. */
export function toIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function fromIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// ─── Inputs ───────────────────────────────────────────────────────────────────

export interface PeriodInput {
  startsOn: string;
  endsOn: string | null;
}

export interface DayLogInput {
  day: string;
  lh: string | null;
  mucus: string | null;
}

export interface CycleSettings {
  cycleLength: number;
  periodLength: number;
}

// ─── Statistics over logged cycles ────────────────────────────────────────────

export interface CycleStats {
  /** Lengths of completed cycles, oldest first (the last 12). */
  lengths: number[];
  /** The length predictions use. */
  estimate: number;
  sd: number;
  shortest: number | null;
  longest: number | null;
  /** Logged durations, or the setting. */
  periodLength: number;
  /** null until three cycles are logged. */
  regular: boolean | null;
  /** 'history' once three cycles are logged, otherwise the typed setting. */
  basis: 'history' | 'blend' | 'setting';
}

function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function stdev(values: readonly number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, values.length - 1));
}

/** Starts, sorted and de-duplicated (two logs of the same day are one period). */
export function sortedPeriods(periods: readonly PeriodInput[]): PeriodInput[] {
  const byStart = new Map<string, PeriodInput>();
  for (const p of periods) {
    const prev = byStart.get(p.startsOn);
    if (!prev || (!prev.endsOn && p.endsOn)) byStart.set(p.startsOn, p);
  }
  return [...byStart.values()].sort((a, b) => dayNumber(a.startsOn) - dayNumber(b.startsOn));
}

export function cycleStats(periods: readonly PeriodInput[], settings: CycleSettings): CycleStats {
  const sorted = sortedPeriods(periods);
  const lengths: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const len = daysBetween(sorted[i - 1].startsOn, sorted[i].startsOn);
    if (len >= MIN_CYCLE && len <= MAX_CYCLE) lengths.push(len);
  }
  const recent = lengths.slice(-12);

  const durations = sorted
    .filter((p) => p.endsOn)
    .map((p) => daysBetween(p.startsOn, p.endsOn as string) + 1)
    .filter((d) => d >= 1 && d <= 12)
    .slice(-6);
  const periodLength = durations.length ? Math.round(median(durations)) : settings.periodLength;

  if (recent.length === 0) {
    return {
      lengths: [],
      estimate: settings.cycleLength,
      sd: DEFAULT_CYCLE_SD,
      shortest: null,
      longest: null,
      periodLength,
      regular: null,
      basis: 'setting',
    };
  }

  const shortest = Math.min(...recent);
  const longest = Math.max(...recent);
  if (recent.length < 3) {
    // One or two cycles say something, but not enough to trust over the setting.
    const n = recent.length;
    const estimate = Math.round((recent.reduce((a, b) => a + b, 0) + settings.cycleLength * (3 - n)) / 3);
    return { lengths: recent, estimate, sd: DEFAULT_CYCLE_SD, shortest, longest, periodLength, regular: null, basis: 'blend' };
  }

  return {
    lengths: recent,
    estimate: Math.round(median(recent)),
    // A few identical cycles do not make the next one certain: real
    // within-person variation is rarely under a day and a half.
    sd: Math.max(1.5, stdev(recent)),
    shortest,
    longest,
    periodLength,
    // FIGO 2018: shortest-to-longest difference of more than 7–9 days is irregular.
    regular: longest - shortest <= 7,
    basis: 'history',
  };
}

// ─── One cycle's window ───────────────────────────────────────────────────────

export interface CycleWindow {
  /** First day of this cycle's period. */
  start: string;
  /** Days until the next period starts. */
  length: number;
  /** Logged (or expected) last day of the period. */
  periodEnd: string;
  /** Estimated ovulation day, as a day number (may be fractional). */
  ovulation: number;
  /** How unsure that is, in days. */
  sd: number;
  /** What the ovulation estimate rests on. */
  source: 'lh' | 'completed' | 'history' | 'setting';
  /** Not started yet — a forecast. */
  projected: boolean;
  /** The period itself is a forecast too. */
  periodPredicted: boolean;
}

/** A discrete normal over whole days, renormalised. */
function spread(center: number, sd: number): [number, number][] {
  const out: [number, number][] = [];
  const lo = Math.floor(center - 4 * sd);
  const hi = Math.ceil(center + 4 * sd);
  let total = 0;
  for (let d = lo; d <= hi; d++) {
    const w = Math.exp(-((d - center) ** 2) / (2 * sd * sd));
    out.push([d, w]);
    total += w;
  }
  return out.map(([d, w]) => [d, w / total]);
}

/** Chance of conceiving from intercourse on day `n`, given this cycle's estimate. */
export function conceptionChance(n: number, window: Pick<CycleWindow, 'ovulation' | 'sd'>): number {
  let chance = 0;
  for (const [ov, w] of spread(window.ovulation, window.sd)) {
    chance += w * (WILCOX_CHANCE[n - ov] ?? 0);
  }
  return chance;
}

export function levelOf(chance: number): Level {
  if (chance >= 0.2) return 'peak';
  if (chance >= 0.1) return 'high';
  if (chance >= 0.03) return 'medium';
  return 'low';
}

// ─── The model ────────────────────────────────────────────────────────────────

export interface DayInfo {
  day: string;
  /** 1 = first day of the period. null before the first logged period. */
  cycleDay: number | null;
  phase: Phase;
  /** 0–0.33: chance of conceiving from intercourse on this day only. */
  chance: number;
  level: Level;
  /** In the wider window someone avoiding a pregnancy should treat as fertile. */
  caution: boolean;
  /** Worked out from a forecast rather than this cycle's own signals. */
  predicted: boolean;
  /** The estimated ovulation day. */
  ovulation: boolean;
}

export interface CycleModel {
  stats: CycleStats;
  /** Completed, current and projected cycles, oldest first. */
  cycles: CycleWindow[];
  /** The cycle today falls in, or null before any period is logged. */
  current: CycleWindow | null;
  /** Days past the expected start, when the period is late. */
  lateBy: number;
  /** The next expected period start. */
  nextPeriod: string | null;
  info(day: string): DayInfo;
  today: DayInfo;
}

const PROJECTED_CYCLES = 6;

export function buildCycleModel(input: {
  periods: readonly PeriodInput[];
  logs?: readonly DayLogInput[];
  settings: CycleSettings;
  today: string;
}): CycleModel {
  const { today, settings } = input;
  const periods = sortedPeriods(input.periods).filter((p) => dayNumber(p.startsOn) <= dayNumber(today));
  const stats = cycleStats(periods, settings);
  const logs = input.logs ?? [];
  const lhDays = logs.filter((l) => l.lh === 'positive').map((l) => dayNumber(l.day));
  const eggWhite = new Set(logs.filter((l) => l.mucus === 'eggwhite').map((l) => l.day));

  const ovSd = Math.min(6, Math.max(1.2, Math.sqrt(stats.sd ** 2 + LUTEAL_SD ** 2)));
  const periodEndOf = (p: PeriodInput) =>
    p.endsOn ?? addDays(p.startsOn, Math.max(1, stats.periodLength) - 1);

  /** The first positive LH test in [from, to), if any. */
  const lhIn = (from: number, to: number) => lhDays.filter((d) => d >= from && d < to).sort((a, b) => a - b)[0];

  const cycles: CycleWindow[] = [];
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    const next = periods[i + 1];
    const start = dayNumber(p.startsOn);
    if (next) {
      const length = daysBetween(p.startsOn, next.startsOn);
      if (length > MAX_CYCLE) {
        // A gap: probably a period nobody logged. Estimate the cycle as usual
        // rather than smear one ovulation over two months.
        cycles.push(window(p, stats.estimate, false));
        continue;
      }
      const lh = lhIn(start, start + length);
      cycles.push({
        start: p.startsOn,
        length,
        periodEnd: periodEndOf(p),
        // Looking back, the next period dates ovulation far better than any forecast.
        ovulation: lh !== undefined ? lh + 1 : start + length - LUTEAL_DAYS,
        sd: lh !== undefined ? 0.8 : LUTEAL_SD,
        source: lh !== undefined ? 'lh' : 'completed',
        projected: false,
        periodPredicted: false,
      });
    } else {
      cycles.push(window(p, stats.estimate, false));
    }
  }

  function window(p: PeriodInput, length: number, projected: boolean): CycleWindow {
    const start = dayNumber(p.startsOn);
    const lh = projected ? undefined : lhIn(start, start + Math.max(length, MAX_CYCLE));
    return {
      start: p.startsOn,
      length,
      periodEnd: periodEndOf(p),
      ovulation: lh !== undefined ? lh + 1 : start + length - LUTEAL_DAYS,
      sd: lh !== undefined ? 0.8 : ovSd,
      source: lh !== undefined ? 'lh' : stats.basis === 'history' ? 'history' : 'setting',
      projected,
      periodPredicted: projected,
    };
  }

  // The current cycle runs until the next period. If that is overdue, the
  // forecast moves with today rather than predicting a start in the past.
  let lateBy = 0;
  let nextPeriod: string | null = null;
  const last = cycles[cycles.length - 1];
  if (last) {
    const expected = dayNumber(last.start) + last.length;
    const t = dayNumber(today);
    if (t >= expected) {
      lateBy = t - expected + 1;
      last.length = t - dayNumber(last.start) + 1;
    }
    nextPeriod = isoOf(dayNumber(last.start) + last.length);
    let start = nextPeriod;
    for (let k = 0; k < PROJECTED_CYCLES; k++) {
      const w = window({ startsOn: start, endsOn: null }, stats.estimate, true);
      // Each cycle further out is less certain than the one before it.
      w.sd = Math.min(6, Math.sqrt(ovSd ** 2 + (k + 1) * stats.sd ** 2 * 0.5));
      cycles.push(w);
      start = addDays(start, stats.estimate);
    }
  }

  const ogino =
    stats.shortest !== null && stats.longest !== null && stats.lengths.length >= 3
      ? { first: stats.shortest - 18, last: stats.longest - 11 }
      : stats.estimate >= 26 && stats.estimate <= 32
        ? { first: 8, last: 19 }
        : null;

  function cycleFor(n: number): CycleWindow | null {
    for (let i = cycles.length - 1; i >= 0; i--) {
      if (dayNumber(cycles[i].start) <= n) return cycles[i];
    }
    return null;
  }

  function info(day: string): DayInfo {
    const n = dayNumber(day);
    const c = cycleFor(n);
    if (!c) {
      return { day, cycleDay: null, phase: 'follicular', chance: 0, level: 'low', caution: false, predicted: true, ovulation: false };
    }
    const cycleDay = n - dayNumber(c.start) + 1;
    let chance = conceptionChance(n, c);
    if (eggWhite.has(day)) chance = Math.max(chance, 0.2);
    const level = levelOf(chance);
    const ovulation = n === Math.round(c.ovulation);
    const inPeriod = n <= dayNumber(c.periodEnd);
    const inOgino = ogino !== null && cycleDay >= Math.max(1, ogino.first) && cycleDay <= ogino.last;
    const caution = chance >= 0.01 || inOgino;
    const phase: Phase = inPeriod
      ? c.periodPredicted
        ? 'predicted-period'
        : 'period'
      : ovulation
        ? 'ovulation'
        : level !== 'low'
          ? 'fertile'
          : n < c.ovulation
            ? 'follicular'
            : 'luteal';
    return { day, cycleDay, phase, chance, level, caution, predicted: c.projected || c.source !== 'lh', ovulation };
  }

  const current = cycleFor(dayNumber(today));
  return { stats, cycles, current, lateBy, nextPeriod, info, today: info(today) };
}

// ─── Summaries the screens show ───────────────────────────────────────────────

export interface DayRange {
  from: string;
  to: string;
}

/** Consecutive days matching `test`, from `from` onwards, within `horizon` days. */
export function nextRun(model: CycleModel, from: string, test: (d: DayInfo) => boolean, horizon = 120): DayRange | null {
  let start: string | null = null;
  for (let i = 0; i < horizon; i++) {
    const day = addDays(from, i);
    const ok = test(model.info(day));
    if (ok && !start) start = day;
    if (!ok && start) return { from: start, to: addDays(day, -1) };
  }
  return start ? { from: start, to: addDays(from, horizon - 1) } : null;
}

/** The days a couple trying should aim for: high or peak chance. */
export function bestDays(model: CycleModel, from: string): DayRange | null {
  return nextRun(model, from, (d) => d.level === 'high' || d.level === 'peak');
}

/** The days someone avoiding a pregnancy should treat as fertile. */
export function cautionDays(model: CycleModel, from: string): DayRange | null {
  // Period days included: with short cycles the window can begin during one.
  return nextRun(model, from, (d) => d.caution);
}

/** How sure the forecast is, in words, for the hero card. */
export function confidence(model: CycleModel): { label: string; detail: string } {
  const { stats, current } = model;
  if (current?.source === 'lh') {
    return { label: 'Sharper', detail: 'Based on the positive ovulation test you logged.' };
  }
  if (stats.basis !== 'history') {
    const more = 3 - stats.lengths.length;
    return {
      label: 'Rough',
      detail: `Based on the cycle length you typed. Log ${more} more ${more === 1 ? 'period' : 'periods'} to make it personal.`,
    };
  }
  if (stats.regular) {
    return { label: 'Good', detail: `Based on ${stats.lengths.length} cycles of ${stats.shortest}–${stats.longest} days.` };
  }
  return {
    label: 'Wide',
    detail: `Cycles vary from ${stats.shortest} to ${stats.longest} days, so the window is wider. Ovulation tests help.`,
  };
}
