/**
 * Reminders add-on: when a reminder happens, and what state it is in.
 *
 * Pure TypeScript — no React, no database — so every rule here is tested.
 *
 * ## The shape of a reminder
 *
 * A reminder is a moment (`startsAt`) or a window (`startsAt`–`endsAt`), and it
 * can recur on a calendar rule (`repeat`). Inside a window it can also tick
 * every N minutes (`everyMin`) — "drink water every 2 hours, 9 to 5" — which
 * iPhone Reminders cannot express at all.
 *
 * Each concrete time it happens is an OCCURRENCE, identified by its start in
 * epoch ms. Occurrences are never stored: they are worked out from the rule,
 * so editing a reminder can never leave a stale one behind.
 *
 * ## What has been handled
 *
 * `ackedThrough` is a high-water mark: every occurrence starting at or before
 * it was answered ("Got it", "Done", or the missed list cleared). One number
 * instead of a row per occurrence, because occurrences are only ever answered
 * in order — you cannot meaningfully say "Got it" to next Tuesday's alarm.
 *
 * `activeFrom` stops a new or re-timed reminder from reporting occurrences
 * that fell before it existed as "missed".
 */

export type RepeatKind = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';

/**
 * How hard a reminder tries to get through.
 *
 * - `alarm`  — rings like the Clock app until "Got it", through silent mode
 *              and Focus (AlarmKit, iOS 26+). Older iOS: falls back to `nag`.
 * - `nag`    — a notification with a sound that comes back every few minutes
 *              until "Got it".
 * - `gentle` — one notification, like iPhone Reminders.
 */
export type AlertStyle = 'alarm' | 'nag' | 'gentle';

export interface ReminderSpec {
  id: string;
  title: string;
  notes?: string | null;
  /** First occurrence's start, epoch ms. */
  startsAt: number;
  /** First occurrence's end, epoch ms — a window. Null for a moment. */
  endsAt: number | null;
  repeat: RepeatKind;
  /** `weekly` only: days of the week, 0 = Sunday. Empty = the start's weekday. */
  repeatDays: readonly number[];
  /** Inside the window, an occurrence every this many minutes. Needs `endsAt`. */
  everyMin: number | null;
  /** No occurrence starts after this, epoch ms. */
  repeatUntil: number | null;
  alert: AlertStyle;
  /** `nag`: minutes between repeats. */
  nagEveryMin: number;
  /** `nag`: how many times in all, the first one included. */
  nagCount: number;
  /** Early warnings, minutes before the start ("1440" = a day ahead). */
  leadMins: readonly number[];
  snoozeMin: number;
  ackedThrough: number | null;
  snoozedUntil: number | null;
  /** The whole reminder is finished — nothing more will be scheduled. */
  doneAt: number | null;
  /** Occurrences ending before this are ignored, epoch ms. */
  activeFrom: number;
}

