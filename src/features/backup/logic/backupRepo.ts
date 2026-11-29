/**
 * Reading the whole board out, and writing a whole board back in.
 *
 * The pure format lives in core/backup.ts; this is the only part that touches
 * SQLite. Kept separate from repositories.ts because it works at a different
 * level entirely — raw tables rather than domain objects — and because a
 * restore is the single most destructive operation in the app and deserves to
 * be read in isolation.
 */

import { DELETION_LOGGED_TABLES, expoDb, forgetDeletions } from '~/db/client';
import { NATURAL_KEYS } from '~/features/sync/logic/collisions';
import { rowTime, TOMBSTONE_TTL_MS } from '~/features/sync/logic/merge';
import { missingRows, onlyColumns } from './recoverRows';
import { isSealedColumn, openRow, sealValue } from '~/shared/lib/crypto/secretField';
import {
  ALL_PARTS,
  buildSnapshot,
  migrateValue,
  SNAPSHOT_TABLES,
  tablesForParts,
  tablesForScope,
  validateSnapshot,
  type BackupPartKey,
  type RestoreScope,
  type Snapshot,
  type SnapshotTable,
  type TableRows,
} from '~/features/backup/logic/backup';

/** Whether a table exists, so a snapshot from a build with more tables than
 *  this one does not abort the restore. */
function tableExists(table: string): boolean {
  const row = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
    [table],
  );
  return row !== null && row !== undefined;
}

/**
 * Read every backed-up table.
 *
 * Tables the current build does not have are skipped rather than throwing: a
 * device mid-migration, or one running an older build, should still be able to
 * export what it does have.
 */
/**
 * Column names, quoted for SQL.
 *
 * `maintenance_overrides` has a column called `group` — an SQL keyword — and
 * an unquoted list made EVERY full restore fail with 'near "group": syntax
 * error' once a vehicle had a maintenance override. The transaction rolled
 * back, so nothing was lost, but no backup from such a phone could be
 * restored, and sync could not apply the merge.
 */
function quoteColumns(columns: readonly string[]): string {
  return columns.map((column) => `"${column.replace(/"/g, '""')}"`).join(', ');
}

export function exportSnapshot(
  appVersion: string,
  options: {
    /** Which parts to include. Defaults to everything. */
    parts?: BackupPartKey[];
    /** The user's own name for this backup. */
    label?: string;
  } = {},
): Snapshot {
  const parts = options.parts ?? ALL_PARTS;

  /*
   * Only the SELECTED tables are read.
   *
   * Excluded ones are written as empty arrays by `buildSnapshot`, which is what
   * keeps the file's shape stable — a reader never has to tell "no rows" from
   * "this version had no such table" — while the row counts honestly report
   * zero for anything left out.
   */
  const wanted = new Set(tablesForParts(parts));
  const tables: Partial<Record<SnapshotTable, TableRows>> = {};

  for (const table of SNAPSHOT_TABLES) {
    if (!wanted.has(table) || !tableExists(table)) continue;

    /*
     * The review queue carries only rows still PENDING.
     *
     * A confirmed or dismissed message is a decision the user already made —
     * carrying it would re-present drafts they resolved on the old phone, which
     * is the original reason this table was excluded from backups entirely.
     * Filtering keeps what is genuinely unfinished and drops what is not.
     *
     * Their fingerprints are lost with them, so a resolved message could be
     * re-imported later. That is the right trade: a duplicate the user can
     * dismiss beats a queue of decisions they must make twice.
     */
    const where = table === 'sms_inbox' ? " WHERE status = 'pending'" : '';
    // Card secrets leave sealed-with-this-phone's-key; the backup carries them
    // in plaintext INSIDE its own password-encrypted envelope.
    tables[table] = (expoDb.getAllSync(`SELECT * FROM ${table}${where}`) as TableRows).map((row) =>
      openRow(table, row as Record<string, unknown>),
    ) as TableRows;
  }

  return buildSnapshot(tables, { appVersion, parts, label: options.label });
}

