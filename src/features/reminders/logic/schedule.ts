/**
 * Turn reminders into what the phone must hold: notifications and alarms.
 *
 * Pure: given the reminders and the clock, it returns the plan. The service
 * layer (services/reminderSync.ts) cancels the old plan and hands this one to
 * expo-notifications and the native alarm module.
 *
 * ## Why a budget
 *
 * iOS keeps at most 64 pending notifications for the WHOLE app, and funding,
 * maintenance and cycle reminders share them. A nagging reminder costs one
 * notification per repeat, so the plan takes the nearest ones first and stops
 * at `notificationBudget`. Nothing is lost: the plan is rebuilt every time the
 * app opens, after every edit and after every "Got it".
 *
 * AlarmKit alarms are a separate pool, but not unlimited either
 * (`maximumLimitReached`), so they are budgeted too.
 *
 * ## Identifiers
 *
 * `rem:<reminderId>:<occurrenceStart>:<part>`. The native "Got it" handler
 * cancels every pending notification with the prefix `rem:<id>:<start>:`, so
 * the nag chain stops even when the app is not running. Keep the shape in step
 * with modules/reminder-alarms/ios/ReminderAlarmsModule.swift.
 */

import {
  alertingUntil,
  isHandled,
  MINUTE,
  occurrencesBetween,
  type Occurrence,
  type ReminderSpec,
} from './reminders';
import { describeLead, formatClock } from './wording';

export const REMINDER_PREFIX = 'rem:';
export const REMINDER_CATEGORY = 'dayly-reminder';
export const REMINDER_LEAD_CATEGORY = 'dayly-reminder-lead';
/** The bundled ringing sound for `nag` (see app.json → expo-notifications sounds). */
export const NAG_SOUND = 'dayly_chime.wav';

export interface PlannedNotification {
  id: string;
  reminderId: string;
  occurrenceAt: number;
  fireAt: number;
  title: string;
  body: string;
  /** Rings with the bundled sound and breaks through as time-sensitive. */
  loud: boolean;
  /** The early-warning kind has no "Got it" — there is nothing to stop yet. */
  category: typeof REMINDER_CATEGORY | typeof REMINDER_LEAD_CATEGORY;
  route: string;
}

export interface PlannedAlarm {
  /** Stable per occurrence so a rebuild with nothing changed is a no-op. */
  key: string;
  reminderId: string;
  occurrenceAt: number;
  fireAt: number;
  title: string;
  snoozeMin: number;
}

export interface SchedulePlan {
  notifications: PlannedNotification[];
  alarms: PlannedAlarm[];
}

export interface PlanOptions {
  now: number;
  /** AlarmKit is present and allowed. Without it `alarm` falls back to `nag`. */
  alarmsAvailable: boolean;
  /** How far ahead to look. */
  horizonMs?: number;
  notificationBudget?: number;
  alarmBudget?: number;
}

export const DEFAULT_HORIZON = 14 * 24 * 60 * MINUTE;
export const DEFAULT_NOTIFICATION_BUDGET = 24;
export const DEFAULT_ALARM_BUDGET = 40;

export function notificationId(reminderId: string, occurrenceAt: number, part: string): string {
  return `${REMINDER_PREFIX}${reminderId}:${occurrenceAt}:${part}`;
}

/** The prefix the native handler cancels on "Got it". */
export function occurrencePrefix(reminderId: string, occurrenceAt: number): string {
  return `${REMINDER_PREFIX}${reminderId}:${occurrenceAt}:`;
}

export function ringRoute(reminderId: string, occurrenceAt: number): string {
  return `/mini/reminders/ring?id=${reminderId}&occ=${occurrenceAt}`;
}

/** When the nagging chain for one occurrence fires, in order. */
export function nagTimes(spec: ReminderSpec, occ: Occurrence, now: number): number[] {
  const every = Math.max(1, spec.nagEveryMin) * MINUTE;
  const snoozed = spec.snoozedUntil != null && spec.snoozedUntil > now && spec.snoozedUntil > occ.at;
  const start = snoozed ? (spec.snoozedUntil as number) : occ.at;
  const count = Math.max(1, spec.nagCount);
  // A window keeps nudging until it closes, at the same pace, up to the cap.
  const until = Math.max(start + (count - 1) * every, occ.end ?? 0);
  const times: number[] = [];
  for (let t = start; t <= until && times.length < 24; t += every) times.push(t);
  // A window always gets a last call shortly before it closes.
  if (occ.end != null) {
    const lastCall = occ.end - 10 * MINUTE;
    if (lastCall > start && !times.some((t) => Math.abs(t - lastCall) < every / 2)) times.push(lastCall);
    times.sort((a, b) => a - b);
  }
  return times.filter((t) => t > now);
}

function body(spec: ReminderSpec, occ: Occurrence, part: { index: number; of: number } | null, lastCall: boolean): string {
  const bits: string[] = [];
  if (lastCall && occ.end != null) bits.push(`Last call — ends at ${formatClock(occ.end)}`);
  else if (occ.end != null) bits.push(`Until ${formatClock(occ.end)}`);
  if (occ.slot) bits.push(`${occ.slot.index} of ${occ.slot.of} today`);
  if (spec.notes?.trim()) bits.push(spec.notes.trim());
  if (part && part.of > 1 && part.index > 1) bits.push(`Reminder ${part.index} of ${part.of} · tap Got it to stop`);
  else if (part && part.of > 1) bits.push('Keeps reminding until you tap Got it');
  return bits.join(' · ') || 'Tap Got it when you have seen this';
}

