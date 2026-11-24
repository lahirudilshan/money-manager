/**
 * The forecast in plain words: what a day is, what to do about it, and what
 * comes next. The ring, the calendar, its legend and the day sheet all read
 * from here, so one day can never be called two different things.
 *
 * For someone avoiding a pregnancy no day is ever called "safe".
 *
 * Pure: no React, no database.
 */

import {
  addDays,
  bestDays,
  cautionDays,
  dayNumber,
  daysBetween,
  fertileDays,
  isoOf,
  ongoingPeriod,
  type CycleModel,
  type DayInfo,
  type DayRange,
  type Goal,
  type PeriodInput,
} from './cycle';
import { short } from './reminders';

export type DayKind =
  | 'period'
  | 'expected'
  | 'best'
  | 'ovulation'
  | 'fertile'
  | 'maybe'
  /** Avoiding: treat as fertile. */
  | 'care'
  /** Avoiding: not the likely days, but nothing solid enough to call them lower chance. */
  | 'protect'
  | 'low'
  | 'late'
  | 'unknown';

/** Avoiding: the days to point at. All days need care when no rule fits, so only the likely ones stand out. */
function likelyFertile(model: CycleModel, info: DayInfo): boolean {
  if (model.calendar.days) return info.caution;
  // Not the 1% edge: with irregular cycles that marks half the month as "likely".
  return info.level !== 'low';
}

/**
 * Avoiding: a lower-chance day shows a heart, which reads as a yes. So it is
 * only claimed from logged cycles that fit a calendar rule, never from a
 * typed length...
 */
function hasLowerDays(model: CycleModel): boolean {
  return model.calendar.days !== null && model.stats.basis === 'history';
}

/** ...and never in a cycle that has not started: that period can come early or late. */
function isAhead(model: CycleModel, info: DayInfo): boolean {
  return model.expected !== null && dayNumber(info.day) >= dayNumber(model.expected);
}

export function dayKind(model: CycleModel, goal: Goal, info: DayInfo): DayKind {
  if (info.phase === 'period') return 'period';
  if (info.phase === 'predicted-period') return 'expected';
  if (info.phase === 'late' || info.phase === 'unknown') return info.phase;
  if (goal === 'avoid') return likelyFertile(model, info) ? 'care' : hasLowerDays(model) && !isAhead(model, info) ? 'low' : 'protect';
  if (info.ovulation) return 'ovulation';
  if (info.level === 'peak') return goal === 'conceive' ? 'best' : 'fertile';
  if (info.level === 'high') return 'fertile';
  return info.level === 'medium' ? 'maybe' : 'low';
}

/** A period day that is fertile too: short cycles do this, and the colour alone would hide it. */
export function fertileDuringPeriod(model: CycleModel, goal: Goal, info: DayInfo): boolean {
  if (info.phase !== 'period' && info.phase !== 'predicted-period') return false;
  return goal === 'avoid' ? likelyFertile(model, info) : info.level === 'high' || info.level === 'peak';
}

/**
 * What a day is drawn as. Egg release is highlighted with the one flower for
 * every goal, over bleeding and protection; dayWord and dayMeaning still say those.
 */
export function shownKind(model: CycleModel, goal: Goal, info: DayInfo): DayKind {
  return info.ovulation ? 'ovulation' : dayKind(model, goal, info);
}

export type DayMark =
  | 'drop'
  | 'dropOutline'
  | 'shield'
  | 'shieldOutline'
  | 'heart'
  | 'heartOutline'
  | 'flower'
  | 'leaf'
  | 'leafOutline'
  | 'clock';

/**
 * The icon on a day, by what the person chose:
 * - avoiding: a shield to protect, an outlined heart for a lower chance;
 * - trying: a heart on the good days for sex;
 * - tracking: leaves for fertility, no advice.
 * Bleeding is always a drop. The flower is egg release and nothing else, for every goal.
 */
