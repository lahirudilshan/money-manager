/**
 * Repositories behind SMS intake: the learned merchant rules, the review queue
 * and the durable intake log.
 */

import { and, desc, eq, sql } from 'drizzle-orm';
import { merchantKey, type MerchantRule, type RuleUpsert } from '~/features/sms/logic/merchantRules';
import { SEED_MERCHANT_PATTERNS } from '~/features/sms/logic/smsCategoryHints';
import { SHIPPED_MERCHANTS, type ShippedTemplate } from '~/features/sms/logic/learnedCatalog';
import type { CatalogPlan } from '~/features/sms/logic/catalogSync';
import { db, expoDb } from '~/db/client';
import type { SmsTemplate } from '~/features/sms/logic/smsTemplates';
import type { CategoryHint } from '~/features/sms/logic/smsCategoryHints';
import {
  merchantRules,
  smsInbox,
  smsTemplates,
  type SmsTemplateRow,
  transactions,
  type MerchantRuleRow,
  type NewSmsInboxRow,
  type SmsInboxRow,
  type SmsInboxStatus,
} from '~/db/schema';
import { createId, now } from './internal';

/**
 * The learned merchant → line map (see core/merchantRules.ts for the matching
 * logic, which stays pure; this is only storage).
 *
 * Reads return the plain `MerchantRule` shape the core module expects, so the
 * ranking code never sees a Drizzle row or a nullable timestamp.
 */
export const merchantRuleRepo = {
  all(): MerchantRule[] {
    return db
      .select()
      .from(merchantRules)
      .orderBy(desc(merchantRules.hitCount))
      .all()
      .map(toMerchantRule);
  },

  /**
   * Apply the edit `planRuleUpsert` decided on. Inserting records a brand-new
   * merchant; strengthening bumps `hitCount` and re-points the rule at the line
   * the user actually chose — which is what turns a correction into learning.
   */
  apply(upsert: RuleUpsert): void {
    if (upsert.kind === 'insert') {
      db.insert(merchantRules)
        .values({
          id: createId(),
          pattern: upsert.pattern,
          subcategoryId: upsert.subcategoryId,
          hint: upsert.hint,
          source: 'learned',
          hitCount: 1,
        })
        .run();
      return;
    }

    db.update(merchantRules)
      .set({
        subcategoryId: upsert.subcategoryId,
        // A corrected rule is now user-authored, whatever it started as.
        source: 'learned',
        hitCount: sql`${merchantRules.hitCount} + 1`,
        updatedAt: now(),
      })
      .where(eq(merchantRules.id, upsert.id))
      .run();
  },

  /**
   * Populate the shipped merchant patterns once, so a brand-new install already
   * recognises the common Sri Lankan chains instead of asking about every one.
   * Idempotent: patterns that already exist are skipped, so this is safe to run
   * on every launch and never overwrites what the user has taught.
   */
  seed(): void {
    const existing = new Set(
      db.select({ pattern: merchantRules.pattern }).from(merchantRules).all().map((r) => r.pattern),
    );

    // The built-in list, then what the crowd taught (learnedCatalog.json).
    const sources: (typeof SEED_MERCHANT_PATTERNS)[number][] = [
      ...SEED_MERCHANT_PATTERNS,
      ...SHIPPED_MERCHANTS.map(([hint, key]): (typeof SEED_MERCHANT_PATTERNS)[number] => [hint, [key]]),
    ];
    const rows = sources.flatMap(([hint, patterns]) =>
      patterns
        .map((pattern) => merchantKey(pattern))
        .filter((pattern) => {
          if (!pattern || existing.has(pattern)) return false;
          existing.add(pattern);
          return true;
        })
        .map((pattern) => ({
          id: createId(),
          pattern,
          // Seeds carry the hint only — they cannot know the user's lines.
          subcategoryId: null,
          hint,
          source: 'seed' as const,
          hitCount: 0,
        })),
    );

    if (rows.length > 0) db.insert(merchantRules).values(rows).run();
  },

  /**
   * Apply a merge plan from the shared catalog (see core/catalogSync.ts).
   *
   * Inserted rows carry `subcategoryId: null` and stay `source: 'seed'`: the
   * catalog knows what a merchant IS, never which of this user's lines it
   * belongs to. Keeping them 'seed' is what makes them eligible for a later
   * catalog correction — and what stops them being uploaded back as votes,
   * which would let the catalog endlessly re-confirm its own output.
   *
   * Returns the counts the Settings screen reports.
   */
  applyCatalog(plan: CatalogPlan): { inserted: number; updated: number } {
    for (const row of plan.insert) {
      db.insert(merchantRules)
        .values({
          id: createId(),
          pattern: row.pattern,
          subcategoryId: null,
          hint: row.hint,
          source: 'seed',
          hitCount: 0,
        })
        .run();
    }

    for (const row of plan.updateHint) {
      db.update(merchantRules)
        .set({ hint: row.hint, updatedAt: now() })
        .where(eq(merchantRules.id, row.id))
        .run();
    }

    return { inserted: plan.insert.length, updated: plan.updateHint.length };
  },

  remove(id: string): void {
    db.delete(merchantRules).where(eq(merchantRules.id, id)).run();
  },

  /**
   * Store hints AI gave for merchants nothing else recognised — hint-only
   * rules, `source: 'ai'`. Insert-only: a merchant that gained any rule in the
   * meantime (the user filed it, the catalog named it) is skipped, so AI can
   * never overwrite better evidence. Returns how many were added.
   */
  insertAiHints(rows: readonly { pattern: string; hint: CategoryHint }[]): number {
    const existing = new Set(
      db.select({ pattern: merchantRules.pattern }).from(merchantRules).all().map((r) => r.pattern),
    );
    let added = 0;
    for (const row of rows) {
      if (!row.pattern || existing.has(row.pattern)) continue;
      existing.add(row.pattern);
      db.insert(merchantRules)
        .values({ id: createId(), pattern: row.pattern, subcategoryId: null, hint: row.hint, source: 'ai', hitCount: 0 })
        .run();
      added++;
    }
    return added;
  },

  /** Replace a rule's hint — null when the user's choice showed it was wrong. */
  setHint(id: string, hint: CategoryHint | null): void {
    db.update(merchantRules).set({ hint, updatedAt: now() }).where(eq(merchantRules.id, id)).run();
  },
};