/**
 * The plan for every reminder, nearest first, within the budgets.
 *
 * `alarm` occurrences become AlarmKit alarms when available. Early warnings
 * are always plain notifications — they are a heads-up, not the thing itself.
 */
export function planSchedule(specs: readonly ReminderSpec[], options: PlanOptions): SchedulePlan {
  const { now, alarmsAvailable } = options;
  const horizon = options.horizonMs ?? DEFAULT_HORIZON;
  const notificationBudget = options.notificationBudget ?? DEFAULT_NOTIFICATION_BUDGET;
  const alarmBudget = options.alarmBudget ?? DEFAULT_ALARM_BUDGET;

  const notifications: PlannedNotification[] = [];
  const alarms: PlannedAlarm[] = [];

  for (const spec of specs) {
    if (spec.doneAt != null) continue;
    const maxLead = Math.max(0, ...spec.leadMins) * MINUTE;
    // From a day back: an occurrence that started earlier may still be nagging
    // or snoozed — `alertingUntil` below decides.
    const occs = occurrencesBetween(spec, now - 24 * 60 * MINUTE, now + horizon + maxLead);
    for (const occ of occs) {
      if (isHandled(spec, occ)) continue;
      if (alertingUntil(spec, occ) < now) continue;

      const route = ringRoute(spec.id, occ.at);

      for (const lead of spec.leadMins) {
        const fireAt = occ.at - lead * MINUTE;
        if (fireAt <= now || fireAt > now + horizon) continue;
        notifications.push({
          id: notificationId(spec.id, occ.at, `lead${lead}`),
          reminderId: spec.id,
          occurrenceAt: occ.at,
          fireAt,
          title: spec.title,
          body: `${describeLead(lead)} · at ${formatClock(occ.at)}${spec.notes?.trim() ? ` · ${spec.notes.trim()}` : ''}`,
          loud: false,
          category: REMINDER_LEAD_CATEGORY,
          route,
        });
      }

      if (occ.at > now + horizon) continue;

      const style = spec.alert === 'alarm' && !alarmsAvailable ? 'nag' : spec.alert;
      const snoozedNow = spec.snoozedUntil != null && spec.snoozedUntil > now && spec.snoozedUntil > occ.at;

      if (style === 'alarm') {
        const fireAt = snoozedNow ? (spec.snoozedUntil as number) : occ.at;
        if (fireAt > now) {
          alarms.push({
            key: `${spec.id}:${occ.at}:${fireAt}`,
            reminderId: spec.id,
            occurrenceAt: occ.at,
            fireAt,
            title: spec.title,
            snoozeMin: spec.snoozeMin,
          });
        }
        // One alarm at the start, ringing until it is stopped — stopping it IS
        // the answer, so a window gets no extra nudges on top.
        continue;
      }

      if (style === 'gentle') {
        const fireAt = snoozedNow ? (spec.snoozedUntil as number) : occ.at;
        if (fireAt > now) {
          notifications.push({
            id: notificationId(spec.id, occ.at, 'main'),
            reminderId: spec.id,
            occurrenceAt: occ.at,
            fireAt,
            title: spec.title,
            body: body(spec, occ, null, false),
            loud: false,
            category: REMINDER_CATEGORY,
            route,
          });
        }
        continue;
      }

      const times = nagTimes(spec, occ, now);
      const all = nagTimes(spec, occ, Number.NEGATIVE_INFINITY);
      times.forEach((fireAt) => {
        const index = all.indexOf(fireAt) + 1;
        const lastCall = occ.end != null && fireAt === occ.end - 10 * MINUTE;
        notifications.push({
          id: notificationId(spec.id, occ.at, `n${index}`),
          reminderId: spec.id,
          occurrenceAt: occ.at,
          fireAt,
          title: spec.title,
          body: body(spec, occ, { index, of: all.length }, lastCall),
          loud: true,
          category: REMINDER_CATEGORY,
          route,
        });
      });
    }
  }

  notifications.sort((a, b) => a.fireAt - b.fireAt);
  alarms.sort((a, b) => a.fireAt - b.fireAt);
  return {
    notifications: notifications.slice(0, notificationBudget),
    alarms: alarms.slice(0, alarmBudget),
  };
}

export interface WidgetItem {
  id: string;
  title: string;
  at: number;
  end: number | null;
  alert: string;
  /** "now" | "missed" | "upcoming" — the widget colours by it. */
  state: 'now' | 'missed' | 'upcoming';
}

/**
 * What the home and lock screen widgets show: what needs answering, then the
 * next few occurrences across every reminder, in time order.
 */
export function widgetItems(specs: readonly ReminderSpec[], now: number, statusOf: (s: ReminderSpec) => { kind: string; occ?: Occurrence }, limit = 8): WidgetItem[] {
  const urgent: WidgetItem[] = [];
  const later: WidgetItem[] = [];
  for (const spec of specs) {
    const status = statusOf(spec);
    if ((status.kind === 'now' || status.kind === 'missed') && status.occ) {
      urgent.push({ id: spec.id, title: spec.title, at: status.occ.at, end: status.occ.end, alert: spec.alert, state: status.kind });
    }
    if (spec.doneAt != null) continue;
    for (const occ of occurrencesBetween(spec, now, now + DEFAULT_HORIZON)) {
      if (occ.at <= now || isHandled(spec, occ)) continue;
      later.push({ id: spec.id, title: spec.title, at: occ.at, end: occ.end, alert: spec.alert, state: 'upcoming' });
      if (later.length > limit * 4) break;
    }
  }
  later.sort((a, b) => a.at - b.at);
  return [...urgent, ...later].slice(0, limit);
}
