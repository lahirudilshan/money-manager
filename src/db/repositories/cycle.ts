/** Cycle add-on: the tracked person, their periods, and day notes. */

import { and, asc, eq } from 'drizzle-orm';
import { db } from '~/db/client';
import {
  cycleLogs,
  cyclePeriods,
  cycleProfiles,
  type CycleLog,
  type CyclePeriod,
  type CycleProfile,
  type NewCycleLog,
  type NewCycleProfile,
} from '~/db/schema';
import { createId, liveOnly, now, tombstone } from './internal';

/** Deletes are tombstones, like every synced add-on table. */
export const cycleRepo = {
  /** The one tracked person — the first live profile, if any. */
  profile(): CycleProfile | undefined {
    return db.select().from(cycleProfiles).where(liveOnly(cycleProfiles)).orderBy(asc(cycleProfiles.createdAt)).get();
  },

  createProfile(input: Omit<NewCycleProfile, 'id'>): CycleProfile {
    return db.insert(cycleProfiles).values({ ...input, id: createId() }).returning().get();
  },

  updateProfile(id: string, patch: Partial<NewCycleProfile>): void {
    db.update(cycleProfiles).set({ ...patch, updatedAt: now() }).where(eq(cycleProfiles.id, id)).run();
  },

  /** Removes the person and everything logged for them. */
  removeProfile(id: string): void {
    db.update(cyclePeriods).set(tombstone()).where(eq(cyclePeriods.profileId, id)).run();
    db.update(cycleLogs).set(tombstone()).where(eq(cycleLogs.profileId, id)).run();
    db.update(cycleProfiles).set(tombstone()).where(eq(cycleProfiles.id, id)).run();
  },

  periods(profileId: string): CyclePeriod[] {
    return db
      .select()
      .from(cyclePeriods)
      .where(and(eq(cyclePeriods.profileId, profileId), liveOnly(cyclePeriods)))
      .orderBy(asc(cyclePeriods.startsOn))
      .all();
  },

  addPeriod(profileId: string, startsOn: string, endsOn: string | null): CyclePeriod {
    return db.insert(cyclePeriods).values({ id: createId(), profileId, startsOn, endsOn }).returning().get();
  },

  updatePeriod(id: string, patch: { startsOn?: string; endsOn?: string | null }): void {
    db.update(cyclePeriods).set({ ...patch, updatedAt: now() }).where(eq(cyclePeriods.id, id)).run();
  },

  removePeriod(id: string): void {
    db.update(cyclePeriods).set(tombstone()).where(eq(cyclePeriods.id, id)).run();
  },

  logs(profileId: string): CycleLog[] {
    return db
      .select()
      .from(cycleLogs)
      .where(and(eq(cycleLogs.profileId, profileId), liveOnly(cycleLogs)))
      .orderBy(asc(cycleLogs.day))
      .all();
  },

  /** Write one day's notes; a day with nothing left on it is removed. */
  saveLog(profileId: string, day: string, patch: Omit<NewCycleLog, 'id' | 'profileId' | 'day'>): void {
    const existing = db
      .select()
      .from(cycleLogs)
      .where(and(eq(cycleLogs.profileId, profileId), eq(cycleLogs.day, day), liveOnly(cycleLogs)))
      .get();
    const empty = !patch.lh && !patch.mucus && !patch.intimacy && !patch.symptoms?.trim() && !patch.note?.trim();
    if (existing) {
      if (empty) db.update(cycleLogs).set(tombstone()).where(eq(cycleLogs.id, existing.id)).run();
      else db.update(cycleLogs).set({ ...patch, updatedAt: now() }).where(eq(cycleLogs.id, existing.id)).run();
    } else if (!empty) {
      db.insert(cycleLogs).values({ ...patch, id: createId(), profileId, day }).run();
    }
  },
};
