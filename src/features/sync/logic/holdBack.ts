/**
 * The first sync after a long break.
 *
 * Sync failed from September to November 2026, and deletes made before
 * 14 November were not logged. The Drive file still has those rows, so a plain
 * merge would bring every one back: deleted payments, unlearned merchant rules.
 *
 * Such a row (absent here, with no delete, unchanged since this phone's last
 * successful sync) is held back: not written here, and left in Drive untouched,
 * because absence alone is not proof enough to delete it for the other phone.
 * A newer edit of it, or a new row that needs it, brings it in as usual.
 *
 * Decided once; the list is remembered.
 *
 * Pure: no database.
 */

import { isDeleted, rowTime, type Row, type TableRows } from './merge';

type Tables = Readonly<Record<string, TableRows>>;

export interface HeldRow {
  table: string;
  id: string;
  /** Its `updated_at` when held; a newer version is no longer held. */
  at: number;
}

export function holdBack(input: {
  mine: Tables;
  theirs: Tables;
  lastSyncAt?: string | null;
  /** The remembered list; null or undefined until decided. */
  previous?: readonly HeldRow[] | null;
}): { theirs: Record<string, TableRows>; held: HeldRow[]; rows: Record<string, TableRows> } {
  const { mine, theirs, previous } = input;
  const last = input.lastSyncAt ? Date.parse(input.lastSyncAt) : Number.NaN;
  const remembered = new Map((previous ?? []).map((h) => [`${h.table}:${h.id}`, h.at]));

  const holding = new Map<string, { table: string; row: Row }>();
  for (const [table, rows] of Object.entries(theirs)) {
    const here = new Set((mine[table] ?? []).map((row) => row.id));
    for (const row of rows) {
      if (typeof row.id !== 'string' || isDeleted(row) || here.has(row.id)) continue;
      const key = `${table}:${row.id}`;
      const hold = previous ? remembered.get(key) === rowTime(row) : Number.isFinite(last) && rowTime(row) <= last;
      if (hold) holding.set(key, { table, row });
    }
  }

  // A row being written may point at a held one; that one, and its own parents, come in.
  const released: Row[] = [];
  const byId = new Map([...holding].map(([key, value]) => [String(value.row.id), key]));
  const release = (row: Row) => {
    for (const [column, value] of Object.entries(row)) {
      if (!column.endsWith('_id') || typeof value !== 'string') continue;
      const key = byId.get(value);
      const held = key ? holding.get(key) : undefined;
      if (!key || !held) continue;
      holding.delete(key);
      released.push(held.row);
    }
  };
  for (const [table, rows] of Object.entries(theirs)) {
    for (const row of rows) if (!isDeleted(row) && !holding.has(`${table}:${String(row.id)}`)) release(row);
  }
  while (released.length) release(released.pop()!);

  const apply: Record<string, TableRows> = {};
  for (const [table, rows] of Object.entries(theirs)) {
    apply[table] = rows.filter((row) => !holding.has(`${table}:${String(row.id)}`));
  }
  const rows: Record<string, TableRows> = {};
  const held: HeldRow[] = [];
  for (const { table, row } of holding.values()) {
    (rows[table] ??= []).push(row);
    held.push({ table, id: String(row.id), at: rowTime(row) });
  }
  return { theirs: apply, held, rows };
}

/** The remembered list from its setting; null when it was never decided. */
export function parseHeldBack(raw: string | null | undefined): HeldRow[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HeldRow[]) : null;
  } catch {
    return null;
  }
}
