import { create } from 'zustand';

/**
 * One app-wide "Undo" for the last thing the user removed or confirmed.
 *
 * Deletes in this app are real DELETEs (the sync log records them so they
 * travel), so a mistaken tap used to be permanent. Each undoable action now
 * snapshots the rows it is about to change, does the change, and offers this
 * bar — "Payment removed · Undo" — for a few seconds. Undo writes the rows back
 * exactly and clears their sync tombstones, so a restore is not then deleted
 * again by the next Drive sync.
 *
 * One offer at a time: a newer action replaces the older offer, the same way
 * every phone's snackbar works. The DB access is injected (`UndoDb`) so this
 * module has no import of the database client and stays testable in node.
 */

export interface UndoDb {
  getAllSync<T>(sql: string, ...args: unknown[]): T[];
  runSync(sql: string, ...args: unknown[]): unknown;
}

/** Rows of one table, captured before a change. */
export interface RowSnapshot {
  table: string;
  rows: Record<string, unknown>[];
}

const SAFE_NAME = /^[a-z_][a-z0-9_]*$/;

/** Capture every row of `table` matching `where` (a parameterised SQL condition). */
export function captureRows(db: UndoDb, table: string, where: string, ...args: unknown[]): RowSnapshot {
  if (!SAFE_NAME.test(table)) throw new Error(`bad table ${table}`);
  return { table, rows: db.getAllSync<Record<string, unknown>>(`SELECT * FROM ${table} WHERE ${where}`, ...args) };
}

/**
 * Put captured rows back exactly as they were.
 *
 * INSERT OR REPLACE, so a row the change only UPDATED (a status flipped, a
 * foreign key nulled) returns to its old values, and a deleted one comes back
 * under its original id. Parents must come before children in `snapshots`.
 */
