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
 * 2. Ovulation sits a luteal phase BEFORE the next period, and that phase
 *    depends on the cycle's length. Bull et al., npj Digital Medicine 2019
 *    (612,613 cycles, table 1): 8.0 days in 15–20 day cycles, 11.0 in 21–24,
 *    12.4 in 25–30 (12.6 at exactly 28), 12.9 from 31 up; SD about 2.2. The
 *    luteal phase starts the day AFTER ovulation, so ovulation is that many
 *    days + 1 before the next period: day 15 of a 28-day cycle.
 * 3. Two different questions, kept apart:
 *    - WHICH days to aim for is the research window placed on the estimate:
 *      the 6 days ending on ovulation, best the last 3 (ASRM 2022). It exists
 *      however irregular the cycle; the wording carries the doubt.
 *    - HOW WIDE the risk is, is the Wilcox curve smeared over where ovulation
 *      could fall. Smearing lowers the peak, so it must never decide the best
 *      days: done that way "peak" was unreachable without an ovulation test.
 * 4. A positive LH test moves the estimate: ovulation follows within about
 *    1–2 days. The next period moves with it.
 * 5. For avoiding a pregnancy everything errs wide: the union of any day with
 *    a 1% chance or more, the fertile window, the calendar rule (Ogino–Knaus:
 *    shortest − 18 to longest − 11) and the Standard Days Method (days 8–19;
 *    CDC: cycles of 26–32 days, not two or more outside that in a year). An
 *    LH test only ever ADDS days. When no rule fits, every day is caution.
 * 6. What is not known is said to be unknown — before the first log, inside a
 *    gap, and once a period is late — never shown as a low chance.
 */

export type Goal = 'conceive' | 'avoid' | 'track';
export type Level = 'low' | 'medium' | 'high' | 'peak';
export type Phase =
  | 'period'
  | 'predicted-period'
  | 'fertile'
  | 'ovulation'
  | 'follicular'
  | 'luteal'
  | 'late'
  | 'unknown';

/** Wilcox 1995 — chance of conceiving from intercourse on day (ovulation + k). */
export const WILCOX_CHANCE: Readonly<Record<number, number>> = {
  [-5]: 0.1,
  [-4]: 0.16,
  [-3]: 0.14,
  [-2]: 0.27,
  [-1]: 0.31,
  [0]: 0.33,
};

/** Bull 2019: [cycle length, mean luteal days]. */
const LUTEAL_BY_LENGTH: readonly (readonly [number, number])[] = [
  [18.4, 8],
  [23.4, 11],
  [27.6, 12.4],
  [28, 12.6],
  [32.4, 12.9],
];
/** Bull 2019: spread of the luteal phase within a cycle-length group. */
const LUTEAL_SD = 2.2;
/** Cycle-to-cycle variation assumed until three cycles are logged (Bull 2019, per woman). */
const DEFAULT_CYCLE_SD = 2.6;
const LH_SD = 0.8;
/** A gap longer than this is a period that was not logged, not a cycle. */
export const MAX_CYCLE = 60;
const MIN_CYCLE = 15;
/** Two starts closer than this are one period logged twice. */
export const SAME_PERIOD_DAYS = 10;
export const MAX_PERIOD_DAYS = 14;
/** The calendar looks six months ahead. */
const FORECAST_DAYS = 220;

/** How many days before the next period ovulation falls, for this cycle length. */
export function ovulationBeforeNext(length: number): number {
  const t = LUTEAL_BY_LENGTH;
  if (length <= t[0][0]) return t[0][1] + 1;
  for (let i = 1; i < t.length; i++) {
    const [x, y] = t[i];
    if (length <= x) {
      const [px, py] = t[i - 1];
      return Math.round(py + ((length - px) / (x - px)) * (y - py) + 1);
    }
  }
  return Math.round(t[t.length - 1][1] + 1);
}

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
  /** Cycles in the last 12 outside 26–32 days, gaps included. */
  outside: number;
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

/** Starts in order, with starts a few days apart read as the one period they are. */
export function sortedPeriods(periods: readonly PeriodInput[]): PeriodInput[] {
  const out: PeriodInput[] = [];
  for (const p of [...periods].sort((a, b) => dayNumber(a.startsOn) - dayNumber(b.startsOn))) {
    const prev = out[out.length - 1];
    if (!prev || daysBetween(prev.startsOn, p.startsOn) >= SAME_PERIOD_DAYS) {
      out.push({ startsOn: p.startsOn, endsOn: p.endsOn });
    } else if (!prev.endsOn && p.endsOn) {
      prev.endsOn = p.endsOn;
    }
  }
  return out;
}