export interface Occurrence {
  reminderId: string;
  /** Start, epoch ms — also its identity. */
  at: number;
  /** End of the window, epoch ms, or null for a moment. */
  end: number | null;
  /** 1-based position inside an `everyMin` window, and how many there are. */
  slot?: { index: number; of: number };
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Safety stop for the generator — a rule that never matches cannot hang. */
const MAX_STEPS = 2_000;

export const NAG_LIMITS = { minEvery: 1, maxEvery: 60, minCount: 2, maxCount: 12 } as const;

/**
 * Calendar occurrences' starts, from the first one on, as local dates — the
 * window's own start before `everyMin` splits it.
 *
 * Local-time arithmetic (`setDate`, `setMonth`) on purpose: "every day at 9"
 * must stay at 9 across a daylight-saving change, which adding 24 hours would
 * not.
 */
function* calendarStarts(spec: ReminderSpec): Generator<Date> {
  const first = new Date(spec.startsAt);
  const day = first.getDate();
  const month = first.getMonth();

  if (spec.repeat === 'none') {
    yield first;
    return;
  }

  const weekly = new Set(spec.repeatDays.length ? spec.repeatDays : [first.getDay()]);

  for (let step = 0; step < MAX_STEPS; step++) {
    const d = new Date(first);
    switch (spec.repeat) {
      case 'daily':
        d.setDate(first.getDate() + step);
        break;
      case 'weekdays':
      case 'weekly':
        d.setDate(first.getDate() + step);
        break;
      case 'monthly': {
        // Clamp: the 31st becomes the 30th in April, the 28th/29th in February.
        d.setDate(1);
        d.setMonth(first.getMonth() + step);
        d.setDate(Math.min(day, daysInMonth(d.getFullYear(), d.getMonth())));
        break;
      }
      case 'yearly': {
        d.setDate(1);
        d.setFullYear(first.getFullYear() + step);
        d.setMonth(month);
        d.setDate(Math.min(day, daysInMonth(d.getFullYear(), month)));
        break;
      }
    }
    if (spec.repeat === 'weekdays' && (d.getDay() === 0 || d.getDay() === 6)) continue;
    if (spec.repeat === 'weekly' && !weekly.has(d.getDay())) continue;
    yield d;
  }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/** How long one window lasts, in ms (0 for a moment). */
function windowLength(spec: ReminderSpec): number {
  return spec.endsAt != null && spec.endsAt > spec.startsAt ? spec.endsAt - spec.startsAt : 0;
}

/** Split one window into its `everyMin` slots, or return it whole. */
function expand(spec: ReminderSpec, start: Date): Occurrence[] {
  const length = windowLength(spec);
  const at = start.getTime();
  const end = length > 0 ? at + length : null;
  const every = spec.everyMin && spec.everyMin > 0 && end != null ? spec.everyMin * MINUTE : 0;
  if (!every || end == null) return [{ reminderId: spec.id, at, end }];

  const slots: number[] = [];
  for (let t = at; t <= end && slots.length < 288; t += every) slots.push(t);
  return slots.map((t, i) => ({ reminderId: spec.id, at: t, end: null, slot: { index: i + 1, of: slots.length } }));
}

/**
 * Every occurrence that overlaps [from, to), in time order.
 *
 * An occurrence counts when any part of it lies in the range — a window that
 * opened an hour ago and is still open is "now", not "past".
 */
export function occurrencesBetween(spec: ReminderSpec, from: number, to: number): Occurrence[] {
  const out: Occurrence[] = [];
  const length = windowLength(spec);
  for (const start of calendarStarts(spec)) {
    const t = start.getTime();
    if (spec.repeatUntil != null && t > spec.repeatUntil) break;
    if (t >= to) break;
    if (t + length < from) continue;
    for (const occ of expand(spec, start)) {
      const last = occ.end ?? occ.at;
      if (last >= from && occ.at < to) out.push(occ);
    }
  }
  return out;
}

/** The first occurrence starting after `now`, or null when there is none. */
export function nextOccurrence(spec: ReminderSpec, now: number): Occurrence | null {
  if (spec.doneAt != null) return null;
  for (const start of calendarStarts(spec)) {
    const t = start.getTime();
    if (spec.repeatUntil != null && t > spec.repeatUntil) return null;
    if (t + windowLength(spec) < now) continue;
    const hit = expand(spec, start).find((o) => o.at > now);
    if (hit) return hit;
  }
  return null;
}

export function isHandled(spec: ReminderSpec, occ: Occurrence): boolean {
  if (spec.doneAt != null) return true;
  if (spec.ackedThrough != null && occ.at <= spec.ackedThrough) return true;
  return (occ.end ?? occ.at) < spec.activeFrom;
}

/**
 * Until when an unanswered occurrence is still trying to get through — after
 * this it is "missed" (or, for `gentle`, simply overdue).
 */
export function alertingUntil(spec: ReminderSpec, occ: Occurrence): number {
  const nagSpan = (Math.max(1, spec.nagCount) - 1) * spec.nagEveryMin * MINUTE;
  const base =
    spec.alert === 'nag' ? occ.at + nagSpan : spec.alert === 'alarm' ? occ.at + 15 * MINUTE : occ.at + HOUR;
  const snoozed = spec.snoozedUntil != null && spec.snoozedUntil > occ.at ? spec.snoozedUntil + nagSpan : 0;
  return Math.max(base, occ.end ?? 0, snoozed);
}

export type ReminderStatus =
  /** Its time has come and it has not been answered. */
  | { kind: 'now'; occ: Occurrence }
  /** Answered nothing, and stopped trying. */
  | { kind: 'missed'; occ: Occurrence; count: number }
  | { kind: 'upcoming'; occ: Occurrence }
  /** Nothing left to happen. */
  | { kind: 'done' };

/** How far back an unanswered occurrence still shows as missed. */
export const MISSED_LOOKBACK = 7 * DAY;

/**
 * Where a reminder stands at `now`.
 *
 * "now" wins over "missed": a reminder ringing right now is the thing to
 * answer, and answering it clears the older misses too (the high-water mark).
 */
export function reminderStatus(spec: ReminderSpec, now: number): ReminderStatus {
  if (spec.doneAt != null) return { kind: 'done' };

  const recent = occurrencesBetween(spec, now - MISSED_LOOKBACK, now + 1).filter((o) => !isHandled(spec, o));
  const live = recent.filter((o) => o.at <= now && alertingUntil(spec, o) >= now);
  if (live.length) return { kind: 'now', occ: live[live.length - 1] };

  const missed = recent.filter((o) => alertingUntil(spec, o) < now);
  if (missed.length) return { kind: 'missed', occ: missed[missed.length - 1], count: missed.length };

  const next = nextOccurrence(spec, now);
  return next ? { kind: 'upcoming', occ: next } : { kind: 'done' };
}

/**
 * "Got it": everything up to and including the occurrence happening now (or
 * the latest one already past) is answered. Returns the new high-water mark.
 */
export function ackMark(spec: ReminderSpec, now: number): number {
  const past = occurrencesBetween(spec, now - MISSED_LOOKBACK, now + 1).filter((o) => o.at <= now);
  const latest = past.length ? past[past.length - 1].at : now;
  return Math.max(spec.ackedThrough ?? 0, latest);
}

/**
 * A one-off reminder whose only occurrence has been answered is finished;
 * a repeating one never is, unless it ran past `repeatUntil`.
 */
export function isFinished(spec: ReminderSpec, now: number): boolean {
  if (spec.doneAt != null) return true;
  const status = reminderStatus(spec, now);
  return status.kind === 'done';
}

export interface ReminderGroups<T> {
  now: T[];
  missed: T[];
  today: T[];
  upcoming: T[];
  done: T[];
}

/** The home screen's sections: ringing, missed, later today, later on, done. */
export function groupReminders<T extends { spec: ReminderSpec }>(items: readonly T[], now: number): ReminderGroups<T & { status: ReminderStatus }> {
  const groups: ReminderGroups<T & { status: ReminderStatus }> = { now: [], missed: [], today: [], upcoming: [], done: [] };
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  for (const item of items) {
    const status = reminderStatus(item.spec, now);
    const row = { ...item, status };
    if (status.kind === 'now') groups.now.push(row);
    else if (status.kind === 'missed') groups.missed.push(row);
    else if (status.kind === 'upcoming') (status.occ.at <= endOfToday.getTime() ? groups.today : groups.upcoming).push(row);
    else groups.done.push(row);
  }
  const at = (r: { status: ReminderStatus }) => ('occ' in r.status ? r.status.occ.at : 0);
  groups.now.sort((a, b) => at(a) - at(b));
  groups.missed.sort((a, b) => at(b) - at(a));
  groups.today.sort((a, b) => at(a) - at(b));
  groups.upcoming.sort((a, b) => at(a) - at(b));
  return groups;
}

/** Parse the stored comma list ("1440,60") into sorted unique minutes. */
export function parseMinutes(raw: string | null | undefined): number[] {
  if (!raw) return [];
  const out = new Set<number>();
  for (const part of raw.split(',')) {
    const n = Number(part.trim());
    if (Number.isFinite(n) && n > 0 && n <= 60 * 24 * 60) out.add(Math.round(n));
  }
  return [...out].sort((a, b) => b - a);
}

export function serialiseMinutes(list: readonly number[]): string | null {
  const clean = parseMinutes(list.join(','));
  return clean.length ? clean.join(',') : null;
}

/** Weekly days, stored as "1,3,5". */
export function parseDays(raw: string | null | undefined): number[] {
  if (!raw) return [];
  return [...new Set(raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort();
}

export function serialiseDays(days: readonly number[]): string | null {
  const clean = parseDays(days.join(','));
  return clean.length ? clean.join(',') : null;
}

/** Problems that stop a reminder from being saved, in words, or null. */
export function validateReminder(
  input: Pick<ReminderSpec, 'title' | 'startsAt' | 'endsAt' | 'repeat' | 'everyMin' | 'repeatUntil'>,
  now: number,
): string | null {
  if (!input.title.trim()) return 'Give it a name.';
  if (input.endsAt != null && input.endsAt <= input.startsAt) return 'The end has to be after the start.';
  if (input.everyMin != null) {
    if (input.endsAt == null) return 'Repeating inside a window needs an end time.';
    if (input.everyMin < 5) return 'Every 5 minutes is the shortest gap.';
  }
  if (input.repeatUntil != null && input.repeatUntil < input.startsAt) return 'It stops repeating before it starts.';
  if (input.repeat === 'none' && (input.endsAt ?? input.startsAt) <= now) return 'That time has already passed.';
  return null;
}
