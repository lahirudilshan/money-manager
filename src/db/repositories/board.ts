/**
 * Repositories for the funding board: accounts, houses, groups, lines, their
 * per-period state, funding moves and income.
 */

import { and, asc, desc, eq, exists, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db, expoDb } from '~/db/client';
import {
  cards,
  categories,
  accountTransfers,
  categoryStates,
  fundings,
  houses,
  incomes,
  subcategories,
  subcategoryStates,
  transactions,
  transactionSplits,
  type Card,
  type Category,
  type AccountTransfer,
  type AccountMove,
  type BalanceCheckpoint,
  type NewBalanceCheckpoint,
  balanceCheckpoints,
  type NewAccountMove,
  accountMoves,
  type CategoryFundingStatus,
  type CategoryState,
  type Funding,
  type House,
  type Income,
  type NewCard,
  type NewCategory,
  type NewFunding,
  type NewHouse,
  type NewIncome,
  type NewSubcategory,
  type NewTransaction,
  type Subcategory,
  type SubcategoryState,
  type SubcategoryStatus,
  type Transaction,
  type TransactionSplit,
} from '~/db/schema';
import { createId, liveOnly, now, readSubState } from './internal';
import { sealCardFields } from '~/shared/lib/crypto/secretField';

export const cardRepo = {
  all(): Card[] {
    return db
      .select()
      .from(cards)
      .where(isNull(cards.archivedAt))
      .orderBy(asc(cards.sortOrder))
      .all();
  },
  byId(id: string): Card | undefined {
    return db.select().from(cards).where(eq(cards.id, id)).get();
  },
  create(input: Omit<NewCard, 'id'> & { id?: string }): Card {
    return db
      .insert(cards)
      .values(sealCardFields({ ...input, id: input.id ?? createId() }))
      .returning()
      .get();
  },
  update(id: string, patch: Partial<NewCard>): Card | undefined {
    return db
      .update(cards)
      .set(sealCardFields({ ...patch, updatedAt: now() }))
      .where(eq(cards.id, id))
      .returning()
      .get();
  },
  remove(id: string): void {
    db.delete(cards).where(eq(cards.id, id)).run();
  },
  /** Persist a new order — the Accounts screen's drag-to-reorder. */
  reorder(orderedIds: readonly string[]): void {
    orderedIds.forEach((id, index) => {
      db.update(cards)
        .set({ sortOrder: index, updatedAt: now() })
        .where(eq(cards.id, id))
        .run();
    });
  },
};

/**
 * Properties whose bills the user pays — see `houses` in schema.ts.
 *
 * The only non-obvious rule lives in `setPrimary`: exactly one house may be the
 * user's own home, and it is enforced here rather than in the DDL because
 * SQLite cannot express "at most one row with is_primary = 1" as a constraint
 * that survives this codebase's `CREATE TABLE IF NOT EXISTS` approach.
 */
export const houseRepo = {
  all(): House[] {
    return db
      .select()
      .from(houses)
      .where(isNull(houses.archivedAt))
      .orderBy(asc(houses.sortOrder))
      .all();
  },
  byId(id: string): House | undefined {
    return db.select().from(houses).where(eq(houses.id, id)).get();
  },
  /** The user's own home, or undefined when none is marked. */
  primary(): House | undefined {
    return db
      .select()
      .from(houses)
      .where(and(eq(houses.isPrimary, true), isNull(houses.archivedAt)))
      .get();
  },
  create(input: Omit<NewHouse, 'id'> & { id?: string }): House {
    const created = db
      .insert(houses)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();

    // Creating a house AS primary must demote the incumbent, or two homes end
    // up flagged and every "which house by default" read becomes a coin toss.
    if (created.isPrimary) houseRepo.setPrimary(created.id);
    return created;
  },
  update(id: string, patch: Partial<NewHouse>): House | undefined {
    const updated = db
      .update(houses)
      .set({ ...patch, updatedAt: now() })
      .where(eq(houses.id, id))
      .returning()
      .get();

    if (patch.isPrimary) houseRepo.setPrimary(id);
    return updated;
  },
  /** Make `id` the one and only primary house. */
  setPrimary(id: string): void {
    db.update(houses)
      .set({ isPrimary: false, updatedAt: now() })
      .where(eq(houses.isPrimary, true))
      .run();
    db.update(houses).set({ isPrimary: true, updatedAt: now() }).where(eq(houses.id, id)).run();
  },
  /**
   * Remove a house. Payments that referenced it keep their history, unhoused —
   * the money is never deleted along with the label, which would silently
   * change a month's totals.
   *
   * The references are cleared HERE, not by the database. schema.ts declares
   * `house_id … onDelete: 'set null'`, but the real columns were added with
   * `ALTER TABLE … ADD COLUMN … REFERENCES houses(id)` and no ON DELETE rule,
   * which SQLite treats as NO ACTION — so deleting any house a payment used
   * failed with "FOREIGN KEY constraint failed". SQLite cannot change a
   * column's FK action without rebuilding the table.
   */
  remove(id: string): void {
    db.transaction((tx) => {
      const at = now();
      tx.update(subcategories).set({ houseId: null, updatedAt: at }).where(eq(subcategories.houseId, id)).run();
      tx.update(transactions).set({ houseId: null, updatedAt: at }).where(eq(transactions.houseId, id)).run();
      tx.update(subcategoryStates)
        .set({ houseId: null, updatedAt: at })
        .where(eq(subcategoryStates.houseId, id))
        .run();
      tx.delete(houses).where(eq(houses.id, id)).run();
    });
  },
  reorder(orderedIds: readonly string[]): void {
    orderedIds.forEach((id, index) => {
      db.update(houses)
        .set({ sortOrder: index, updatedAt: now() })
        .where(eq(houses.id, id))
        .run();
    });
  },
};

