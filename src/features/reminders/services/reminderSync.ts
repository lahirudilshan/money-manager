/**
 * Glue between saved reminders and the phone: notifications, AlarmKit alarms,
 * the widgets and the Live Activity. Kept out of `logic/` because it reads the
 * database and talks to native code.
 *
 * Everything funnels through `resyncReminders()`, which first takes in what
 * happened while the app was away (notification buttons, stopped alarms), then
 * rebuilds the whole plan. Rebuild, never diff: the plan is small, and a
 * rebuild cannot drift from the database.
 */

import { reminderRepo, type ReminderEventSource } from '~/db/repositories/reminders';
import { settingsRepo, SETTINGS_KEYS } from '~/db/repositories/settings';
import type { Reminder } from '~/db/schema';
import { parseEnabled } from '~/shared/lib/miniApps';
import {
  clearDeliveredWithPrefix,
  requestNotificationPermission,
  syncReminderNotifications,
} from '~/shared/lib/notifications';
import ReminderAlarms, { type AlarmAuthorization } from '../../../../modules/reminder-alarms';
import {
  ackMark,
  HOUR,
  MINUTE,
  parseDays,
  parseMinutes,
  reminderStatus,
  type AlertStyle,
  type RepeatKind,
  type ReminderSpec,
} from '../logic/reminders';
import { occurrencePrefix, planSchedule, widgetItems } from '../logic/schedule';
import { describeRepeat } from '../logic/wording';

export function toSpec(row: Reminder): ReminderSpec {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    repeat: row.repeat as RepeatKind,
    repeatDays: parseDays(row.repeatDays),
    everyMin: row.everyMin,
    repeatUntil: row.repeatUntil,
    alert: row.alert as AlertStyle,
    nagEveryMin: row.nagEveryMin,
    nagCount: row.nagCount,
    leadMins: parseMinutes(row.leadMins),
    snoozeMin: row.snoozeMin,
    ackedThrough: row.ackedThrough,
    snoozedUntil: row.snoozedUntil,
    doneAt: row.doneAt,
    activeFrom: row.activeFrom,
  };
}

function addOnOn(): boolean {
  return parseEnabled(settingsRepo.get(SETTINGS_KEYS.miniApps)).has('reminders');
}

// ---------------------------------------------------------------------------
// Alarms (AlarmKit)

let ringScreenOpen = false;

/** The ringing screen says when it is up, so a second nag does not stack another. */
export function setRingScreenOpen(open: boolean): void {
  ringScreenOpen = open;
}

export function isRingScreenOpen(): boolean {
  return ringScreenOpen;
}

/** This build has the native module (and so handles notification buttons natively). */
export function hasNativeReminderModule(): boolean {
  return ReminderAlarms != null;
}

/** Whether this build and this iOS can ring real alarms at all. */
export function alarmsSupported(): boolean {
  try {
    return Boolean(ReminderAlarms?.alarmsSupported());
  } catch {
    return false;
  }
}