/**
 * Templates AI taught this device (see features/sms/logic/smsTemplates.ts).
 * Storage only — building, matching and judging stay pure.
 */
export const smsTemplateRepo = {
  all(): SmsTemplate[] {
    return db.select().from(smsTemplates).all().map(toSmsTemplate);
  },

  /** Add a template unless one with the same skeleton exists. True if added. */
  add(template: Omit<SmsTemplate, 'id' | 'hits' | 'misses'>): boolean {
    const existing = db
      .select({ id: smsTemplates.id })
      .from(smsTemplates)
      .where(eq(smsTemplates.skeleton, template.skeleton))
      .get();
    if (existing) return false;
    db.insert(smsTemplates)
      .values({
        id: createId(),
        skeleton: template.skeleton,
        direction: template.direction,
        kind: template.kind,
        currency: template.currency,
        origin: template.origin,
        status: template.status,
      })
      .run();
    return true;
  },

  /**
   * Add the templates shipped in the app (learnedCatalog.json) that this
   * device does not have. One that is here already — including one this user's
   * corrections disabled — is left as it is. Returns how many were added.
   */
  addShipped(templates: readonly ShippedTemplate[]): number {
    if (templates.length === 0) return 0;
    const existing = new Set(db.select({ skeleton: smsTemplates.skeleton }).from(smsTemplates).all().map((r) => r.skeleton));
    const rows = templates
      .filter((t) => {
        if (existing.has(t.skeleton)) return false;
        existing.add(t.skeleton);
        return true;
      })
      .map((t) => ({
        id: createId(),
        skeleton: t.skeleton,
        direction: t.direction,
        kind: t.kind,
        currency: t.currency,
        origin: 'crowd' as const,
        // Reviewed in a commit before it shipped — see learnedCatalog.ts.
        status: 'trusted' as const,
      }));
    if (rows.length > 0) db.insert(smsTemplates).values(rows).run();
    return rows.length;
  },

  judge(id: string, patch: Pick<SmsTemplate, 'status' | 'hits' | 'misses'>): void {
    db.update(smsTemplates).set({ ...patch, updatedAt: now() }).where(eq(smsTemplates.id, id)).run();
  },

  /** Trusted templates learned HERE and not yet offered to the crowd. */
  unshared(): SmsTemplate[] {
    return db
      .select()
      .from(smsTemplates)
      .where(and(eq(smsTemplates.origin, 'ai'), eq(smsTemplates.status, 'trusted'), sql`${smsTemplates.sharedAt} IS NULL`))
      .all()
      .map(toSmsTemplate);
  },

  markShared(skeletons: readonly string[]): void {
    for (const skeleton of skeletons) {
      db.update(smsTemplates).set({ sharedAt: new Date(), updatedAt: now() }).where(eq(smsTemplates.skeleton, skeleton)).run();
    }
  },
};