/** The primary object — funded as a unit, owns its own card/due day. */
export const categoryRepo = {
  all(): Category[] {
    return db
      .select()
      .from(categories)
      .where(isNull(categories.archivedAt))
      .orderBy(asc(categories.sortOrder))
      .all();
  },
  byId(id: string): Category | undefined {
    return db.select().from(categories).where(eq(categories.id, id)).get();
  },
  create(input: Omit<NewCategory, 'id'> & { id?: string }): Category {
    return db
      .insert(categories)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },
  update(id: string, patch: Partial<NewCategory>): Category | undefined {
    return db
      .update(categories)
      .set({ ...patch, updatedAt: now() })
      .where(eq(categories.id, id))
      .returning()
      .get();
  },
  remove(id: string): void {
    db.delete(categories).where(eq(categories.id, id)).run();
  },
  /** Hide a category whose lines carry history — see `subcategoryRepo.archive`. */
  archive(id: string): void {
    db.update(categories).set({ archivedAt: now(), updatedAt: now() }).where(eq(categories.id, id)).run();
  },
  /** Every category, archived ones too — the account ledger still needs their accounts. */
  allIncludingArchived(): Category[] {
    return db.select().from(categories).all();
  },
  /** Persist a new top-level order — powers the board's drag-to-reorder. */
  reorder(orderedIds: readonly string[]): void {
    orderedIds.forEach((id, index) => {
      db.update(categories)
        .set({ sortOrder: index, updatedAt: now() })
        .where(eq(categories.id, id))
        .run();
    });
  },
};

/** The real budget line — plannedMinor, frequency, due day, card override, loan link. */
export const subcategoryRepo = {
  all(): Subcategory[] {
    return db
      .select()
      .from(subcategories)
      .where(isNull(subcategories.archivedAt))
      .orderBy(asc(subcategories.sortOrder))
      .all();
  },
  byCategory(categoryId: string): Subcategory[] {
    return db
      .select()
      .from(subcategories)
      .where(and(eq(subcategories.categoryId, categoryId), isNull(subcategories.archivedAt)))
      .orderBy(asc(subcategories.sortOrder))
      .all();
  },
  byId(id: string): Subcategory | undefined {
    return db.select().from(subcategories).where(eq(subcategories.id, id)).get();
  },
  create(input: Omit<NewSubcategory, 'id'> & { id?: string }): Subcategory {
    return db
      .insert(subcategories)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },
  update(id: string, patch: Partial<NewSubcategory>): Subcategory | undefined {
    return db
      .update(subcategories)
      .set({ ...patch, updatedAt: now() })
      .where(eq(subcategories.id, id))
      .returning()
      .get();
  },
  remove(id: string): void {
    db.delete(subcategories).where(eq(subcategories.id, id)).run();
  },
  /**
   * Hide a line instead of deleting it, keeping the payments recorded on it.
   *
   * A hard delete cascades to its transactions and monthly states, so removing
   * a line from the plan rewrote every past month that had paid it — and the
   * money those payments took out of an account went with them.
   */
  archive(id: string): void {
    db.update(subcategories).set({ archivedAt: now(), updatedAt: now() }).where(eq(subcategories.id, id)).run();
  },
  /** Every line, archived ones too — the account ledger still counts their payments. */
  allIncludingArchived(): Subcategory[] {
    return db.select().from(subcategories).all();
  },
  /** Whether any money was ever recorded against these lines. */
  hasHistory(ids: readonly string[]): boolean {
    if (ids.length === 0) return false;
    const txn = db.select({ id: transactions.id }).from(transactions).where(inArray(transactions.subcategoryId, [...ids])).limit(1).all();
    if (txn.length > 0) return true;
    const st = db
      .select({ id: subcategoryStates.id })
      .from(subcategoryStates)
      .where(and(inArray(subcategoryStates.subcategoryId, [...ids]), ne(subcategoryStates.status, 'pending')))
      .limit(1)
      .all();
    return st.length > 0;
  },
  /**
   * Persist a new order for the bills WITHIN one category.
   *
   * `sortOrder` is only ever compared between siblings (every query that reads
   * it is already scoped to a category), so the indexes restart at 0 for each
   * category rather than being unique board-wide. Callers pass one category's
   * ids; passing a mixed list would renumber lines against bills they are never
   * sorted against.
   */
  reorder(orderedIds: readonly string[]): void {
    orderedIds.forEach((id, index) => {
      db.update(subcategories)
        .set({ sortOrder: index, updatedAt: now() })
        .where(eq(subcategories.id, id))
        .run();
    });
  },
};

