/**
 * Rows two phones made separately for the same real thing: both ticked one
 * bill, both read one bank alert. Their ids differ, so the merge keeps both,
 * and the database's unique index then refuses the whole sync.
 *
 * Pure: no database.
 */

import { isDeleted, rowTime, type Row, type TableRows } from './merge';

/** The columns each synced table holds unique besides its id — mirrors the indexes in db/client.ts. */
export const NATURAL_KEYS: Readonly<Record<string, readonly string[]>> = {
  subcategory_states: ['subcategory_id', 'period'],
  account_transfers: ['card_id', 'period'],
  category_states: ['category_id', 'period'],
  balance_checkpoints: ['fingerprint'],
  account_moves: ['fingerprint'],
  meter_readings: ['account_number', 'period'],
  sms_inbox: ['fingerprint'],
  // Two phones can learn the same bank format; one row survives the merge.
  sms_templates: ['skeleton'],
  // One name per bill account, whichever phone named it last.
  bill_accounts: ['account_key'],
};

function beats(table: string, a: Row, b: Row): boolean {
  if (table === 'sms_inbox') {
    // A message someone resolved is never asked again.
    const aOpen = a.status === 'pending';
    if (aOpen !== (b.status === 'pending')) return !aOpen;
  }
  const diff = rowTime(a) - rowTime(b);
  return diff === 0 ? String(a.id) < String(b.id) : diff > 0;
}

/** Keep one row per key; the other becomes a tombstone, so both phones drop it. */
export function resolveCollisions(tables: Readonly<Record<string, TableRows>>): Record<string, TableRows> {
  const out: Record<string, TableRows> = { ...tables };
  for (const [table, columns] of Object.entries(NATURAL_KEYS)) {
    const rows = tables[table];
    if (!rows) continue;
    const keep = new Map<string, Row>();
    const keyOf = (row: Row): string | null => {
      if (isDeleted(row)) return null;
      const values = columns.map((column) => row[column]);
      // SQL's unique indexes do not treat two NULLs as equal.
      return values.some((value) => value === null || value === undefined) ? null : JSON.stringify(values);
    };
    for (const row of rows) {
      const key = keyOf(row);
      if (key === null) continue;
      const held = keep.get(key);
      if (!held || beats(table, row, held)) keep.set(key, row);
    }
    out[table] = rows.map((row) => {
      const key = keyOf(row);
      const winner = key === null ? undefined : keep.get(key);
      if (!winner || winner === row) return row;
      const at = Math.max(rowTime(row), rowTime(winner)) + 1;
      return { id: row.id, deleted_at: at, updated_at: at };
    });
  }
  return out;
}
