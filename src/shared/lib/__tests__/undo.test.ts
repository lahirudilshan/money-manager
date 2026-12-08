import { describe, expect, it } from 'vitest';
import { openNodeDatabase } from '~/__tests__/harness/nodeSqlite';
import { captureRows, journal, restoreRows, rollBack, type UndoDb } from '~/shared/lib/undo';

function fixture() {
  const db = openNodeDatabase();
  db.execSync(`
    CREATE TABLE sync_deletions (table_name TEXT, row_id TEXT, deleted_at INTEGER, PRIMARY KEY (table_name, row_id));
    CREATE TABLE t (id TEXT PRIMARY KEY, name TEXT, amount INTEGER, updated_at INTEGER);
    CREATE TABLE parts (id TEXT PRIMARY KEY, t_id TEXT REFERENCES t(id) ON DELETE CASCADE, amount INTEGER);
    CREATE TRIGGER del_t AFTER DELETE ON t BEGIN INSERT OR REPLACE INTO sync_deletions VALUES ('t', OLD.id, 1); END;
    INSERT INTO t VALUES ('a', 'Rent', 100, 1), ('b', 'Food', 50, 1);
    CREATE TABLE learned (id TEXT PRIMARY KEY, rule TEXT);
    INSERT INTO parts VALUES ('p1', 'a', 60), ('p2', 'a', 40);
  `);
  return db as unknown as UndoDb & { execSync(sql: string): void };
}

describe('undo', () => {
  it('restores a deleted row and its children, and clears the sync tombstone', () => {
    const db = fixture();
    const snap = [captureRows(db, 't', 'id = ?', 'a'), captureRows(db, 'parts', 't_id = ?', 'a')];
    db.runSync(`DELETE FROM parts WHERE t_id = 'a'`);
    db.runSync(`DELETE FROM t WHERE id = 'a'`);
    expect(db.getAllSync(`SELECT * FROM sync_deletions`)).toHaveLength(1);

    restoreRows(db, snap);
    expect(db.getAllSync(`SELECT id FROM t ORDER BY id`)).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(db.getAllSync(`SELECT id FROM parts ORDER BY id`)).toEqual([{ id: 'p1' }, { id: 'p2' }]);
    expect(db.getAllSync(`SELECT * FROM sync_deletions`)).toHaveLength(0);
  });

  it('journal + rollBack reverses inserts, updates and deletes exactly', () => {
    const db = fixture();
    const j = journal(db, ['t', 'parts', 'missing_table'], () => {
      db.runSync(`INSERT INTO t VALUES ('c', 'Fuel', 30, 2)`);
      db.runSync(`UPDATE t SET amount = 999 WHERE id = 'b'`);
      db.runSync(`DELETE FROM parts WHERE id = 'p2'`);
    });
    expect(j.created).toHaveLength(1);

    rollBack(db, j);
    expect(db.getAllSync(`SELECT id, amount FROM t ORDER BY id`)).toEqual([
      { id: 'a', amount: 100 },
      { id: 'b', amount: 50 },
    ]);
    expect(db.getAllSync(`SELECT id FROM parts ORDER BY id`)).toEqual([{ id: 'p1' }, { id: 'p2' }]);
  });
});

describe('undo offer finalize', () => {
  it('runs when the offer expires or is replaced, never after Undo', async () => {
    const { useUndo } = await import('~/shared/lib/undo');
    const calls: string[] = [];
    const st = useUndo.getState();
    st.offerUndo('a', () => { calls.push('undo-a'); }, undefined, () => calls.push('final-a'));
    st.offerUndo('b', () => { calls.push('undo-b'); }, undefined, () => calls.push('final-b'));
    useUndo.getState().undo();
    st.offerUndo('c', () => { calls.push('undo-c'); }, undefined, () => calls.push('final-c'));
    useUndo.getState().dismiss();
    expect(calls).toEqual(['final-a', 'undo-b', 'final-c']);
  });
});

describe('undo is exact and safe', () => {
  it("'all' journals every table, so side effects (a learned rule) roll back too", () => {
    const db = fixture();
    const j = journal(db, 'all', () => {
      db.runSync(`UPDATE t SET amount = 1 WHERE id = 'a'`);
      db.runSync(`INSERT INTO learned VALUES ('r1', 'keells → groceries')`);
    });
    expect(rollBack(db, j)).toBe(true);
    expect(db.getAllSync(`SELECT * FROM learned`)).toHaveLength(0);
    expect(db.getAllSync<{ amount: number }>(`SELECT amount FROM t WHERE id = 'a'`)[0].amount).toBe(100);
  });

  it('refuses, changing nothing, when a touched row was edited after the action', () => {
    const db = fixture();
    const j = journal(db, 'all', () => db.runSync(`UPDATE t SET amount = 70 WHERE id = 'a'`));
    db.runSync(`UPDATE t SET amount = 75 WHERE id = 'a'`); // a later edit
    expect(rollBack(db, j)).toBe(false);
    expect(db.getAllSync<{ amount: number }>(`SELECT amount FROM t WHERE id = 'a'`)[0].amount).toBe(75);
  });

  it('refuses when a deleted record was re-created since', () => {
    const db = fixture();
    const j = journal(db, 'all', () => db.runSync(`DELETE FROM t WHERE id = 'b'`));
    db.runSync(`INSERT INTO t VALUES ('b', 'Food again', 10, 3)`);
    expect(rollBack(db, j)).toBe(false);
  });

  it('restored rows get a fresh updated_at so a sync cannot revert the undo', () => {
    const db = fixture();
    const j = journal(db, 'all', () => db.runSync(`DELETE FROM t WHERE id = 'a'`));
    expect(rollBack(db, j)).toBe(true);
    const row = db.getAllSync<{ updated_at: number }>(`SELECT updated_at FROM t WHERE id = 'a'`)[0];
    expect(row.updated_at).toBeGreaterThan(1);
    expect(db.getAllSync(`SELECT * FROM sync_deletions`)).toHaveLength(0);
  });

  it('a refused undo shows a notice and finishes the action (finalize)', async () => {
    const { useUndo } = await import('~/shared/lib/undo');
    const calls: string[] = [];
    useUndo.getState().offerUndo('x', () => false, undefined, () => { calls.push('final'); });
    useUndo.getState().undo();
    expect(useUndo.getState().offer?.failed).toBe(true);
    expect(calls).toEqual(['final']);
    useUndo.getState().dismiss();
  });
});