/**
 * Individual entries under an `ongoing` subcategory. Its per-period "actual"
 * is the SUM of these rows, so there is no single planned amount to store.
 */
export const transactionRepo = {
  /** Every entry on record — the running account balance reads them all. */
  all(): Transaction[] {
    return db.select().from(transactions).where(liveOnly(transactions)).all();
  },

  byId(id: string): Transaction | null {
    return db.select().from(transactions).where(eq(transactions.id, id)).get() ?? null;
  },

  /** All entries for one subcategory across every period, newest first. */
  bySubcategory(subcategoryId: string): Transaction[] {
    return db
      .select()
      .from(transactions)
      .where(eq(transactions.subcategoryId, subcategoryId))
      .orderBy(desc(transactions.date))
      .all();
  },

  /** Entries for one subcategory within a single period, newest first. */
  bySubcategoryPeriod(subcategoryId: string, period: string): Transaction[] {
    return db
      .select()
      .from(transactions)
      .where(and(eq(transactions.subcategoryId, subcategoryId), eq(transactions.period, period)))
      .orderBy(desc(transactions.date))
      .all();
  },

  /**
   * What one line cost in each of the last `months` months.
   *
   * Unions BOTH places a month's spend can live, which is the whole difficulty:
   * an accumulating line keeps `transactions` rows, while a dated bill stores a
   * single `actual` on `subcategory_states`. Reading either one alone silently
   * drops half a line's history — the same split that once let a second payment
   * overwrite the first.
   *
   * Split payments contribute their PARTS, matching `totalsByPeriod`, so a
   * payment divided across lines is not counted whole against each of them.
   *
   * Returns only months that actually have spend, newest last, so the caller
   * can decide whether there is enough history to be worth charting.
   */
  monthlyHistory(subcategoryId: string, months: number): { period: string; totalMinor: number }[] {
    const rows = db.all<{ period: string; total: number }>(sql`
      SELECT period, SUM(amount_minor) AS total FROM (
        SELECT t.period AS period, t.amount_minor AS amount_minor
          FROM ${transactions} t
         WHERE t.subcategory_id = ${subcategoryId}
           AND NOT EXISTS (
             SELECT 1 FROM ${transactionSplits} s WHERE s.transaction_id = t.id
           )
        UNION ALL
        SELECT t.period AS period, s.amount_minor AS amount_minor
          FROM ${transactionSplits} s
          JOIN ${transactions} t ON t.id = s.transaction_id
         WHERE s.subcategory_id = ${subcategoryId}
        UNION ALL
        SELECT ss.period AS period, ss.actual_minor AS amount_minor
          FROM ${subcategoryStates} ss
         WHERE ss.subcategory_id = ${subcategoryId}
           AND ss.actual_minor IS NOT NULL
           AND ss.actual_minor > 0
           -- Skip a month that ALSO has entries: a stale figure left beside
           -- newly written entries would otherwise be counted twice, showing a
           -- bar of double the real spend. Entries win, as billActual decides
           -- it on screen.
           AND NOT EXISTS (
             SELECT 1 FROM ${transactions} t2
              WHERE t2.subcategory_id = ${subcategoryId} AND t2.period = ss.period
           )
      )
      GROUP BY period
      ORDER BY period DESC
      LIMIT ${months}
    `);

    // Oldest first for display; the query took the NEWEST n, so this reverses.
    return rows
      .map((row) => ({ period: row.period, totalMinor: Number(row.total) }))
      .reverse();
  },

  /**
   * This month's spend per HOUSE, for the property lines that accumulate it.
   *
   * Counts payments tagged to a house from anywhere on the board — an
   * electricity bill under Living tagged "Weligama" belongs to Weligama's true
   * cost just as much as a transfer sent to it. Without this the house lines
   * only ever saw the transfers, and a property looked cheaper than it was.
   *
   * Split payments are handled the same way `totalsByPeriod` handles them: an
   * unsplit transaction counts whole, and a split one contributes its PARTS, so
   * nothing is double counted. The house tag lives on the parent payment, which
   * is where the user set it.
   */
  houseTotalsByPeriod(period: string): Map<string, number> {
    const rows = db.all<{ house_id: string; total: number }>(sql`
      SELECT house_id, SUM(amount_minor) AS total FROM (
        SELECT t.house_id AS house_id, t.amount_minor AS amount_minor
          FROM ${transactions} t
         WHERE t.period = ${period}
           AND t.house_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM ${transactionSplits} s WHERE s.transaction_id = t.id
           )
        UNION ALL
        SELECT t.house_id AS house_id, s.amount_minor AS amount_minor
          FROM ${transactionSplits} s
          JOIN ${transactions} t ON t.id = s.transaction_id
         WHERE t.period = ${period} AND t.house_id IS NOT NULL
      )
      GROUP BY house_id
    `);
    /*
     * Dated bills that stored their house on the MONTH rather than on an entry.
     *
     * A house-scoped bill now writes entries (see `billAccumulatesPerHouse`),
     * but a board carries months logged before that — and a single-house board
     * still writes the monthly figure. Those carry a house too, and omitting
     * them would under-report the property by exactly the bills paid that way.
     */
    const stateRows = db.all<{ house_id: string; total: number }>(sql`
      SELECT house_id, SUM(actual_minor) AS total
        FROM ${subcategoryStates} st
       WHERE st.period = ${period}
         AND st.house_id IS NOT NULL
         AND st.actual_minor IS NOT NULL
         -- A month with ENTRIES is their sum (see billActual): counting the
         -- month's typed figure as well would charge the house twice.
         AND NOT EXISTS (
           SELECT 1 FROM ${transactions} t
            WHERE t.subcategory_id = st.subcategory_id AND t.period = st.period
         )
       GROUP BY house_id
    `);

    const totals = new Map(rows.map((row) => [row.house_id, Number(row.total)]));
    for (const row of stateRows) {
      totals.set(row.house_id, (totals.get(row.house_id) ?? 0) + Number(row.total));
    }
    return totals;
  },

  /**
   * Payments that live on ANOTHER line but were split onto this one.
   *
   * A split does not move the parent transaction — it stays on the line it was
   * first recorded against and its parts say where the money actually went. So
   * a line that received part of someone else's payment has no row of its own
   * to show, and the entry list would omit money the board already counts
   * against it. This finds those payments; the caller charges each one only its
   * matching part (see `selectTransactionEntries`).
   */
  splitOntoSubcategoryPeriod(subcategoryId: string, period: string): Transaction[] {
    return db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.period, period),
          ne(transactions.subcategoryId, subcategoryId),
          exists(
            db
              .select({ one: sql`1` })
              .from(transactionSplits)
              .where(
                and(
                  eq(transactionSplits.transactionId, transactions.id),
                  eq(transactionSplits.subcategoryId, subcategoryId),
                ),
              ),
          ),
        ),
      )
      .orderBy(desc(transactions.date))
      .all();
  },

  /**
   * Total spent per ongoing subcategory for a period, computed in SQL. Used
   * as the subcategory's effective "actual" so the two can never disagree.
   *
   * ## Splits
   *
   * A split transaction is ONE payment allocated across several lines (see
   * `transactionSplits`), so its own `subcategoryId` is no longer the whole
   * story — counting it there would charge the full 5,000 to Groceries when
   * 2,000 of it was pet food, and counting it in both places would double the
   * month's spend.
   *
   * So the total is a union of two disjoint sets:
   *
   *   - UNSPLIT transactions, counted whole against their own line. The
   *     `NOT EXISTS` is what makes them disjoint: the moment a transaction
   *     gains parts it drops out of this half.
   *   - the PARTS of split transactions, each counted against the line it was
   *     allocated to.
   *
   * Since the parts of a split are required to sum to the parent's amount, the
   * grand total across all lines is unchanged by splitting — only its
   * distribution moves, which is exactly the intent.
   */
  totalsByPeriod(period: string): Map<string, number> {
    const rows = db.all<{ subcategory_id: string; total: number }>(sql`
      SELECT subcategory_id, SUM(amount_minor) AS total FROM (
        SELECT t.subcategory_id AS subcategory_id, t.amount_minor AS amount_minor
          FROM ${transactions} t
         WHERE t.period = ${period}
           AND NOT EXISTS (
             SELECT 1 FROM ${transactionSplits} s WHERE s.transaction_id = t.id
           )
        UNION ALL
        SELECT s.subcategory_id AS subcategory_id, s.amount_minor AS amount_minor
          FROM ${transactionSplits} s
          JOIN ${transactions} t ON t.id = s.transaction_id
         WHERE t.period = ${period}
      )
      GROUP BY subcategory_id
    `);
    return new Map(rows.map((row) => [row.subcategory_id, Number(row.total)]));
  },

  create(input: Omit<NewTransaction, 'id'> & { id?: string }): Transaction {
    return db
      .insert(transactions)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },

  update(id: string, patch: Partial<NewTransaction>): Transaction | undefined {
    return db
      .update(transactions)
      .set({ ...patch, updatedAt: now() })
      .where(eq(transactions.id, id))
      .returning()
      .get();
  },

  remove(id: string): void {
    db.delete(transactions).where(eq(transactions.id, id)).run();
  },

  /**
   * Pin a line's entries that read their account from the line (`cardId`
   * null) to `cardId` — see `stateRepo.pinAccount`.
   */
  pinAccount(subcategoryId: string, cardId: string): void {
    db.update(transactions)
      .set({ cardId, updatedAt: now() })
      .where(and(eq(transactions.subcategoryId, subcategoryId), isNull(transactions.cardId)))
      .run();
  },

  /** Whether anything was ever paid from this account (entries naming it). */
  namesAccount(cardId: string): boolean {
    return (
      db.select({ id: transactions.id }).from(transactions).where(eq(transactions.cardId, cardId)).limit(1).all()
        .length > 0
    );
  },
};