/** What a restore did, for the confirmation the user sees. */
export interface RestoreResult {
  ok: boolean;
  /** Rows written, per table. */
  written: Record<string, number>;
  /** Tables in the file this build has no table for — reported, not fatal. */
  skipped: string[];
  error?: string;
}

/**
 * Replace the entire local board with a snapshot's contents.
 *
 * DESTRUCTIVE, and structured around that fact:
 *
 *   - the snapshot is validated BEFORE anything is deleted, so a corrupt file
 *     cannot destroy a good board;
 *   - the whole thing runs in ONE transaction, so a failure halfway rolls back
 *     to exactly the board the user started with rather than leaving a
 *     half-restored mess;
 *   - foreign keys are disabled for the duration, because the tables are
 *     cleared and refilled in dependency order and an intermediate state
 *     legitimately violates constraints that hold again at commit.
 *
 * `sms_inbox` is deliberately untouched: it is not in a snapshot (see
 * core/backup.ts), and clearing the user's pending review queue because they
 * restored a backup would be a surprise with no upside.
 */
export function restoreSnapshot(
  snapshot: Snapshot,
  /**
   * How much to bring back.
   *
   * A `RestoreScope` is the coarse form kept for existing callers; an explicit
   * list of parts is what the UI now passes, so the user can bring back their
   * categories without last year's transactions.
   */
  scope: RestoreScope | readonly BackupPartKey[] = 'everything',
): RestoreResult {
  const validation = validateSnapshot(snapshot);
  if (!validation.ok) {
    return { ok: false, written: {}, skipped: [], error: validation.problems.join(' ') };
  }

  const written: Record<string, number> = {};
  const skipped: string[] = [];

  const startedAt = Date.now();
  try {
    expoDb.execSync('PRAGMA foreign_keys = OFF;');
    expoDb.execSync('BEGIN TRANSACTION;');

    /*
     * Clear in REVERSE dependency order, then insert forwards.
     *
     * Deleting a parent before its children would strand rows even with foreign
     * keys off, because the children's own delete would then have nothing to
     * match — and any `ON DELETE CASCADE` still fires while the pragma is off
     * for statements that reference it.
     *
     * Only the tables this scope will REWRITE are touched. On a `setup` restore
     * the history tables are left completely alone rather than emptied:
     * clearing them would delete the user's transactions while claiming to
     * restore only structure, which is the opposite of what the option
     * promises. Their rows are then orphaned by the new structure — which is
     * why the UI recommends setup-only for a fresh board.
     */
    const tables = Array.isArray(scope)
      ? tablesForParts(scope as BackupPartKey[])
      : tablesForScope(scope as RestoreScope);

    for (const table of [...tables].reverse()) {
      if (!tableExists(table)) continue;

      /*
       * The review queue MERGES; it does not replace.
       *
       * Every other table is structure or history the snapshot is authoritative
       * about, so clearing and rewriting is right. This one is a live worklist,
       * and clearing it would do two bad things at once: throw away messages
       * that arrived on THIS phone since the backup, and delete the
       * fingerprints of already-resolved rows — which are what stop a resolved
       * message being re-imported and asked about again.
       *
       * The `INSERT OR REPLACE` below then adds the file's pending rows without
       * disturbing anything already here.
       */
      if (table === 'sms_inbox') continue;

      expoDb.execSync(`DELETE FROM ${table};`);
    }

    for (const table of tables) {
      const rows = snapshot.tables[table];
      if (!rows || rows.length === 0) continue;

      if (!tableExists(table)) {
        skipped.push(table);
        continue;
      }

      /*
       * Only write columns this build actually has.
       *
       * A snapshot from a NEWER app carries columns this schema lacks, and
       * naming them in an INSERT is a hard error that would abort the whole
       * restore. Intersecting with the live table means a forward-compatible
       * restore drops what it cannot represent and keeps everything it can —
       * degraded, but not refused.
       */
      const liveColumns = new Set(
        (expoDb.getAllSync(`PRAGMA table_info(${table})`) as { name: string }[]).map((c) => c.name),
      );

      let count = 0;
      for (const row of rows) {
        const columns = Object.keys(row).filter((column) => liveColumns.has(column));
        if (columns.length === 0) continue;

        const placeholders = columns.map(() => '?').join(', ');
        const values = columns.map((column) => normalise(writeValue(table, column, row[column])));

        expoDb.runSync(
          `INSERT OR REPLACE INTO ${table} (${quoteColumns(columns)}) VALUES (${placeholders})`,
          values,
        );
        count += 1;
      }

      written[table] = count;
    }

    // Clearing the tables above logged every row as deleted; a restore is
    // about this phone only, so none of that may travel as tombstones.
    forgetDeletions(startedAt);
    expoDb.execSync('COMMIT;');
    return { ok: true, written, skipped };
  } catch (error) {
    try {
      expoDb.execSync('ROLLBACK;');
    } catch {
      // Nothing to roll back — the failure was opening the transaction itself.
    }
    return { ok: false, written: {}, skipped, error: String(error) };
  } finally {
    expoDb.execSync('PRAGMA foreign_keys = ON;');
  }
}