export function restoreRows(db: UndoDb, snapshots: readonly RowSnapshot[]): void {
  for (const { table, rows } of snapshots) {
    if (!SAFE_NAME.test(table)) continue;
    for (const original of rows) {
      /*
       * A fresh updated_at: sync keeps the NEWEST copy of a row, so a row put
       * back with its old timestamp would lose to the changed copy if a sync
       * ran inside the undo window — and the undo would silently revert.
       */
      const row = 'updated_at' in original ? { ...original, updated_at: Date.now() } : original;
      const cols = Object.keys(row);
      if (cols.length === 0 || !cols.every((c) => SAFE_NAME.test(c))) continue;
      db.runSync(
        `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        ...cols.map((c) => row[c] as unknown),
      );
      if (row.id != null) {
        // The delete trigger logged a tombstone; without clearing it the next
        // sync would delete the restored row on every device again.
        try {
          db.runSync('DELETE FROM sync_deletions WHERE table_name = ? AND row_id = ?', table, row.id);
        } catch {
          // No sync log on this install yet — nothing to clear.
        }
      }
    }
  }
}

/** Delete rows that an undoable action CREATED (the reverse of a confirm). */
export function deleteRows(db: UndoDb, table: string, ids: readonly string[]): void {
  if (!SAFE_NAME.test(table)) return;
  for (const id of ids) db.runSync(`DELETE FROM ${table} WHERE id = ?`, id);
}

export interface UndoOffer {
  /** What happened, in a few words: "Payment removed". */
  message: string;
  /** Optional second line saying what Undo will put back. */
  detail?: string;
  /** Returns false when the undo could not be applied (the rows changed since). */
  run: () => boolean | void;
  /** Set on the notice shown when an undo was refused — no Undo button. */
  failed?: boolean;
  /**
   * Runs once the offer is gone WITHOUT Undo (timed out, dismissed, replaced
   * by a newer offer). For the part of a delete that cannot be put back — a
   * slip photo on disk — so it waits until Undo is no longer possible.
   */
  finalize?: () => void;
  /** Bumped per offer so the bar restarts its timer for a repeat message. */
  key: number;
}

interface UndoState {
  offer: UndoOffer | null;
  offerUndo(message: string, run: () => boolean | void, detail?: string, finalize?: () => void): void;
  dismiss(): void;
  undo(): void;
}

let counter = 0;

export const useUndo = create<UndoState>((set, get) => ({
  offer: null,
  offerUndo(message, run, detail, finalize) {
    counter += 1;
    const previous = get().offer;
    set({ offer: { message, run, detail, finalize, key: counter } });
    previous?.finalize?.();
  },
  dismiss() {
    const offer = get().offer;
    set({ offer: null });
    offer?.finalize?.();
  },
  undo() {
    const offer = get().offer;
    if (!offer || offer.failed) return;
    set({ offer: null });
    if (offer.run() === false) {
      // Refused, never guessed: something changed those rows after the action.
      counter += 1;
      set({
        offer: {
          message: 'Couldn\u2019t undo',
          detail: 'It was changed after that, so undoing now would lose the newer change.',
          run: () => {},
          failed: true,
          key: counter,
        },
      });
      // The action stands, so whatever it was waiting to finish happens now.
      offer.finalize?.();
    }
  },
}));

/** Shorthand for store actions: `offerUndo('Payment removed', () => …)`. */
export function offerUndo(message: string, run: () => boolean | void, detail?: string, finalize?: () => void): void {
  useUndo.getState().offerUndo(message, run, detail, finalize);
}

/**
 * What an action did to a set of tables: the rows it created, and the BEFORE
 * image of every row it changed or deleted. Built by `journal`.
 */
export interface Journal {
  created: { table: string; rowid: number }[];
  before: RowSnapshot[];
  /**
   * The touched rows as the action LEFT them, by table and rowid (null = the
   * action deleted it). Undo checks the database still looks like this, so it
   * never overwrites something changed after the action.
   */
  after: { table: string; rowid: number; row: Record<string, unknown> | null; id?: unknown }[];
}

type Keyed = Map<number, Record<string, unknown>>;

function readKeyed(db: UndoDb, table: string, where = '1'): Keyed {
  const rows = db.getAllSync<Record<string, unknown>>(`SELECT rowid AS __rowid, * FROM ${table} WHERE ${where}`);
  const out: Keyed = new Map();
  for (const { __rowid, ...row } of rows) out.set(Number(__rowid), row);
  return out;
}

const same = (a: Record<string, unknown> | null | undefined, b: Record<string, unknown> | null | undefined) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Bookkeeping tables an undo must never journal: the sync log manages itself. */
const NOT_JOURNALLED = new Set(['sync_deletions', '_dev_snapshot']);

/** Every user table on this install. */
export function allTables(db: UndoDb): string[] {
  return db
    .getAllSync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .map((r) => r.name)
    .filter((t) => SAFE_NAME.test(t) && !NOT_JOURNALLED.has(t));
}

/**
 * Run `action` and record exactly what it changed in `tables` (default: EVERY
 * table — the data is small, and naming tables by hand is how a side effect
 * such as a learned merchant rule or a log row would escape the undo).
 * A table that does not exist on this install is skipped.
 */
export function journal(db: UndoDb, tables: readonly string[] | 'all', action: () => void): Journal {
  const names = tables === 'all' ? allTables(db) : tables;
  const live = names.filter((t) => {
    if (!SAFE_NAME.test(t)) return false;
    try {
      db.getAllSync(`SELECT 1 FROM ${t} LIMIT 1`);
      return true;
    } catch {
      return false;
    }
  });
  const beforeAll = new Map(live.map((t) => [t, readKeyed(db, t)]));
  action();
  const created: Journal['created'] = [];
  const before: RowSnapshot[] = [];
  const after: Journal['after'] = [];
  for (const table of live) {
    const was = beforeAll.get(table)!;
    const now = readKeyed(db, table);
    const changed: Record<string, unknown>[] = [];
    for (const [rowid, row] of now) {
      const old = was.get(rowid);
      if (!old) {
        created.push({ table, rowid });
        after.push({ table, rowid, row });
      } else if (!same(old, row)) {
        changed.push(old);
        after.push({ table, rowid, row });
      }
    }
    for (const [rowid, old] of was) {
      if (!now.has(rowid)) {
        changed.push(old);
        after.push({ table, rowid, row: null, id: old.id });
      }
    }
    if (changed.length) before.push({ table, rows: changed });
  }
  return { created, before, after };
}

/** Whether the journalled action changed anything at all. */
export function journalChanged(j: Journal): boolean {
  return j.created.length > 0 || j.before.length > 0;
}

/**
 * Whether the rows the action touched are still exactly as it left them.
 * False means something changed them since (an edit, a sync) and rolling back
 * would overwrite that — so the undo is refused rather than guessed.
 */
export function stillAsLeft(db: UndoDb, j: Journal): boolean {
  for (const { table, rowid, row, id } of j.after) {
    if (row === null) {
      // The action deleted it: a conflict only if that same record is back.
      if (id == null) continue;
      const back = db.getAllSync(`SELECT 1 FROM ${table} WHERE id = ?`, id);
      if (back.length > 0) return false;
      continue;
    }
    const current = db.getAllSync<Record<string, unknown>>(
      `SELECT rowid AS __rowid, * FROM ${table} WHERE rowid = ?`,
      rowid,
    )[0];
    if (!current) return false;
    const { __rowid: _rowid, ...rest } = current;
    if (!same(rest, row)) return false;
  }
  return true;
}

/**
 * Reverse a journalled action: drop what it created, restore what it changed.
 * In ONE database transaction, so a failure part-way leaves nothing half-undone.
 * Returns false (and changes nothing) when the rows were changed since.
 */
export function rollBack(db: UndoDb, j: Journal): boolean {
  if (!stillAsLeft(db, j)) return false;
  db.runSync('SAVEPOINT undo_rollback');
  try {
    // Children were created after parents; delete in reverse.
    for (const { table, rowid } of [...j.created].reverse()) {
      db.runSync(`DELETE FROM ${table} WHERE rowid = ?`, rowid);
    }
    restoreRows(db, j.before);
    db.runSync('RELEASE undo_rollback');
    return true;
  } catch (error) {
    db.runSync('ROLLBACK TO undo_rollback');
    db.runSync('RELEASE undo_rollback');
    throw error;
  }
}