export function kindMark(kind: DayKind, goal: Goal): DayMark | null {
  if (kind === 'period') return 'drop';
  if (kind === 'expected') return 'dropOutline';
  if (kind === 'ovulation') return 'flower';
  if (goal === 'avoid') {
    if (kind === 'care' || kind === 'late') return 'shield';
    if (kind === 'protect') return 'shieldOutline';
    // Never the filled heart of a best day.
    return kind === 'low' ? 'heartOutline' : null;
  }
  switch (kind) {
    case 'best':
      return 'heart';
    case 'fertile':
      return goal === 'conceive' ? 'heartOutline' : 'leaf';
    case 'maybe':
      return 'leafOutline';
    case 'late':
      return 'clock';
    default:
      return null;
  }
}

/** A day's own icon. An unknown day still ahead needs a shield when avoiding. */
export function dayMark(model: CycleModel, goal: Goal, info: DayInfo): DayMark | null {
  const kind = shownKind(model, goal, info);
  if (kind === 'unknown' && goal === 'avoid' && isAhead(model, info)) return 'shield';
  return kindMark(kind, goal);
}

export const KIND_WORD: Record<DayKind, string> = {
  period: 'Period',
  expected: 'Period expected',
  best: 'Best day to try',
  ovulation: 'Egg release, likely',
  fertile: 'Fertile day',
  maybe: 'Might be fertile',
  care: 'Fertile: use protection',
  protect: 'Less likely: still protect',
  low: 'Lower chance',
  late: 'Period late',
  unknown: 'Cannot tell yet',
};

/** A kind's name. The flower stands where a shield would, so when avoiding its name asks for protection. */
export function kindWord(kind: DayKind, goal: Goal): string {
  return kind === 'ovulation' && goal === 'avoid' ? 'Egg release: use protection' : KIND_WORD[kind];
}

/** A day's name, with whatever the flower covers. */
export function dayWord(model: CycleModel, goal: Goal, info: DayInfo): string {
  const kind = dayKind(model, goal, info);
  if (info.ovulation && kind === 'period') return 'Period and egg release';
  if (info.ovulation && kind === 'expected') return 'Period expected and egg release';
  return kindWord(shownKind(model, goal, info), goal);
}

/** One sentence on what a day means for this goal. */
export function dayMeaning(model: CycleModel, goal: Goal, info: DayInfo): string {
  const meaning = kindMeaning(model, goal, info);
  return info.ovulation && dayKind(model, goal, info) !== 'ovulation' ? `${meaning} An egg may be released around now, give or take a few days.` : meaning;
}

function kindMeaning(model: CycleModel, goal: Goal, info: DayInfo): string {
  const kind = dayKind(model, goal, info);
  const avoid = goal === 'avoid';
  switch (kind) {
    case 'period':
    case 'expected': {
      const base = kind === 'period' ? 'A bleeding day.' : 'Bleeding may start around now. It can come earlier or later.';
      if (avoid) return `${base} Pregnancy is still possible, so use protection.`;
      return fertileDuringPeriod(model, goal, info) ? `${base} It may also be a fertile day.` : base;
    }
    case 'best':
      return 'One of the 3 days with the best chance. A good day to try.';
    case 'ovulation':
      return goal === 'conceive'
        ? 'An egg is likely released around now. Still one of the best days to try.'
        : 'An egg is likely released around now, give or take a few days.';
    case 'fertile':
      return goal === 'conceive' ? 'Pregnancy can happen. Try every day or two.' : 'Pregnancy can happen on this day.';
    case 'maybe':
      return 'Less likely, but ovulation can move by a few days.';
    case 'care':
      return 'Pregnancy can happen. Use protection or do not have sex.';
    case 'protect':
      return model.calendar.days
        ? 'Less likely, but this is still a guess. Use protection.'
        : 'These cycles are too hard to predict to rule any day out. Use protection.';
    case 'low':
      return avoid ? 'A lower chance, but never zero. Protection is still the sure way.' : 'Pregnancy is less likely on this day.';
    case 'late':
      return avoid
        ? 'The period has not come, so fertile days cannot be ruled out. Use protection.'
        : 'The period has not come yet, so this day cannot be worked out.';
    case 'unknown':
      return avoid ? 'There is not enough logged to know. Use protection.' : 'There is not enough logged to know about this day.';
  }
}