export function cycleStats(periods: readonly PeriodInput[], settings: CycleSettings): CycleStats {
  const sorted = sortedPeriods(periods);
  const lengths: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const len = daysBetween(sorted[i - 1].startsOn, sorted[i].startsOn);
    if (len >= MIN_CYCLE && len <= MAX_CYCLE) lengths.push(len);
  }
  const recent = lengths.slice(-12);
  // Gaps count here: a 70-day cycle is the last thing a calendar rule can cover.
  const outside = sorted
    .slice(-13)
    .map((p, i, all) => (i ? daysBetween(all[i - 1].startsOn, p.startsOn) : null))
    .filter((len) => len !== null && (len < 26 || len > 32)).length;

  const durations = sorted
    .filter((p) => p.endsOn)
    .map((p) => daysBetween(p.startsOn, p.endsOn as string) + 1)
    .filter((d) => d >= 1 && d <= MAX_PERIOD_DAYS)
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
      outside,
      basis: 'setting',
    };
  }

  const shortest = Math.min(...recent);
  const longest = Math.max(...recent);
  if (recent.length < 3) {
    // One or two cycles say something, but not enough to trust over the setting.
    const n = recent.length;
    const estimate = Math.round((recent.reduce((a, b) => a + b, 0) + settings.cycleLength * (3 - n)) / 3);
    return { lengths: recent, estimate, sd: DEFAULT_CYCLE_SD, shortest, longest, periodLength, regular: null, outside, basis: 'blend' };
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
    outside,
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
  /** The estimate before any LH test — avoiding a pregnancy keeps both windows. */
  base: { ovulation: number; sd: number };
  /** How many cycles ahead of the current one; 0 for started cycles. */
  ahead: number;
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

// ─── The calendar rule, for avoiding a pregnancy ──────────────────────────────

export interface CalendarRule {
  /** Cycle days (1 = first day of bleeding) to treat as fertile; null = every day. */
  days: { first: number; last: number } | null;
  /** Why no rule fits. */
  reason: 'irregular' | 'length' | null;
}

export function calendarRule(stats: CycleStats): CalendarRule {
  if (stats.regular === false) return { days: null, reason: 'irregular' };
  const standard = stats.estimate >= 26 && stats.estimate <= 32 && stats.outside < 2;
  const ogino =
    stats.shortest !== null && stats.longest !== null
      ? { first: Math.max(1, stats.shortest - 18), last: stats.longest - 11 }
      : null;
  if (standard) {
    return { days: { first: Math.min(8, ogino?.first ?? 8), last: Math.max(19, ogino?.last ?? 19) }, reason: null };
  }
  // Outside 26–32 days the rhythm rule needs at least six cycles on record.
  if (ogino && stats.lengths.length >= 6) return { days: ogino, reason: null };
  return { days: null, reason: 'length' };
}

// ─── The model ────────────────────────────────────────────────────────────────

export interface DayInfo {
  day: string;
  /** 1 = first day of the period. null when it cannot be known. */
  cycleDay: number | null;
  phase: Phase;
  /** 0–0.33, smeared by the doubt. Not shown as a percentage: it is a population figure. */
  chance: number;
  /** peak = the 3 best days; high = the rest of the fertile window; medium = might be fertile. */
  level: Level;
  /** Someone avoiding a pregnancy must treat this day as fertile. */
  caution: boolean;
  /** Worked out from a forecast rather than this cycle's own signals. */
  predicted: boolean;
  /** The estimated ovulation day. */
  ovulation: boolean;
}

export interface CycleModel {
  stats: CycleStats;
  calendar: CalendarRule;
  /** Completed, current and projected cycles, oldest first. */
  cycles: CycleWindow[];
  /** The cycle that started last, or null before any period is logged. */
  current: CycleWindow | null;
  /** Days past the expected start; 0 on the day it is due. */
  lateBy: number;
  /** When the current cycle's next period was expected, even if that has passed. */
  expected: string | null;
  /** The next expected start; null once late, when nobody can know. */
  nextPeriod: string | null;
  /** Give or take this many days. */
  periodSpread: number;
  info(day: string): DayInfo;
  today: DayInfo;
}

export function buildCycleModel(input: {
  periods: readonly PeriodInput[];
  logs?: readonly DayLogInput[];
  settings: CycleSettings;
  today: string;
}): CycleModel {
  const { today, settings } = input;
  const t = dayNumber(today);
  const periods = sortedPeriods(input.periods.filter((p) => dayNumber(p.startsOn) <= t));
  const stats = cycleStats(periods, settings);
  const calendar = calendarRule(stats);
  // A note dated ahead of today is not evidence of anything.
  const logs = (input.logs ?? []).filter((l) => dayNumber(l.day) <= t);
  const lhDays = logs.filter((l) => l.lh === 'positive').map((l) => dayNumber(l.day)).sort((a, b) => a - b);
  const eggWhite = new Set(logs.filter((l) => l.mucus === 'eggwhite').map((l) => dayNumber(l.day)));
  const wetDays = logs.filter((l) => l.mucus === 'eggwhite' || l.mucus === 'watery').map((l) => dayNumber(l.day));
  const ovSd = Math.min(6, Math.sqrt(stats.sd ** 2 + LUTEAL_SD ** 2));

  /**
   * The surge that counts in [from, to): the first day of the last run of
   * positives. An early false positive (about 7% of cycles) is superseded.
   */
  function surgeIn(from: number, to: number): number | undefined {
    let first: number | undefined;
    let prev: number | undefined;
    for (const d of lhDays) {
      if (d < from || d >= to) continue;
      if (prev === undefined || d - prev > 2) first = d;
      prev = d;
    }
    return first;
  }

  function periodEndOf(p: PeriodInput, next?: PeriodInput): string {
    const end = p.endsOn ?? addDays(p.startsOn, Math.max(1, stats.periodLength) - 1);
    return next && daysBetween(end, next.startsOn) <= 0 ? addDays(next.startsOn, -1) : end;
  }

  function startedCycle(p: PeriodInput, next?: PeriodInput): CycleWindow {
    const start = dayNumber(p.startsOn);
    const gap = next ? daysBetween(p.startsOn, next.startsOn) : null;
    // Over 60 days is probably a period nobody logged: estimate it as usual.
    const completed = gap !== null && gap <= MAX_CYCLE;
    let length = completed ? gap : stats.estimate;
    // Looking back, the next period dates ovulation far better than any forecast.
    const base = { ovulation: start + length - ovulationBeforeNext(length), sd: completed ? LUTEAL_SD : ovSd };
    // Day 5 at the earliest, and before the period is due: a test taken late
    // can turn positive because of a pregnancy.
    const lh = surgeIn(start + 4, start + (completed ? length - 5 : length));
    if (lh !== undefined && !completed) length = lh + 1 + ovulationBeforeNext(length) - start;
    return {
      start: p.startsOn,
      length,
      periodEnd: periodEndOf(p, next),
      ovulation: lh !== undefined ? lh + 1 : base.ovulation,
      sd: lh !== undefined ? LH_SD : base.sd,
      base,
      ahead: 0,
      source: lh !== undefined ? 'lh' : completed ? 'completed' : stats.basis === 'history' ? 'history' : 'setting',
      projected: false,
      periodPredicted: false,
    };
  }

  const cycles = periods.map((p, i) => startedCycle(p, periods[i + 1]));
  const current = cycles.length ? cycles[cycles.length - 1] : null;
  const due = current ? dayNumber(current.start) + current.length : null;
  const lateBy = due === null ? 0 : Math.max(0, t - due);
  const expected = due === null ? null : isoOf(due);

  // Nothing is projected from a date that has already been proved wrong.
  if (due !== null && lateBy === 0) {
    const length = Math.max(MIN_CYCLE, stats.estimate);
    for (let start = due, ahead = 1; start <= t + FORECAST_DAYS; start += length, ahead++) {
      const ovulation = start + length - ovulationBeforeNext(length);
      // Each cycle further out is less certain than the one before it.
      const sd = Math.min(6, Math.sqrt(ovSd ** 2 + ahead * stats.sd ** 2 * 0.5));
      cycles.push({
        start: isoOf(start),
        length,
        periodEnd: periodEndOf({ startsOn: isoOf(start), endsOn: null }),
        ovulation,
        sd,
        base: { ovulation, sd },
        ahead,
        source: stats.basis === 'history' ? 'history' : 'setting',
        projected: true,
        periodPredicted: true,
      });
    }
  }

  function cycleFor(n: number): CycleWindow | null {
    for (let i = cycles.length - 1; i >= 0; i--) {
      if (dayNumber(cycles[i].start) <= n) return cycles[i];
    }
    return null;
  }

  function info(day: string): DayInfo {
    const n = dayNumber(day);
    const cannotTell = (phase: Phase, cycleDay: number | null = null): DayInfo => ({
      day,
      cycleDay,
      phase,
      chance: 0,
      level: 'low',
      caution: true,
      predicted: true,
      ovulation: false,
    });

    if (current && due !== null && n >= due) {
      const sinceStart = n - dayNumber(current.start) + 1;
      if (lateBy > 0) return n <= t ? cannotTell('late', sinceStart) : cannotTell('unknown');
      // Due today and not logged yet: still this cycle, until it is logged.
      if (n === t) return cannotTell('predicted-period', sinceStart);
    }

    const c = cycleFor(n);
    if (!c) return cannotTell('unknown');
    const start = dayNumber(c.start);
    const cycleDay = n - start + 1;
    const inPeriod = n <= dayNumber(c.periodEnd);
    const bleeding: Phase = c.periodPredicted ? 'predicted-period' : 'period';
    if (c.length < MIN_CYCLE || n >= start + c.length) {
      return inPeriod ? cannotTell(bleeding, cycleDay) : cannotTell('unknown');
    }

    const chance = conceptionChance(n, c);
    const fromOvulation = n - c.ovulation;
    const level: Level =
      fromOvulation >= -2 && fromOvulation <= 0
        ? 'peak'
        : (fromOvulation >= -5 && fromOvulation <= 0) || eggWhite.has(n)
          ? 'high'
          : chance >= 0.03
            ? 'medium'
            : 'low';

    // A cycle that has not started may start early or late: pad the rule by it.
    const pad = Math.round(Math.sqrt(c.ahead) * stats.sd);
    const caution =
      calendar.days === null ||
      (cycleDay >= calendar.days.first - pad && cycleDay <= calendar.days.last + pad) ||
      level === 'high' ||
      level === 'peak' ||
      chance >= 0.01 ||
      conceptionChance(n, c.base) >= 0.01 ||
      (n >= c.base.ovulation - 5 && n <= c.base.ovulation) ||
      // Wet mucus, and the three days after it.
      wetDays.some((d) => n >= d && n <= d + 3);

    const ovulation = fromOvulation === 0;
    const phase: Phase = inPeriod
      ? bleeding
      : ovulation
        ? 'ovulation'
        : level === 'high' || level === 'peak'
          ? 'fertile'
          : fromOvulation < 0
            ? 'follicular'
            : 'luteal';
    return { day, cycleDay, phase, chance, level, caution, predicted: c.projected || c.source !== 'lh', ovulation };
  }

  return {
    stats,
    calendar,
    cycles,
    current,
    lateBy,
    expected,
    nextPeriod: lateBy > 0 ? null : expected,
    periodSpread: Math.max(1, Math.min(7, Math.round(current?.source === 'lh' ? LUTEAL_SD : stats.sd))),
    info,
    today: info(today),
  };
}

/** The period still running: started in the last 10 days with no end logged. */
export function ongoingPeriod<P extends PeriodInput>(periods: readonly P[], today: string): P | null {
  let last: P | null = null;
  for (const p of periods) {
    if (daysBetween(p.startsOn, today) < 0) continue;
    if (!last || daysBetween(last.startsOn, p.startsOn) > 0) last = p;
  }
  return last && !last.endsOn && daysBetween(last.startsOn, today) < SAME_PERIOD_DAYS ? last : null;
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

/** The three best days to try: the two before ovulation and the day itself. */
export function bestDays(model: CycleModel, from: string): DayRange | null {
  return nextRun(model, from, (d) => d.level === 'peak');
}

/** The fertile window: the six days ending on ovulation, and any egg-white day. */
export function fertileDays(model: CycleModel, from: string): DayRange | null {
  return nextRun(model, from, (d) => d.level === 'high' || d.level === 'peak');
}

/** The days someone avoiding a pregnancy should treat as fertile. */
export function cautionDays(model: CycleModel, from: string): DayRange | null {
  // Period days included: with short cycles the window can begin during one.
  return nextRun(model, from, (d) => d.caution);
}

/** How sure the forecast is, in words anyone can read. */
export function confidence(model: CycleModel): { label: string; detail: string } {
  const { stats, current } = model;
  if (current?.source === 'lh') {
    return { label: 'Closer guess', detail: 'Uses the positive ovulation test you logged. It is still an estimate.' };
  }
  if (stats.basis !== 'history') {
    const more = 3 - stats.lengths.length + (current ? 0 : 1);
    const basis = stats.basis === 'blend' ? 'the few periods logged so far and the usual length you set' : 'the cycle length you set';
    return {
      label: 'Early guess',
      detail: `Uses ${basis}. Log ${more} more ${more === 1 ? 'period' : 'periods'} to make it personal.`,
    };
  }
  if (stats.regular) {
    const range = stats.shortest === stats.longest ? `${stats.shortest}` : `${stats.shortest}–${stats.longest}`;
    return { label: 'Good guess', detail: `Uses ${stats.lengths.length} logged cycles of ${range} days.` };
  }
  return {
    label: 'Rough guess',
    detail: `Cycles vary from ${stats.shortest} to ${stats.longest} days, so dates can be a week or more out. Ovulation tests help.`,
  };
}