function toSmsTemplate(row: SmsTemplateRow): SmsTemplate {
  return {
    id: row.id,
    skeleton: row.skeleton,
    direction: row.direction,
    kind: row.kind as SmsTemplate['kind'],
    currency: row.currency ?? null,
    origin: row.origin,
    status: row.status,
    hits: row.hits,
    misses: row.misses,
  };
}

/** Drizzle row → the plain shape core/merchantRules.ts ranks over. */
function toMerchantRule(row: MerchantRuleRow): MerchantRule {
  return {
    id: row.id,
    pattern: row.pattern,
    subcategoryId: row.subcategoryId,
    hint: (row.hint as MerchantRule['hint']) ?? null,
    source: row.source,
    hitCount: row.hitCount,
    updatedAt: row.updatedAt.getTime(),
  };
}

/**
 * The durable SMS review queue.
 *
 * Every write here is idempotent on `fingerprint`, which is what lets the drain
 * be retried safely: the file is cleared only AFTER these rows land, so a crash
 * in between replays the same messages and the unique index absorbs them.
 */
export const smsInboxRepo = {
  /**
   * The text of every bank message this device has kept — the review queue
   * and the intake log together, de-duplicated. What the balance backfill
   * reads: each one may state what an account held at that moment.
   */
  /** Text of every message received in the last `days` days, whatever became of it. */
  recentRawMessages(days: number): string[] {
    const since = Date.now() - days * 86_400_000;
    return (
      expoDb.getAllSync(`SELECT raw FROM sms_inbox WHERE received_at >= ?`, since) as { raw: string }[]
    ).map((row) => row.raw);
  },

  everyRawMessage(): string[] {
    return (
      expoDb.getAllSync(`SELECT raw FROM sms_inbox UNION SELECT raw FROM sms_log`) as { raw: string }[]
    ).map((row) => row.raw);
  },

  /**
   * Every confirmed message with the line the user filed it under.
   *
   * The line is recovered from what the confirmation wrote: a transaction
   * carries the message as its note
   * (under a "Vehicle: …" line for fuel), and a dated bill's month carries
   * "From SMS: <message>". Messages whose record has since been deleted come
   * back with no line and are skipped by callers.
   */
  confirmedWithLine(): { raw: string; subcategoryId: string | null }[] {
    return expoDb.getAllSync(
      `SELECT i.raw AS raw,
              COALESCE(
                (SELECT t.subcategory_id FROM transactions t
                  WHERE t.note = i.raw
                     OR (t.note LIKE 'Vehicle: %' AND substr(t.note, instr(t.note, char(10)) + 1) = i.raw)
                  LIMIT 1),
                (SELECT s.subcategory_id FROM subcategory_states s WHERE s.note = 'From SMS: ' || i.raw LIMIT 1)
              ) AS subcategoryId
         FROM sms_inbox i
        WHERE i.status = 'confirmed'`,
    ) as { raw: string; subcategoryId: string | null }[];
  },

  /**
   * Queue a message, or do nothing if it is already known.
   *
   * Returns whether a new row was created, which is what the drain reports back
   * to the user as "3 to review" versus "already added". `onConflictDoNothing`
   * covers both a retried drain and a Shortcut that appended the same alert
   * twice, without a read-then-write race.
   */
  add(input: Omit<NewSmsInboxRow, 'id'>): boolean {
    const changes = db
      .insert(smsInbox)
      .values({ ...input, id: createId() })
      .onConflictDoNothing({ target: smsInbox.fingerprint })
      .run().changes;

    return changes > 0;
  },

  /**
   * Whether a fingerprint is already queued and still awaiting the user.
   *
   * Distinguishes the two cases `add` returning false collapses together: a row
   * that is still `pending` (genuinely a repeat delivery of something already on
   * screen) from one the user already confirmed or dismissed. Only the first is
   * a real duplicate; treating both alike is what made a re-sent test message
   * vanish with no trace.
   */
  isPending(fingerprint: string): boolean {
    const row = db
      .select({ id: smsInbox.id })
      .from(smsInbox)
      .where(and(eq(smsInbox.fingerprint, fingerprint), eq(smsInbox.status, 'pending')))
      .get();

    return row !== undefined;
  },

  /**
   * Put a resolved row back in the queue, keeping its id and fingerprint.
   *
   * The queue is fingerprint-unique so the same message can never occupy two
   * rows — which means a message the user acted on months ago is permanently
   * unimportable, even when the bank genuinely sends that exact text again.
   * Reopening is the escape hatch: the row returns to `pending` with its
   * resolution cleared, so it appears for review instead of being swallowed.
   *
   * Used only when a message arrives whose fingerprint maps to an ALREADY
   * RESOLVED row. A still-pending row is left alone — it is on screen already.
   */
  /**
   * Rewrite a row's PARSED columns from a fresh parse of its `raw` text.
   *
   * The columns are a snapshot from whichever parser drained the message, and
   * nothing else updates them — so a row queued before a parser improvement
   * keeps its old verdict forever. Only the parse is touched: `status`,
   * `fingerprint` and the timestamps are untouched, so this can never resurrect
   * a resolved row or duplicate one.
   */
  updateParse(
    id: string,
    parse: Partial<Pick<NewSmsInboxRow,
      'direction' | 'kind' | 'amountMinor' | 'currency' | 'merchant' | 'account' | 'occurredOn' | 'occurredAt'
    >>,
  ): void {
    db.update(smsInbox)
      .set({ ...parse, updatedAt: now() })
      .where(eq(smsInbox.id, id))
      .run();
  },

  reopen(fingerprint: string): boolean {
    const changes = db
      .update(smsInbox)
      .set({ status: 'pending', resolvedAt: null, receivedAt: new Date(), updatedAt: now() })
      .where(eq(smsInbox.fingerprint, fingerprint))
      .run().changes;

    return changes > 0;
  },

  /**
   * Messages still awaiting the user, NEWEST TRANSACTION FIRST.
   *
   * Ordered by when the money actually moved (`occurred_on` + `occurred_at`),
   * not by when the app happened to import the row. Those differ constantly: a
   * batch drained in one go shares a single `received_at`, so ordering by it
   * left messages from the same import in arbitrary order — a 15:21 purchase
   * could sit above a 15:20 one. Worse, a backlog imported after a week offline
   * would order by import time and interleave old and new transactions at
   * random.
   *
   * Rows with no parsed date sort last rather than first: an unknown date is
   * not evidence of being recent, and putting them at the top would push the
   * messages the user actually recognises off the screen.
   *
   * COALESCE supplies a low sentinel for the missing case, and the time falls
   * back to midnight so a dateless-but-timed row still sorts sensibly within its
   * day. `received_at` breaks any remaining tie so the order is stable across
   * reloads rather than shifting under the user.
   */
  pending(): SmsInboxRow[] {
    return db
      .select()
      .from(smsInbox)
      .where(eq(smsInbox.status, 'pending'))
      .orderBy(
        sql`COALESCE(${smsInbox.occurredOn}, '0000-00-00') DESC`,
        sql`COALESCE(${smsInbox.occurredAt}, '00:00') DESC`,
        desc(smsInbox.receivedAt),
      )
      .all();
  },

  /**
   * Every DEBIT the user confirmed, by amount, account and moment — what a
   * leftover reversal is checked against (see `reversalHasLoggedCharge`).
   */
  confirmedDebits(): { amountMinor: number; account: string; date: string | null; time: string | null }[] {
    return db
      .select({
        amountMinor: smsInbox.amountMinor,
        account: smsInbox.account,
        date: smsInbox.occurredOn,
        time: smsInbox.occurredAt,
      })
      .from(smsInbox)
      .where(and(eq(smsInbox.status, 'confirmed'), eq(smsInbox.direction, 'debit')))
      .all()
      .map((row) => ({ ...row, amountMinor: row.amountMinor ?? 0, account: row.account ?? '' }));
  },

  /** How many are waiting, for the badge — cheaper than loading the rows. */
  pendingCount(): number {
    const row = db
      .select({ count: sql<number>`count(*)` })
      .from(smsInbox)
      .where(eq(smsInbox.status, 'pending'))
      .get();

    return row?.count ?? 0;
  },

  /**
   * Mark a row acted-on. The row is KEPT, not deleted: its fingerprint is what
   * stops the same message being re-queued if it arrives again.
   */
  resolve(id: string, status: Extract<SmsInboxStatus, 'confirmed' | 'dismissed'>): void {
    db.update(smsInbox)
      .set({ status, resolvedAt: now(), updatedAt: now() })
      .where(eq(smsInbox.id, id))
      .run();
  },
};

