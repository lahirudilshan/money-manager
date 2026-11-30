/** Reminders add-on: reminders and the log of what happened to them. */

import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '~/db/client';
import { reminderEvents, reminders, type NewReminder, type Reminder, type ReminderEvent } from '~/db/schema';
import { createId, liveOnly, now, tombstone } from './internal';

export type ReminderEventKind = 'gotit' | 'snooze' | 'done' | 'skip' | 'cleared';
export type ReminderEventSource = 'app' | 'notification' | 'alarm';

/** Deletes are tombstones, like every synced add-on table. */
export const reminderRepo = {
  all(): Reminder[] {
    return db.select().from(reminders).where(liveOnly(reminders)).orderBy(asc(reminders.startsAt)).all();
  },

  byId(id: string): Reminder | undefined {
    return db
      .select()
      .from(reminders)
      .where(and(eq(reminders.id, id), liveOnly(reminders)))
      .get();
  },

  create(input: Omit<NewReminder, 'id'>): Reminder {
    return db.insert(reminders).values({ ...input, id: createId() }).returning().get();
  },

  update(id: string, patch: Partial<NewReminder>): void {
    db.update(reminders).set({ ...patch, updatedAt: now() }).where(eq(reminders.id, id)).run();
  },

  remove(id: string): void {
    db.update(reminderEvents).set(tombstone()).where(eq(reminderEvents.reminderId, id)).run();
    db.update(reminders).set(tombstone()).where(eq(reminders.id, id)).run();
  },

  logEvent(input: {
    reminderId: string;
    occurrenceAt: number;
    kind: ReminderEventKind;
    at: number;
    source: ReminderEventSource;
  }): void {
    db.insert(reminderEvents).values({ ...input, id: createId() }).run();
  },

  events(reminderId: string, limit = 50): ReminderEvent[] {
    return db
      .select()
      .from(reminderEvents)
      .where(and(eq(reminderEvents.reminderId, reminderId), liveOnly(reminderEvents)))
      .orderBy(desc(reminderEvents.at))
      .limit(limit)
      .all();
  },
};