/**
 * Coerce a JSON value into something SQLite can bind.
 *
 * JSON has no integer/boolean distinction that SQLite recognises, so a `true`
 * round-tripped through a backup would arrive as a value the driver rejects.
 * Booleans become 0/1 (matching how Drizzle stores them), and anything
 * structural is re-serialised rather than dropped.
 */
function normalise(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * Write merged rows into the database WITHOUT clearing anything first.
 *
 * ## Why this is not `restoreSnapshot`
 *
 * A restore empties each table and refills it, which is right when the user
 * deliberately rolls back to a known file. It is catastrophic for sync: the
 * rows being written are the MERGE of both devices, and clearing first means a
 * failure halfway leaves the user with neither side's data. More subtly, a
 * table absent from the merged set would be emptied on a device that has rows
 * in it — the other phone simply not having that feature yet would delete it
 * here.
 *
 * So this only ever writes. Deletions travel as tombstones (see `deletedAt` in
 * schema.ts), which arrive as ordinary rows with a date in them.
 *
 * Rows are updated IN PLACE, never `INSERT OR REPLACE`: a REPLACE is a delete
 * and an insert, so rewriting one category cascaded through its lines and
 * payments and logged every one of them as deleted.
 *
 * Foreign keys stay ON, checked at commit: an edit and a delete of related
 * rows can arrive together, in an order no table list gets right. What still
 * points at nothing afterwards (a payment added on a line the other phone
 * deleted) follows that reference's own ON DELETE rule, rather than failing
 * the sync on every later attempt.
 */
export function applyMerged(
  tables: Readonly<Record<string, Record<string, unknown>[]>>,
): RestoreResult {
  const written: Record<string, number> = {};
  const skipped: string[] = [];

  try {
    expoDb.execSync('BEGIN TRANSACTION;');
    expoDb.execSync('PRAGMA defer_foreign_keys = ON;');
    // Orphans already here (a setup-only restore leaves some) are not this merge's to delete.
    const orphansBefore = new Set(violations().map(violationKey));

    /*
     * Dependency order, reusing the snapshot's own list.
     *
     * Tables the list does not name are written afterwards, so a newer
     * device's table is still stored rather than dropped.
     */
    const ordered: string[] = [];
    for (const table of [
      ...SNAPSHOT_TABLES.filter((name) => name in tables),
      ...Object.keys(tables).filter((name) => !(SNAPSHOT_TABLES as readonly string[]).includes(name)),
    ]) {
      if (!tables[table]?.length) continue;
      if (tableExists(table)) ordered.push(table);
      else skipped.push(table);
    }

    /*
     * A tombstone that won the merge is a DELETE, not a row to store.
     * Stored, it showed again: most repositories read without a
     * `deleted_at` filter.
     */
    const deletions = ordered.flatMap((table) =>
      tables[table]
        .filter((row) => row.deleted_at != null && typeof row.id === 'string')
        .map((row) => ({ table, id: row.id as string, at: rowTime(row) })),
    );
    const remove = ({ table, id }: { table: string; id: string }) =>
      expoDb.runSync(`DELETE FROM ${table} WHERE id = ?`, [id]);

    // The losing copy of a one-per-month row goes first, or the winner cannot be written.
    for (const deletion of deletions) if (deletion.table in NATURAL_KEYS) remove(deletion);

    for (const table of ordered) {
      written[table] = upsertRows(table, tables[table].filter((row) => row.deleted_at == null));
    }

    // Children first, and only now: a row moved to another parent has moved by this point.
    for (const deletion of [...deletions].reverse()) if (!(deletion.table in NATURAL_KEYS)) remove(deletion);

    repairOrphans(orphansBefore);
    settleDeletionLog(ordered, deletions);

    expoDb.execSync('COMMIT;');
    return { ok: true, written, skipped };
  } catch (error) {
    try {
      expoDb.execSync('ROLLBACK;');
    } catch {
      // The failure was opening the transaction; there is nothing to roll back.
    }
    return { ok: false, written: {}, skipped, error: String(error) };
  }
}

/** A file value as it is written here: migrated, and card secrets re-sealed with this phone's key. */
function writeValue(table: string, column: string, raw: unknown): unknown {
  const value = migrateValue(table, column, raw);
  return isSealedColumn(table, column) && typeof value === 'string' ? sealValue(column, value) : value;
}

/** Insert, or update the row already there. A column the row lacks keeps its local value. */
function upsertRows(table: string, rows: readonly Record<string, unknown>[]): number {
  const info = expoDb.getAllSync(`PRAGMA table_info(${table})`) as {
    name: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
  }[];
  const byName = new Map(info.map((column) => [column.name, column]));
  const key = info.filter((column) => column.pk > 0).map((column) => column.name);
  if (key.length === 0) return 0;

  let count = 0;
  for (const row of rows) {
    if (key.some((column) => row[column] == null)) continue;
    const columns: string[] = [];
    const values: (string | number | null)[] = [];
    for (const [name, raw] of Object.entries(row)) {
      const column = byName.get(name);
      if (!column) continue;
      const value = normalise(writeValue(table, name, raw));
      // An older build's null in a column that now has a default takes the default.
      if (value === null && column.notnull && column.dflt_value !== null) continue;
      columns.push(name);
      values.push(value);
    }
    const changed = columns.filter((column) => !key.includes(column));
    const update = changed.length
      ? `DO UPDATE SET ${changed.map((column) => `${quoteColumns([column])} = excluded.${quoteColumns([column])}`).join(', ')}`
      : 'DO NOTHING';
    expoDb.runSync(
      `INSERT INTO ${table} (${quoteColumns(columns)}) VALUES (${columns.map(() => '?').join(', ')}) ` +
        `ON CONFLICT (${quoteColumns(key)}) ${update}`,
      values,
    );
    count += 1;
  }
  return count;
}

interface Violation {
  table: string;
  rowid: number;
  fkid: number;
}

function violations(): Violation[] {
  return expoDb.getAllSync('PRAGMA foreign_key_check') as Violation[];
}

function violationKey(v: Violation): string {
  return `${v.table}:${v.rowid}:${v.fkid}`;
}

/** Settle what the merge left pointing at nothing, by each reference's ON DELETE rule. */
function repairOrphans(before: ReadonlySet<string>): void {
  // One pass a level: removing a line can orphan its payments, then their parts.
  for (let pass = 0; pass < 10; pass++) {
    const fresh = violations().filter((v) => !before.has(violationKey(v)));
    if (fresh.length === 0) return;
    for (const { table, rowid, fkid } of fresh) {
      const reference = (
        expoDb.getAllSync(`PRAGMA foreign_key_list(${table})`) as { id: number; from: string; on_delete: string }[]
      ).find((fk) => fk.id === fkid);
      if (!reference) continue;
      if (reference.on_delete === 'CASCADE') {
        expoDb.runSync(`DELETE FROM ${table} WHERE rowid = ?`, [rowid]);
      } else {
        expoDb.runSync(`UPDATE ${table} SET ${quoteColumns([reference.from])} = NULL WHERE rowid = ?`, [rowid]);
      }
    }
  }
}

/**
 * A delete from the other phone keeps the time it was made, or it would beat
 * an edit made after it; and a row that is live again is no longer deleted.
 */
function settleDeletionLog(tables: readonly string[], deletions: readonly { table: string; id: string; at: number }[]): void {
  if (!tableExists('sync_deletions')) return;
  for (const { table, id, at } of deletions) {
    if (at > 0) {
      expoDb.runSync('UPDATE sync_deletions SET deleted_at = ? WHERE table_name = ? AND row_id = ?', [at, table, id]);
    }
  }
  for (const table of tables) {
    if (!(DELETION_LOGGED_TABLES as readonly string[]).includes(table)) continue;
    expoDb.runSync(`DELETE FROM sync_deletions WHERE table_name = ? AND row_id IN (SELECT id FROM ${table})`, [table]);
  }
}

/**
 * Every row of every synced table, tombstones INCLUDED.
 *
 * `exportSnapshot` is the backup path and carries what the user would restore;
 * this is the sync path and must carry deletions too, or a row deleted here
 * would simply look absent to the other device and be sent back.
 */
export function exportForSync(): Record<string, Record<string, unknown>[]> {
  const tables: Record<string, Record<string, unknown>[]> = {};

  for (const table of SNAPSHOT_TABLES) {
    if (!tableExists(table)) continue;
    // No `WHERE status = 'pending'` filter here, and no tombstone filter: sync
    // moves the table as it stands.
    tables[table] = (expoDb.getAllSync(`SELECT * FROM ${table}`) as Record<string, unknown>[]).map((row) =>
      openRow(table, row),
    );
  }

  /*
   * Deleted rows travel as TOMBSTONES — `{ id, deleted_at, updated_at }`.
   *
   * Without them a row deleted here was merely absent, lost to the Drive
   * file's live copy, and came back on the next sync. A row that is live again
   * (restored, re-created with the same id) wins over its old delete.
   */
  if (tableExists('sync_deletions')) {
    expoDb.runSync('DELETE FROM sync_deletions WHERE deleted_at < ?', [
      Date.now() - TOMBSTONE_TTL_MS,
    ]);
    const logged = expoDb.getAllSync(
      'SELECT table_name, row_id, deleted_at FROM sync_deletions',
    ) as { table_name: string; row_id: string; deleted_at: number }[];
    for (const entry of logged) {
      if (!(DELETION_LOGGED_TABLES as readonly string[]).includes(entry.table_name)) continue;
      const rows = tables[entry.table_name];
      if (!rows) continue;
      if (rows.some((row) => row.id === entry.row_id)) continue;
      rows.push({ id: entry.row_id, deleted_at: entry.deleted_at, updated_at: entry.deleted_at });
    }
  }

  return tables;
}

/**
 * Add rows to a table that it does not already have — see recoverRows.ts.
 *
 * `INSERT OR IGNORE` on top of the id check, so a race cannot overwrite a row
 * created meanwhile. Returns how many were added.
 */
export function insertMissingRows(table: string, rows: readonly Record<string, unknown>[]): number {
  if (!tableExists(table)) return 0;
  const columns = new Set(
    (expoDb.getAllSync(`PRAGMA table_info(${table})`) as { name: string }[]).map((c) => c.name),
  );
  const localIds = new Set(
    (expoDb.getAllSync(`SELECT id FROM ${table}`) as { id: string }[]).map((r) => r.id),
  );
  let added = 0;
  expoDb.withTransactionSync(() => {
    for (const source of missingRows(rows, localIds)) {
      const row = onlyColumns(source, columns);
      const keys = Object.keys(row);
      if (keys.length === 0) continue;
      const result = expoDb.runSync(
        `INSERT OR IGNORE INTO ${table} (${quoteColumns(keys)}) VALUES (${keys.map(() => '?').join(', ')})`,
        keys.map((k) => row[k] as never),
      );
      added += result.changes;
    }
  });
  return added;
}
