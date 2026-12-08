/** Offers read from promotion SMS — see `offers` in schema. */

import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';
import { db } from '~/db/client';
import { offers, type NewOffer, type Offer } from '~/db/schema';
import { now } from './internal';

export const offerRepo = {
  /** Every offer not hidden, newest first. */
  all(): Offer[] {
    return db
      .select()
      .from(offers)
      .where(and(isNull(offers.deletedAt), isNull(offers.dismissedAt)))
      .orderBy(desc(offers.receivedAt))
      .all();
  },

  /**
   * Record an offer. The same promo twice keeps the first row — and whatever
   * the user did to it (saved, hidden). Returns whether it was new.
   */
  record(input: Omit<NewOffer, 'createdAt' | 'updatedAt' | 'deletedAt' | 'savedAt' | 'dismissedAt'>): boolean {
    const existing = db.select({ id: offers.id }).from(offers).where(eq(offers.id, input.id)).get();
    if (existing) return false;
    db.insert(offers).values(input).onConflictDoNothing().run();
    return true;
  },

  /** "Remind me" on or off. */
  setSaved(id: string, saved: boolean): void {
    db.update(offers).set({ savedAt: saved ? now() : null, updatedAt: now() }).where(eq(offers.id, id)).run();
  },

  dismiss(id: string): void {
    const at = now();
    db.update(offers).set({ dismissedAt: at, updatedAt: at }).where(eq(offers.id, id)).run();
  },

  /**
   * Delete offers that ended before `isoDay`, and undated ones received before
   * `undatedBefore` — of no use to anyone once over.
   */
  purgeEnded(isoDay: string, undatedBefore: Date): void {
    db.delete(offers)
      .where(or(lt(offers.validUntil, isoDay), and(isNull(offers.validUntil), lt(offers.receivedAt, undatedBefore))))
      .run();
  },
};