/**
 * The durable record of every message the intake has seen.
 *
 * Separate from `smsInboxRepo`, which is the pending REVIEW QUEUE and empties
 * as the user acts. This never empties (beyond pruning), because its whole
 * purpose is answering "what happened to the message from Tuesday?" long after
 * the queue has moved on.
 *
 * Raw SQL rather than Drizzle: the table is diagnostics, deliberately absent
 * from schema.ts and from backups, so it has no generated model.
 */
export const smsLogRepo = {
  /** Record an outcome. Same fingerprint twice updates rather than duplicates. */
  record(entry: {
    raw: string;
    fingerprint: string;
    outcome: string;
    reason?: string | null;
    source?: string;
    amountMinor?: number | null;
    merchant?: string | null;
    kind?: string | null;
    occurredOn?: string | null;
  }): void {
    try {
      /*
       * Keyed by fingerprint, so a message re-delivered by the automation
       * updates its row instead of filling the log with copies. The LATEST
       * outcome wins — a message that failed and later succeeded should read as
       * succeeded.
       */
      expoDb.runSync(
        `INSERT INTO sms_log (id, raw, fingerprint, outcome, reason, source, amount_minor, merchant, kind, occurred_on, seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(fingerprint) DO UPDATE SET
           outcome = excluded.outcome,
           reason = excluded.reason,
           amount_minor = excluded.amount_minor,
           merchant = excluded.merchant,
           kind = excluded.kind,
           seen_at = excluded.seen_at`,
        [
          createId(),
          entry.raw,
          entry.fingerprint,
          entry.outcome,
          entry.reason ?? null,
          entry.source ?? 'file',
          entry.amountMinor ?? null,
          entry.merchant ?? null,
          entry.kind ?? null,
          entry.occurredOn ?? null,
          Date.now(),
        ],
      );
    } catch (error) {
      /*
       * Diagnostics must never break intake: a log write that fails is a lost
       * log line, while a throw here would lose the payment itself.
       *
       * But it is not swallowed SILENTLY. A bare `catch {}` on the inbox drain
       * is what hid a total SMS outage earlier — the symptom was "nothing
       * appears", with nothing anywhere saying why. Surfacing it on the console
       * costs nothing and makes the next failure findable.
       */
      console.warn('[sms] log write failed', error);
    }
  },

  /** Newest first. `outcome` filters to one bucket for the segmented view. */
  recent(limit = 200, outcome?: string): SmsLogRow[] {
    try {
      return expoDb.getAllSync(
        outcome
          ? `SELECT * FROM sms_log WHERE outcome = ? ORDER BY seen_at DESC LIMIT ?`
          : `SELECT * FROM sms_log ORDER BY seen_at DESC LIMIT ?`,
        outcome ? [outcome, limit] : [limit],
      ) as SmsLogRow[];
    } catch {
      return [];
    }
  },

  /** How many of each outcome, for the summary chips. */
  counts(): Record<string, number> {
    try {
      const rows = expoDb.getAllSync(
        `SELECT outcome, count(*) AS n FROM sms_log GROUP BY outcome`,
      ) as { outcome: string; n: number }[];

      return Object.fromEntries(rows.map((row) => [row.outcome, row.n]));
    } catch {
      return {};
    }
  },

  /**
   * Every distinct account fragment the app has ever seen in a bank message.
   *
   * Used to tell the user, at the moment they type an account number, that it
   * matches nothing their bank has actually sent. Banks mask account numbers to
   * their own taste — one DFCC account prints as "...5584" while another prints
   * "...6796" — so the number on a statement is often NOT the tail that arrives
   * in an SMS, and a mismatch fails silently: the account simply never matches
   * a message and nothing on screen says why.
   *
   * Returns an empty list on any failure, so a form can only ever fail to warn
   * rather than block on a query.
   */
  seenAccounts(): string[] {
    try {
      const rows = expoDb.getAllSync(
        `SELECT DISTINCT account FROM sms_inbox WHERE account IS NOT NULL AND account <> ''`,
      ) as { account: string }[];

      return rows.map((row) => row.account);
    } catch {
      return [];
    }
  },

  clear(): void {
    try {
      expoDb.execSync('DELETE FROM sms_log;');
    } catch {
      // Nothing to clear.
    }
  },
};

export interface SmsLogRow {
  id: string;
  raw: string;
  fingerprint: string;
  outcome: string;
  reason: string | null;
  source: string;
  amount_minor: number | null;
  merchant: string | null;
  kind: string | null;
  occurred_on: string | null;
  seen_at: number;
}