/**
 * The parts of split transactions.
 *
 * Deliberately thin: a split is only ever written as a WHOLE (replace every
 * part, or none), because the parts carry an invariant between them — they must
 * sum to the parent's amount — and a per-row `update` would let a caller break
 * it one row at a time with no single place to check.
 */
export const transactionSplitRepo = {
  /** The parts of one transaction, in the order the user arranged them. */
  byTransaction(transactionId: string): TransactionSplit[] {
    return db
      .select()
      .from(transactionSplits)
      .where(eq(transactionSplits.transactionId, transactionId))
      .orderBy(asc(transactionSplits.sortOrder))
      .all();
  },

  /**
   * The parts of many transactions at once, grouped by transaction id.
   *
   * The entry list on a budget line renders a "split across N lines" note per
   * row, and doing that with one query per row is the N+1 that makes a busy
   * month's list stutter.
   */
  byTransactions(transactionIds: readonly string[]): Map<string, TransactionSplit[]> {
    const grouped = new Map<string, TransactionSplit[]>();
    if (transactionIds.length === 0) return grouped;

    const rows = db
      .select()
      .from(transactionSplits)
      .where(inArray(transactionSplits.transactionId, [...transactionIds]))
      .orderBy(asc(transactionSplits.sortOrder))
      .all();

    for (const row of rows) {
      const existing = grouped.get(row.transactionId);
      if (existing) existing.push(row);
      else grouped.set(row.transactionId, [row]);
    }
    return grouped;
  },

  /**
   * Replace a transaction's parts wholesale.
   *
   * Delete-then-insert inside ONE transaction, so a split is never observable
   * half-written — an interrupted save that left the old parts deleted and the
   * new ones missing would silently drop the payment out of every line's total
   * while leaving the parent transaction in place.
   *
   * Passing an empty list is how a split is UNDONE: the parts go, and the
   * parent reverts to counting whole against its own `subcategoryId`, which is
   * the same state as a transaction that was never split.
   */
  replace(
    transactionId: string,
    parts: readonly { subcategoryId: string; amountMinor: number; note?: string | null }[],
  ): TransactionSplit[] {
    return db.transaction((tx) => {
      tx.delete(transactionSplits)
        .where(eq(transactionSplits.transactionId, transactionId))
        .run();

      if (parts.length === 0) return [];

      return tx
        .insert(transactionSplits)
        .values(
          parts.map((part, index) => ({
            id: createId(),
            transactionId,
            subcategoryId: part.subcategoryId,
            amountMinor: part.amountMinor,
            note: part.note ?? null,
            sortOrder: index,
          })),
        )
        .returning()
        .all();
    });
  },
};

