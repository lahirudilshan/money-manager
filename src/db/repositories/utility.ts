/** Utility meter readings. */

import { asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { db } from '~/db/client';
import {
  billAccounts,
  billNotices,
  type BillAccount,
  meterReadings,
  type BillNotice,
  type MeterReading,
  type NewBillNotice,
  type NewMeterReading,
} from '~/db/schema';
import { createId, now } from './internal';

/**
 * Meter readings taken off utility statements — see `meterReadings` in schema.
 */
export const meterReadingRepo = {
  /** One account's history, oldest first — the order a chart plots in. */
  byAccount(accountNumber: string): MeterReading[] {
    return db
      .select()
      .from(meterReadings)
      .where(eq(meterReadings.accountNumber, accountNumber))
      .orderBy(asc(meterReadings.period))
      .all();
  },

  /**
   * Record a statement's reading, replacing any already held for that period.
   *
   * Upsert rather than insert because the same statement genuinely arrives
   * twice — the user forwards it, and a Shortcut may re-share the whole inbox.
   * Inserting blindly would draw one month as two bars, and the unique index on
   * (account, period) would throw on the second write regardless.
   */
  record(input: Omit<NewMeterReading, 'id'> & { id?: string }): void {
    db.insert(meterReadings)
      .values({ ...input, id: input.id ?? createId() })
      .onConflictDoUpdate({
        target: [meterReadings.accountNumber, meterReadings.period],
        set: {
          units: input.units,
          readingCurrent: input.readingCurrent,
          readingPrevious: input.readingPrevious,
          readingDate: input.readingDate,
          totalDueMinor: input.totalDueMinor,
          monthlyBillMinor: input.monthlyBillMinor,
          updatedAt: now(),
        },
      })
      .run();
  },
};

/**
 * Bills owed, from reminders and statements — see `billNotices` in schema.
 */
export const billNoticeRepo = {
  /** Every live notice, newest first. */
  all(): BillNotice[] {
    return db
      .select()
      .from(billNotices)
      .where(isNull(billNotices.deletedAt))
      .orderBy(desc(billNotices.noticedAt))
      .all();
  },

  /**
   * Record a notice. The same message delivered twice (forwarded, re-shared)
   * updates the row it already made — and never undoes what the user did to
   * it: a line they picked, or a notice they hid, stays that way.
   */
  record(input: Omit<NewBillNotice, 'createdAt' | 'updatedAt' | 'deletedAt' | 'dismissedAt'>): void {
    db.insert(billNotices)
      .values(input)
      .onConflictDoUpdate({
        target: billNotices.id,
        set: {
          biller: input.biller,
          accountNumber: input.accountNumber,
          amountMinor: input.amountMinor,
          currency: input.currency,
          dueOn: input.dueOn,
          period: input.period,
          subcategoryId: sql`COALESCE(${billNotices.subcategoryId}, ${input.subcategoryId ?? null})`,
          updatedAt: now(),
        },
      })
      .run();
  },

  /** The bill line it belongs to, as the user chose. */
  setLine(id: string, subcategoryId: string | null): void {
    db.update(billNotices).set({ subcategoryId, updatedAt: now() }).where(eq(billNotices.id, id)).run();
  },

  /** Hide it — paid elsewhere, or not the user's bill. */
  dismiss(id: string): void {
    const at = now();
    db.update(billNotices).set({ dismissedAt: at, updatedAt: at }).where(eq(billNotices.id, id)).run();
  },
};

/**
 * A bill's own account, named by the user — see `billAccounts` in schema.
 */
export const billAccountRepo = {
  /** Every live account. */
  all(): BillAccount[] {
    return db.select().from(billAccounts).where(isNull(billAccounts.deletedAt)).all();
  },

  /**
   * Name an account (and its house). Keyed by the account, so saving twice —
   * or from two phones — edits the one row. A cleared nickname or house is a
   * real answer and is written as null, not skipped.
   */
  save(input: {
    accountKey: string;
    accountNumber: string;
    biller: string | null;
    nickname: string | null;
    houseId: string | null;
  }): void {
    const at = now();
    db.insert(billAccounts)
      .values({ id: `ba_${input.accountKey}`, ...input })
      .onConflictDoUpdate({
        target: billAccounts.accountKey,
        set: {
          accountNumber: input.accountNumber,
          biller: sql`COALESCE(${input.biller}, ${billAccounts.biller})`,
          nickname: input.nickname,
          houseId: input.houseId,
          deletedAt: null,
          updatedAt: at,
        },
      })
      .run();
  },
};