export function alarmAuthorization(): AlarmAuthorization {
  try {
    return ReminderAlarms?.alarmAuthorization() ?? 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export async function requestAlarmAuthorization(): Promise<AlarmAuthorization> {
  try {
    return (await ReminderAlarms?.requestAlarmAuthorization()) ?? 'unsupported';
  } catch {
    return 'unsupported';
  }
}

/** The default for a new reminder: a real alarm where the phone can ring one. */
export function defaultAlert(): 'alarm' | 'nag' {
  return alarmsSupported() && alarmAuthorization() !== 'denied' ? 'alarm' : 'nag';
}

function alarmsReady(): boolean {
  return alarmsSupported() && alarmAuthorization() === 'authorized';
}

/** Ask for what a reminder of this style needs; returns false if refused. */
export async function ensurePermissions(alert: AlertStyle): Promise<{ notifications: boolean; alarms: AlarmAuthorization }> {
  const notifications = await requestNotificationPermission();
  let alarms = alarmAuthorization();
  if (alert === 'alarm' && alarms === 'notDetermined') alarms = await requestAlarmAuthorization();
  return { notifications, alarms };
}

// ---------------------------------------------------------------------------
// Answering

/**
 * "Got it" / "Done" / "Skip": the occurrence (and anything older) is answered.
 * Stops its alarm and clears its notifications before the rebuild.
 */
export async function answerReminder(
  reminderId: string,
  occurrenceAt: number | null,
  kind: 'gotit' | 'done' | 'skip' | 'cleared',
  source: ReminderEventSource = 'app',
): Promise<void> {
  const row = reminderRepo.byId(reminderId);
  if (!row) return;
  const spec = toSpec(row);
  const now = Date.now();
  const mark = occurrenceAt != null ? Math.max(spec.ackedThrough ?? 0, occurrenceAt) : ackMark(spec, now);
  reminderRepo.update(reminderId, { ackedThrough: mark, snoozedUntil: null });
  reminderRepo.logEvent({ reminderId, occurrenceAt: occurrenceAt ?? mark, kind, at: now, source });
  stopOccurrence(reminderId, occurrenceAt ?? mark);
  await resyncReminders();
}

/** Ring again in `minutes`. */
export async function snoozeReminder(reminderId: string, occurrenceAt: number, minutes: number, source: ReminderEventSource = 'app'): Promise<void> {
  const now = Date.now();
  const until = now + minutes * MINUTE;
  reminderRepo.update(reminderId, { snoozedUntil: until });
  reminderRepo.logEvent({ reminderId, occurrenceAt, kind: 'snooze', at: now, source });
  stopOccurrence(reminderId, occurrenceAt);
  await resyncReminders();
}

function stopOccurrence(reminderId: string, occurrenceAt: number): void {
  try {
    ReminderAlarms?.stopOccurrence(reminderId, occurrenceAt);
  } catch {
    // An old build without the module: the JS side below still clears.
  }
  void clearDeliveredWithPrefix(occurrencePrefix(reminderId, occurrenceAt));
}

/**
 * What happened while the app was away: buttons pressed on notifications
 * (queued by the native handler) and alarms that rang and were stopped.
 * Returns how many changed something.
 */
export function absorbNativeEvents(): number {
  if (!ReminderAlarms) return 0;
  let changed = 0;
  try {
    for (const ack of ReminderAlarms.takeAcks()) {
      const row = reminderRepo.byId(ack.reminderId);
      if (!row) continue;
      if (ack.kind === 'gotit') {
        if ((row.ackedThrough ?? 0) >= ack.occurrenceAt) continue;
        reminderRepo.update(row.id, { ackedThrough: ack.occurrenceAt, snoozedUntil: null });
        reminderRepo.logEvent({ reminderId: row.id, occurrenceAt: ack.occurrenceAt, kind: 'gotit', at: ack.at, source: 'notification' });
      } else if (ack.kind === 'snooze' && ack.until) {
        if ((row.ackedThrough ?? 0) >= ack.occurrenceAt) continue;
        reminderRepo.update(row.id, { snoozedUntil: ack.until });
        reminderRepo.logEvent({ reminderId: row.id, occurrenceAt: ack.occurrenceAt, kind: 'snooze', at: ack.at, source: 'notification' });
      }
      changed += 1;
    }
    for (const stopped of ReminderAlarms.takeStoppedAlarms()) {
      const row = reminderRepo.byId(stopped.reminderId);
      if (!row || (row.ackedThrough ?? 0) >= stopped.occurrenceAt) continue;
      reminderRepo.update(row.id, { ackedThrough: stopped.occurrenceAt, snoozedUntil: null });
      // When exactly it was stopped is not known — only that it was, after it rang.
      reminderRepo.logEvent({ reminderId: row.id, occurrenceAt: stopped.occurrenceAt, kind: 'gotit', at: Date.now(), source: 'alarm' });
      changed += 1;
    }
  } catch (error) {
    console.warn('Reminder events not read:', error);
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Rebuild

let running: Promise<void> | null = null;
let again = false;

/**
 * Rebuild notifications, alarms, widget and Live Activity from the database.
 * Calls while one is running collapse into one more run after it.
 */
export function resyncReminders(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await rebuild();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

async function rebuild(): Promise<void> {
  try {
    if (!addOnOn()) {
      await syncReminderNotifications([]);
      await ReminderAlarms?.syncAlarms([]);
      ReminderAlarms?.setWidgetData(JSON.stringify({ updatedAt: Date.now(), items: [] }));
      ReminderAlarms?.setLiveActivity(null);
      return;
    }

    absorbNativeEvents();
    const specs = reminderRepo.all().map(toSpec);
    const now = Date.now();
    const alarmsOk = alarmsReady();
    const plan = planSchedule(specs, { now, alarmsAvailable: alarmsOk });
    const byId = new Map(specs.map((s) => [s.id, s]));

    await syncReminderNotifications(
      plan.notifications.map((n) => {
        const spec = byId.get(n.reminderId);
        return {
          ...n,
          data: {
            reminderId: n.reminderId,
            occ: n.occurrenceAt,
            snoozeMin: spec?.snoozeMin ?? 10,
            nagEveryMin: spec?.nagEveryMin ?? 5,
          },
        };
      }),
    );
    if (ReminderAlarms) {
      await ReminderAlarms.syncAlarms(alarmsOk ? plan.alarms : []);
      const items = widgetItems(specs, now, (s) => reminderStatus(s, now));
      ReminderAlarms.setWidgetData(JSON.stringify({ updatedAt: now, items }));
      ReminderAlarms.setLiveActivity(liveActivityItem(specs, now));
    }
  } catch (error) {
    console.warn('Reminders sync failed:', error);
  }
}

/**
 * The lock screen's "next reminder": one ringing now, else the next one
 * within 8 hours (a Live Activity cannot stay up much longer than that).
 */
function liveActivityItem(specs: readonly ReminderSpec[], now: number) {
  if (settingsRepo.get(SETTINGS_KEYS.remindersLiveActivity) === 'off') return null;
  let best: { spec: ReminderSpec; at: number; end: number | null; state: string } | null = null;
  for (const spec of specs) {
    const status = reminderStatus(spec, now);
    if (status.kind === 'now') return { title: spec.title, at: status.occ.at, end: status.occ.end, state: 'now', detail: describeRepeat(spec) };
    if (status.kind === 'upcoming' && status.occ.at - now <= 8 * HOUR && (!best || status.occ.at < best.at)) {
      best = { spec, at: status.occ.at, end: status.occ.end, state: 'upcoming' };
    }
  }
  return best ? { title: best.spec.title, at: best.at, end: best.end, state: best.state, detail: describeRepeat(best.spec) } : null;
}