export const stateRepo = {
  /**
   * All subcategory states for a period, keyed by subcategoryId. Statuses are
   * collapsed to pending/paid so no caller sees a legacy value.
   */
  byPeriod(period: string): Map<string, SubcategoryState> {
    const rows = db
      .select()
      .from(subcategoryStates)
      .where(eq(subcategoryStates.period, period))
      .all();
    return new Map(rows.map((row) => [row.subcategoryId, readSubState(row)]));
  },

  /**
   * Pin every PAID month of a line that still reads its account from the line
   * to `cardId` — called just before the line's account changes, so past
   * payments stay on the account that really paid them.
   */
  pinAccount(subcategoryId: string, cardId: string): void {
    db.update(subcategoryStates)
      .set({ cardId, updatedAt: now() })
      .where(
        and(
          eq(subcategoryStates.subcategoryId, subcategoryId),
          isNull(subcategoryStates.cardId),
          ne(subcategoryStates.status, 'pending'),
        ),
      )
      .run();
  },

  /** Every month's bill state, for the running account balance. */
  all(): SubcategoryState[] {
    return db.select().from(subcategoryStates).where(liveOnly(subcategoryStates)).all().map(readSubState);
  },

  /**
   * How many months this subcategory has been marked paid, across every
   * period. Drives saving-plan progress, which is derived from the checklist
   * rather than a stored running total so the two can never disagree.
   *
   * Legacy `transferred`/`completed` rows count as paid, matching `readSubState`.
   */
  paidPeriodCount(subcategoryId: string): number {
    const rows = db
      .select()
      .from(subcategoryStates)
      .where(eq(subcategoryStates.subcategoryId, subcategoryId))
      .all();
    return rows.filter((row) => readSubState(row).status === 'paid').length;
  },

  /**
   * Set a bill's status for a period, creating the row on first touch. Upsert
   * keyed on (subcategoryId, period), which has a unique index.
   */
  /**
   * `paidAmountMinor` freezes what the tick cost — see the column in schema.ts.
   * Cleared when the bill goes back to pending.
   */
  setStatus(
    subcategoryId: string,
    period: string,
    status: SubcategoryStatus,
    paidAmountMinor: number | null = null,
  ): void {
    // `completedAt` records when the bill was paid, reused for the 2-state model.
    const timestamps = { completedAt: status === 'paid' ? now() : null };
    const paidAmount = status === 'paid' ? paidAmountMinor : null;

    db.insert(subcategoryStates)
      // Stamped from the app's clock: the ledger orders a tick against bank
      // balances by `updatedAt`, so it must be the moment of the tick.
      .values({
        id: createId(),
        subcategoryId,
        period,
        status,
        ...timestamps,
        paidAmountMinor: paidAmount,
        createdAt: now(),
        updatedAt: now(),
      })
      .onConflictDoUpdate({
        target: [subcategoryStates.subcategoryId, subcategoryStates.period],
        set: {
          status,
          ...timestamps,
          paidAmountMinor: paidAmount,
          // Unticked: the pinned account went with the payment it described.
          ...(status === 'pending' ? { cardId: null } : {}),
          updatedAt: now(),
        },
      })
      .run();
  },

  /** Record what a subcategory actually cost, when it differed from the plan. */
  setActual(subcategoryId: string, period: string, actualMinor: number | null): void {
    db.insert(subcategoryStates)
      .values({ id: createId(), subcategoryId, period, status: 'pending', actualMinor })
      .onConflictDoUpdate({
        target: [subcategoryStates.subcategoryId, subcategoryStates.period],
        set: { actualMinor, updatedAt: now() },
      })
      .run();
  },

  /**
   * Log a transaction against a subcategory in one write: status plus
   * whichever of actual amount, note, and photo the user filled in. A key
   * left `undefined` is not touched; pass `null` to explicitly clear it.
   */
  logTransaction(
    subcategoryId: string,
    period: string,
    input: {
      status: SubcategoryStatus;
      actualMinor?: number | null;
      note?: string | null;
      imageUri?: string | null;
      /** Which property this month's payment was for — see `houses`. */
      houseId?: string | null;
      /** What the tick cost when no actual is typed — see `setStatus`. */
      paidAmountMinor?: number | null;
      /** When the payment HAPPENED (the date the user picked), else now. */
      date?: Date | null;
    },
  ): void {
    const statusTimestamps = { completedAt: input.status === 'paid' ? (input.date ?? now()) : null };
    const paidAmountMinor = input.status === 'paid' ? (input.paidAmountMinor ?? null) : null;

    const patch: Partial<typeof subcategoryStates.$inferInsert> = {
      status: input.status,
      ...statusTimestamps,
      paidAmountMinor,
      updatedAt: now(),
    };
    if (input.actualMinor !== undefined) patch.actualMinor = input.actualMinor;
    if (input.note !== undefined) patch.note = input.note;
    if (input.imageUri !== undefined) patch.imageUri = input.imageUri;
    if (input.houseId !== undefined) patch.houseId = input.houseId;
    // Unticked: the pinned account went with the payment it described.
    if (input.status === 'pending') patch.cardId = null;

    db.insert(subcategoryStates)
      .values({
        id: createId(),
        subcategoryId,
        period,
        status: input.status,
        ...statusTimestamps,
        createdAt: now(),
        updatedAt: now(),
        actualMinor: input.actualMinor ?? null,
        paidAmountMinor,
        note: input.note ?? null,
        imageUri: input.imageUri ?? null,
        houseId: input.houseId ?? null,
      })
      .onConflictDoUpdate({
        target: [subcategoryStates.subcategoryId, subcategoryStates.period],
        set: patch,
      })
      .run();
  },

  /** Bulk-set every bill in a category — powers "mark all paid". */
  setStatusForSubcategories(
    subcategoryIds: readonly string[],
    period: string,
    status: SubcategoryStatus,
    paidAmountOf: (subcategoryId: string) => number | null = () => null,
  ): void {
    for (const subcategoryId of subcategoryIds) {
      stateRepo.setStatus(subcategoryId, period, status, paidAmountOf(subcategoryId));
    }
  },
};

