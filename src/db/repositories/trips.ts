/** Trip planner add-on: trips and their plans. */

import { and, eq } from 'drizzle-orm';
import { db } from '~/db/client';
import { trips, type NewTrip, type Trip } from '~/db/schema';
import { createId, liveOnly, now, tombstone } from './internal';

/** Deletes are tombstones, like every synced add-on table. */
export const tripRepo = {
  all(): Trip[] {
    return db.select().from(trips).where(liveOnly(trips)).all();
  },

  byId(id: string): Trip | undefined {
    return db
      .select()
      .from(trips)
      .where(and(eq(trips.id, id), liveOnly(trips)))
      .get();
  },

  create(input: Omit<NewTrip, 'id'> & { id?: string }): Trip {
    return db
      .insert(trips)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },

  update(id: string, patch: Partial<NewTrip>): Trip | undefined {
    return db
      .update(trips)
      .set({ ...patch, updatedAt: now() })
      .where(eq(trips.id, id))
      .returning()
      .get();
  },

  remove(id: string): void {
    db.update(trips).set(tombstone()).where(eq(trips.id, id)).run();
  },
};
