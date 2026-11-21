/** Links add-on: boards and the links saved on them. */

import { and, desc, eq } from 'drizzle-orm';
import { db } from '~/db/client';
import {
  linkBoards,
  savedLinks,
  type LinkBoard,
  type NewLinkBoard,
  type NewSavedLink,
  type SavedLink,
} from '~/db/schema';
import { createId, liveOnly, now, tombstone } from './internal';

/**
 * Deletes are tombstones, like Documents: this data syncs between phones, and
 * a tombstone keeps the other phone from bringing a deleted link back.
 */
export const linkBoardRepo = {
  all(): LinkBoard[] {
    return db.select().from(linkBoards).where(liveOnly(linkBoards)).all();
  },

  byId(id: string): LinkBoard | undefined {
    return db
      .select()
      .from(linkBoards)
      .where(and(eq(linkBoards.id, id), liveOnly(linkBoards)))
      .get();
  },

  create(input: Omit<NewLinkBoard, 'id'> & { id?: string }): LinkBoard {
    return db
      .insert(linkBoards)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },

  update(id: string, patch: Partial<NewLinkBoard>): LinkBoard | undefined {
    return db
      .update(linkBoards)
      .set({ ...patch, updatedAt: now() })
      .where(eq(linkBoards.id, id))
      .returning()
      .get();
  },

  /**
   * Remove a board. Its links are either deleted with it or moved to
   * Unsorted — the caller asks the user which. Its sub-collections move to
   * the top level. Returns the ids of links
   * deleted with it, so their cached pictures can go too.
   */
  remove(id: string, links: 'delete' | 'unsort'): string[] {
    const ids = db
      .select({ id: savedLinks.id })
      .from(savedLinks)
      .where(and(eq(savedLinks.boardId, id), liveOnly(savedLinks)))
      .all()
      .map((r) => r.id);
    if (links === 'delete') {
      db.update(savedLinks).set(tombstone()).where(and(eq(savedLinks.boardId, id), liveOnly(savedLinks))).run();
    } else {
      db.update(savedLinks)
        .set({ boardId: null, updatedAt: now() })
        .where(and(eq(savedLinks.boardId, id), liveOnly(savedLinks)))
        .run();
    }
    // Sub-collections are never deleted with their parent: they move up to
    // the top level, links and all.
    db.update(linkBoards)
      .set({ parentId: null, updatedAt: now() })
      .where(and(eq(linkBoards.parentId, id), liveOnly(linkBoards)))
      .run();
    db.update(linkBoards).set(tombstone()).where(eq(linkBoards.id, id)).run();
    return links === 'delete' ? ids : [];
  },
};

export const savedLinkRepo = {
  /** Every live link, newest first. */
  all(): SavedLink[] {
    return db.select().from(savedLinks).where(liveOnly(savedLinks)).orderBy(desc(savedLinks.createdAt)).all();
  },

  byId(id: string): SavedLink | undefined {
    return db
      .select()
      .from(savedLinks)
      .where(and(eq(savedLinks.id, id), liveOnly(savedLinks)))
      .get();
  },

  create(input: Omit<NewSavedLink, 'id'> & { id?: string }): SavedLink {
    return db
      .insert(savedLinks)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },

  update(id: string, patch: Partial<NewSavedLink>): SavedLink | undefined {
    return db
      .update(savedLinks)
      .set({ ...patch, updatedAt: now() })
      .where(eq(savedLinks.id, id))
      .returning()
      .get();
  },

  remove(id: string): void {
    db.update(savedLinks).set(tombstone()).where(eq(savedLinks.id, id)).run();
  },
};