export const categoryStateRepo = {
  /** All category bulk-transfer states for a period, keyed by categoryId. */
  byPeriod(period: string): Map<string, CategoryState> {
    const rows = db
      .select()
      .from(categoryStates)
      .where(eq(categoryStates.period, period))
      .all();
    return new Map(rows.map((row) => [row.categoryId, row]));
  },

  /** Set a category's bulk-transfer status for a period (upsert). */
  setStatus(categoryId: string, period: string, status: CategoryFundingStatus): void {
    const transferredAt = status === 'transferred' ? now() : null;
    db.insert(categoryStates)
      .values({ id: createId(), categoryId, period, status, transferredAt })
      .onConflictDoUpdate({
        target: [categoryStates.categoryId, categoryStates.period],
        set: { status, transferredAt, updatedAt: now() },
      })
      .run();
  },
};

/**
 * Whether each ACCOUNT's money has been moved this month.
 *
 * Separate from `categoryStateRepo` because a category can be funded by several
 * accounts at once, so its flag cannot say which of them was paid — see the
 * `accountTransfers` table in schema.ts.
 */
export const accountTransferRepo = {
  /** Every account's transfer state for a period, keyed by cardId. */
  byPeriod(period: string): Map<string, AccountTransfer> {
    try {
      const rows = db
        .select()
        .from(accountTransfers)
        .where(eq(accountTransfers.period, period))
        .all();
      return new Map(rows.map((row) => [row.cardId, row]));
    } catch {
      // The table is added by a migration; a launch that predates it must not
      // take the board down over a display flag.
      return new Map();
    }
  },

  /**
   * Mark an account moved, or back to pending.
   *
   * `matchedAmountMinor` records what a bank message confirmed.
   *
   * Going back to PENDING flips only the status: the amount, time and source
   * the tick recorded stay on the row, so ticking again restores them (see
   * `toggleAccountTransfer`). Clearing them turned a confirmed LKR 74,333 into
   * the plan's 109,000 after an untick and retick. Every reader gates on
   * `status === 'transferred'`, so the kept figures claim nothing while pending.
   */
  setStatus(
    cardId: string,
    period: string,
    status: CategoryFundingStatus,
    matchedAmountMinor: number | null = null,
    amountMinor: number | null = null,
    /** When it moved (default now) and from where — see `fromCardId` in schema.ts. */
    options: { at?: Date; fromCardId?: string | null } = {},
  ): void {
    const transferredAt = status === 'transferred' ? (options.at ?? now()) : null;
    const moved = status === 'transferred';
    const fromCardId = moved ? (options.fromCardId ?? null) : null;
    db.insert(accountTransfers)
      .values({
        id: createId(),
        cardId,
        period,
        status,
        transferredAt,
        matchedAmountMinor: moved ? matchedAmountMinor : null,
        amountMinor: moved ? amountMinor : null,
        fromCardId,
      })
      .onConflictDoUpdate({
        target: [accountTransfers.cardId, accountTransfers.period],
        set: moved
          ? { status, transferredAt, matchedAmountMinor, amountMinor, fromCardId, updatedAt: now() }
          : { status, updatedAt: now() },
      })
      .run();
  },

  /**
   * Mark a hand-ticked month as confirmed by the bank: the move that arrived
   * IS the funding, at the bank's figure. See `accountMoves` in schema.ts.
   */
  confirm(cardId: string, period: string, amountMinor: number): void {
    db.update(accountTransfers)
      .set({ matchedAmountMinor: amountMinor, amountMinor, updatedAt: now() })
      .where(and(eq(accountTransfers.cardId, cardId), eq(accountTransfers.period, period)))
      .run();
  },

  /** Every month's row, for the running account balance. */
  all(): AccountTransfer[] {
    try {
      return db.select().from(accountTransfers).all();
    } catch {
      return [];
    }
  },
};