/** What the calendar's key lists, in the order the cycle runs. */
export function legendKinds(model: CycleModel, goal: Goal): DayKind[] {
  const kinds: DayKind[] = ['period'];
  if (model.lateBy > 0) kinds.push('late');
  else kinds.push('expected');
  if (goal === 'avoid') {
    kinds.push('care', 'ovulation', 'protect');
    if (hasLowerDays(model)) kinds.push('low');
  }
  else if (goal === 'conceive') kinds.push('fertile', 'best', 'ovulation', 'maybe', 'low');
  else kinds.push('fertile', 'ovulation', 'maybe', 'low');
  if (model.lateBy > 0) kinds.push('unknown');
  return kinds;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function rangeText(range: DayRange): string {
  if (range.from === range.to) return short(range.from);
  const sameMonth = range.from.slice(0, 7) === range.to.slice(0, 7);
  return `${sameMonth ? Number(range.from.slice(8)) : short(range.from)} – ${short(range.to)}`;
}

export function whenText(day: string, today: string): string {
  const n = daysBetween(today, day);
  return n <= 0 ? 'Now' : n === 1 ? 'Tomorrow' : `In ${n} days`;
}

// ─── The top of the screen ────────────────────────────────────────────────────

export interface Headline {
  /** "Day 17 of about 28". */
  eyebrow: string;
  title: string;
  line: string;
}

export function headline(model: CycleModel, goal: Goal, today: string): Headline {
  const t = model.today;
  const eyebrow =
    model.current && t.cycleDay
      ? // Due today is one day past the length, and "day 29 of about 28" reads as a mistake.
        model.lateBy > 0 || t.cycleDay > model.current.length
        ? `Day ${t.cycleDay}`
        : `Day ${t.cycleDay} of about ${model.current.length}`
      : 'Not started';
  const meaning = dayMeaning(model, goal, t);

  if (model.lateBy > 0) {
    return {
      eyebrow,
      title: `${plural(model.lateBy, 'day')} late`,
      line:
        goal === 'avoid'
          ? 'Use protection. If pregnancy is possible, a home test works from now.'
          : 'If pregnancy is possible, a home test works from now. Log the period if it has started.',
    };
  }
  if (t.phase === 'predicted-period') return { eyebrow, title: 'Period due today', line: meaning };
  if (t.phase === 'period') return { eyebrow, title: `Period day ${t.cycleDay}`, line: meaning };

  if (goal === 'avoid') {
    return { eyebrow, title: dayKind(model, goal, t) === 'low' ? 'Lower chance' : 'Use protection', line: meaning };
  }
  if (goal === 'conceive') {
    if (t.level === 'peak') return { eyebrow, title: 'Best time to try', line: meaning };
    if (t.level === 'high') return { eyebrow, title: 'Fertile today', line: meaning };
    const best = bestDays(model, today);
    if (best && model.nextPeriod && dayNumber(best.from) < dayNumber(model.nextPeriod)) {
      return { eyebrow, title: `Best days in ${plural(daysBetween(today, best.from), 'day')}`, line: meaning };
    }
  }
  if (goal === 'track' && (t.level === 'high' || t.level === 'peak')) {
    return { eyebrow, title: 'Fertile today', line: meaning };
  }
  if (model.nextPeriod) {
    return { eyebrow, title: `Period in ${plural(daysBetween(today, model.nextPeriod), 'day')}`, line: meaning };
  }
  return { eyebrow, title: dayWord(model, goal, t), line: meaning };
}

// ─── What is coming ───────────────────────────────────────────────────────────

export interface Upcoming {
  kind: DayKind;
  title: string;
  value: string;
  when: string;
  from: string;
  note: string | null;
}

export function comingUp(model: CycleModel, goal: Goal, today: string): Upcoming[] {
  if (!model.nextPeriod) return [];
  const spread = model.periodSpread;
  const out: Upcoming[] = [
    {
      kind: 'expected',
      title: 'Next period',
      value: `Around ${short(model.nextPeriod)}`,
      when: whenText(model.nextPeriod, today),
      from: model.nextPeriod,
      note: `Could start ${plural(spread, 'day')} earlier or later`,
    },
  ];
  const add = (kind: DayKind, title: string, range: DayRange | null, note: string | null) => {
    if (!range) return;
    // A window already open is cut at today, so only its end is meaningful.
    const value = range.from === today && range.to !== today ? `Until ${short(range.to)}` : rangeText(range);
    out.push({ kind, title, value, when: whenText(range.from, today), from: range.from, note });
  };

  if (goal === 'avoid') {
    if (model.calendar.days) {
      add('care', 'Use protection', cautionDays(model, today), hasLowerDays(model) ? 'Other days are lower chance, never zero' : 'Still protect on other days until 4 periods are logged');
    } else {
      add('care', 'Most likely fertile', nextLikely(model, today), 'Use protection on every other day too');
    }
  } else {
    add('fertile', 'Fertile days', fertileDays(model, today), 'Pregnancy can happen');
    if (goal === 'conceive') add('best', 'Best days to try', bestDays(model, today), 'The highest chance');
  }
  const ov = model.cycles.find((c) => c.ovulation >= dayNumber(today) && model.info(isoOf(c.ovulation)).ovulation);
  if (ov) {
    const day = isoOf(ov.ovulation);
    const doubt = ov.source === 'lh' ? 'From the ovulation test' : `Give or take ${plural(Math.max(1, Math.round(ov.sd)), 'day')}`;
    // One date must not read as the only day to be careful.
    add('ovulation', 'Egg release', { from: day, to: day }, goal === 'avoid' ? `${doubt}. Protect before and after too` : doubt);
  }
  return out.sort((a, b) => dayNumber(a.from) - dayNumber(b.from));
}

function nextLikely(model: CycleModel, today: string): DayRange | null {
  let from: string | null = null;
  for (let i = 0; i < 120; i++) {
    const day = addDays(today, i);
    const yes = likelyFertile(model, model.info(day));
    if (yes && !from) from = day;
    if (!yes && from) return { from, to: addDays(day, -1) };
  }
  return null;
}

// ─── The one thing to do next ─────────────────────────────────────────────────

export interface NextStep {
  action: 'end' | 'start' | 'history' | 'test' | null;
  title: string;
  body: string;
}

/** Ordered by what matters most: a warning is never hidden behind a chore. */
export function nextStep(model: CycleModel, goal: Goal, periods: readonly PeriodInput[], today: string): NextStep | null {
  if (model.lateBy > 0) {
    return { action: 'start', title: 'Has the period started?', body: 'Log its first day and the calendar fills in again.' };
  }
  if (goal === 'avoid' && !model.calendar.days) {
    return {
      action: model.calendar.reason === 'length' ? 'history' : null,
      title: 'Use protection every day',
      body:
        model.calendar.reason === 'irregular'
          ? 'These cycles change by more than a week, so counting days cannot rule any day out.'
          : 'Counting days needs regular 26–32 day cycles, or 6 logged cycles. Until then no day can be ruled out.',
    };
  }
  const open = ongoingPeriod(periods, today);
  // From the third day on, asking is useful; before that it is noise.
  if (open && daysBetween(open.startsOn, today) >= 2) {
    return { action: 'end', title: 'Has the period ended?', body: 'Tell Dayly the last day so it learns how long periods last.' };
  }
  if (model.stats.basis !== 'history') {
    return { action: 'history', title: 'Make the dates more accurate', body: 'Add the first day of the last 4 periods. It takes a minute.' };
  }
  if (goal === 'conceive' && model.current && model.current.source !== 'lh') {
    const ov = model.current.ovulation;
    const t = dayNumber(today);
    const from = ov - Math.max(5, Math.round(model.current.sd) + 2);
    if (t >= from && t <= ov + 1) {
      return { action: 'test', title: 'Use an ovulation test today', body: 'A pharmacy urine test. Log a positive and the best days move to match it.' };
    }
  }
  return null;
}