/** Bank-confirmed moves between the user's own accounts — see schema.ts. */
export const accountMoveRepo = {
  all(): AccountMove[] {
    try {
      return db.select().from(accountMoves).where(liveOnly(accountMoves)).all();
    } catch {
      // Added by a migration; a launch that predates it must not fail.
      return [];
    }
  },

  /**
   * Records a move once: a re-delivered message (same fingerprint) is ignored.
   *
   * A move the BANK reports (it carries a fingerprint) that the user already
   * typed by hand — same destination, same amount, within a day, not yet tied
   * to a message — IS that move: the typed one takes the bank's fingerprint
   * and time instead of a second move being added. Without this, typing a
   * top-up and then letting Smart Detect confirm both banks' alerts moved the
   * money twice.
   */
  create(input: Omit<NewAccountMove, 'id'>): boolean {
    if (input.fingerprint) {
      const when = new Date(input.date).getTime();
      const typed = expoDb.getFirstSync<{ id: string; from_card_id: string | null; sent_minor: number | null }>(
        `SELECT id, from_card_id, sent_minor FROM account_moves
          WHERE deleted_at IS NULL AND fingerprint IS NULL
            AND to_card_id = ? AND IFNULL(to_leg, '') = IFNULL(?, '') AND amount_minor = ?
            AND ABS(date - ?) <= 86400000
            AND (from_card_id IS NULL OR ? IS NULL OR from_card_id = ?)
          ORDER BY ABS(date - ?) LIMIT 1`,
        input.toCardId,
        input.toLeg ?? null,
        input.amountMinor,
        when,
        input.fromCardId ?? null,
        input.fromCardId ?? null,
        when,
      );
      if (typed) {
        db.update(accountMoves)
          .set({
            fingerprint: input.fingerprint,
            date: input.date,
            period: input.period,
            fromCardId: typed.from_card_id ?? input.fromCardId ?? null,
            sentMinor: typed.sent_minor ?? input.sentMinor ?? null,
            updatedAt: new Date(),
          })
          .where(eq(accountMoves.id, typed.id))
          .run();
        return true;
      }
    }
    const result = db
      .insert(accountMoves)
      .values({ ...input, id: createId() })
      .onConflictDoNothing()
      .run() as unknown as { changes?: number };
    return (result?.changes ?? 1) > 0;
  },

  remove(id: string): void {
    db.delete(accountMoves).where(eq(accountMoves.id, id)).run();
  },
};

/** Bank-reported (or typed) balances — see `balanceCheckpoints` in schema.ts. */
export const balanceCheckpointRepo = {
  all(): BalanceCheckpoint[] {
    try {
      return db.select().from(balanceCheckpoints).where(liveOnly(balanceCheckpoints)).all();
    } catch {
      return [];
    }
  },

  /**
   * Records a checkpoint once: the same message (fingerprint) adds nothing.
   * Returns whether a row was added.
   */
  create(input: Omit<NewBalanceCheckpoint, 'id'>): boolean {
    const result = db
      .insert(balanceCheckpoints)
      .values({ ...input, id: createId() })
      .onConflictDoNothing()
      .run() as unknown as { changes?: number };
    const added = (result?.changes ?? 1) > 0;
    // A row stored before amounts were kept learns its amount from the
    // re-read message — without counting as new.
    if (!added && input.fingerprint && input.amountMinor != null) {
      balanceCheckpointRepo.fillAmount(input.fingerprint, input.amountMinor);
    }
    return added;
  },

  /**
   * Move a bank alert's checkpoint to the account its message names NOW.
   *
   * A checkpoint is stored once per message (fingerprint), on the account the
   * message matched then. When an account's number is corrected (Salary was
   * …5584 and is now …7068; …5584 became the Loan account), the old alerts
   * stayed on the wrong account for ever: Salary's bank check mixed two
   * accounts' alerts, could not order them, and showed the bank's balance as
   * 28,683.97 instead of 85,466.97. Returns whether a row moved.
   */
  rehome(fingerprint: string, cardId: string, leg: 'foreign' | null): boolean {
    const result = db
      .update(balanceCheckpoints)
      .set({ cardId, leg, updatedAt: new Date() })
      .where(
        and(
          eq(balanceCheckpoints.fingerprint, fingerprint),
          eq(balanceCheckpoints.source, 'sms'),
          sql`(${balanceCheckpoints.cardId} != ${cardId} OR coalesce(${balanceCheckpoints.leg}, '') != ${leg ?? ''})`,
        ),
      )
      .run() as unknown as { changes?: number };
    return (result?.changes ?? 0) > 0;
  },

  /** Give an existing checkpoint its alert's amount, if it has none. Never creates one. */
  fillAmount(fingerprint: string, amountMinor: number): void {
    db.update(balanceCheckpoints)
      .set({ amountMinor })
      .where(and(eq(balanceCheckpoints.fingerprint, fingerprint), isNull(balanceCheckpoints.amountMinor)))
      .run();
  },
};

export const fundingRepo = {
  byPeriod(period: string): Funding[] {
    return db.select().from(fundings).where(eq(fundings.period, period)).all();
  },

  /** Total transferred per category for a period, computed in SQL. */
  totalsByPeriod(period: string): Map<string, number> {
    const rows = db
      .select({
        categoryId: fundings.categoryId,
        total: sql<number>`COALESCE(SUM(${fundings.amountMinor}), 0)`,
      })
      .from(fundings)
      .where(eq(fundings.period, period))
      .groupBy(fundings.categoryId)
      .all();
    return new Map(rows.map((row) => [row.categoryId, Number(row.total)]));
  },

  create(input: Omit<NewFunding, 'id'> & { id?: string }): Funding {
    return db
      .insert(fundings)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },

  remove(id: string): void {
    db.delete(fundings).where(eq(fundings.id, id)).run();
  },

  /** Undo funding for a category in a period — used by "reset this month". */
  clearForCategory(categoryId: string, period: string): void {
    db.delete(fundings)
      .where(and(eq(fundings.categoryId, categoryId), eq(fundings.period, period)))
      .run();
  },
};

export const incomeRepo = {
  all(): Income[] {
    return db
      .select()
      .from(incomes)
      .where(eq(incomes.isActive, true))
      .orderBy(asc(incomes.sortOrder))
      .all();
  },
  create(input: Omit<NewIncome, 'id'> & { id?: string }): Income {
    return db
      .insert(incomes)
      .values({ ...input, id: input.id ?? createId() })
      .returning()
      .get();
  },
  update(id: string, patch: Partial<NewIncome>): Income | undefined {
    return db
      .update(incomes)
      .set({ ...patch, updatedAt: now() })
      .where(eq(incomes.id, id))
      .returning()
      .get();
  },
  remove(id: string): void {
    db.delete(incomes).where(eq(incomes.id, id)).run();
  },
};
