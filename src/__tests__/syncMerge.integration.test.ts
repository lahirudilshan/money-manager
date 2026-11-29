import './harness/nativeMocks';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { unseal, useTestBackupKey } from './harness/testBackupKey';

/**
 * Drive sync on a board shaped like a real one: categories, lines, learned
 * rules, houses, payments. Over the real SQL, with Drive held in memory.
 */
let client: typeof import('~/db/client');
let sync: typeof import('~/features/sync/logic/syncDrive');
let backup: typeof import('~/features/backup/logic/backup');

type Row = Record<string, unknown>;
let file: Record<string, Row[]> | null = null;
let findFails = false;
let created = 0;
let duringDownload: (() => void) | null = null;

const gateway = {
  token: async () => 'token',
  folder: async () => 'folder',
  send: async (request: { method: string; body?: string }) => {
    if (request.method === 'GET') return findFails ? null : { files: file ? [{ id: 'sync' }] : [] };
    const body = request.body ?? '';
    if (request.method !== 'PATCH') created++;
    file = JSON.parse(unseal(request.method === 'PATCH' ? body : body.split('\r\n').filter((l) => l.startsWith('{'))[1]));
    return { id: 'sync' };
  },
  download: async () => {
    const contents = JSON.stringify(file);
    duringDownload?.();
    return { ok: true, contents };
  },
};

const T = 1_790_000_000_000;
const DAY = 86_400_000;
const run = (sql: string, ...args: unknown[]) => client.expoDb.runSync(sql, args as never);
const all = <R = Row>(sql: string) => client.expoDb.getAllSync(sql) as R[];
const one = (table: string, id: string) => all(`SELECT * FROM ${table} WHERE id = '${id}'`)[0];
const remote = (table: string, id: string) => file![table].find((r) => r.id === id)!;
const edit = (table: string, id: string, patch: Row) => Object.assign(remote(table, id), { updated_at: T + DAY, ...patch });
const copyIn = (table: string, from: string, patch: Row) => file![table].push({ ...remote(table, from), updated_at: T + DAY, ...patch });
const kill = (table: string, id: string, at = T + DAY) => {
  file![table] = file![table].map((r) => (r.id === id ? { id, deleted_at: at, updated_at: at } : r));
};
const syncNow = (extra: Row = {}) => sync.runSync(gateway as never, { fileId: file ? 'sync' : null, ...extra } as never, T + 2 * DAY);
const logged = () => all('SELECT table_name, row_id FROM sync_deletions');

beforeAll(async () => {
  await useTestBackupKey();
  client = await import('~/db/client');
  client.initialiseDatabase();
  sync = await import('~/features/sync/logic/syncDrive');
  backup = await import('~/features/backup/logic/backup');
});

beforeEach(async () => {
  client.expoDb.execSync('PRAGMA foreign_keys = OFF');
  for (const table of backup.SNAPSHOT_TABLES) if (table !== 'settings') client.expoDb.execSync(`DELETE FROM ${table}`);
  client.expoDb.execSync('DELETE FROM sync_deletions');
  client.expoDb.execSync('PRAGMA foreign_keys = ON');
  const put = (table: string, row: Row) => {
    const full: Row = { created_at: T, updated_at: T, ...row };
    run(`INSERT INTO ${table} (${Object.keys(full).join(',')}) VALUES (${Object.keys(full).map(() => '?').join(',')})`, ...Object.values(full));
  };
  put('cards', { id: 'card', nickname: 'Everyday', color: '#000' });
  put('houses', { id: 'house', name: 'Home' });
  put('categories', { id: 'cat', name: 'Living', card_id: 'card' });
  put('subcategories', { id: 'line', category_id: 'cat', name: 'Food', planned_minor: 5000, house_id: 'house' });
  put('subcategories', { id: 'other', category_id: 'cat', name: 'Pets', planned_minor: 2000 });
  put('merchant_rules', { id: 'rule', pattern: 'keells', subcategory_id: 'line' });
  put('subcategory_states', { id: 'state', subcategory_id: 'line', period: '2026-09', status: 'paid' });
  put('transactions', { id: 'txn', subcategory_id: 'line', period: '2026-09', name: 'Shop', amount_minor: 900, date: T, card_id: 'card' });
  put('transaction_splits', { id: 'part', transaction_id: 'txn', subcategory_id: 'other', amount_minor: 100 });
  file = null;
  findFails = false;
  created = 0;
  duringDownload = null;
  expect((await syncNow()).ok).toBe(true);
});

describe('a merge', () => {
  it('writes every parent before its children', () => {
    const order = backup.SNAPSHOT_TABLES as readonly string[];
    for (const child of order) {
      for (const { table } of all<{ table: string }>(`PRAGMA foreign_key_list(${child})`)) {
        if (table === child || !order.includes(table)) continue;
        expect(order.indexOf(table), `${table} before ${child}`).toBeLessThan(order.indexOf(child));
      }
    }
  });

  it('knows every unique index of a synced table', async () => {
    const { NATURAL_KEYS } = await import('~/features/sync/logic/collisions');
    for (const table of backup.SNAPSHOT_TABLES) {
      for (const index of all<{ name: string; unique: number; origin: string }>(`PRAGMA index_list(${table})`)) {
        if (!index.unique || index.origin === 'pk') continue;
        const columns = all<{ name: string }>(`PRAGMA index_info(${index.name})`).map((c) => c.name);
        expect([...(NATURAL_KEYS[table] ?? [])].sort(), `${table}: ${index.name}`).toEqual(columns.sort());
      }
    }
  });

  it('works on a board with learned rules, and records no deletes', async () => {
    const before = all('SELECT * FROM transactions');
    expect(await syncNow()).toMatchObject({ ok: true });
    expect(all('SELECT * FROM transactions')).toEqual(before);
    expect(logged()).toEqual([]);
  });

  it('updates a parent in place: children and links stay', async () => {
    edit('categories', 'cat', { name: 'Household' });
    edit('cards', 'card', { nickname: 'Daily' });
    expect((await syncNow()).ok).toBe(true);
    expect(one('categories', 'cat').name).toBe('Household');
    expect(one('transactions', 'txn').card_id).toBe('card');
    expect(one('transaction_splits', 'part')).toBeDefined();
    expect(logged()).toEqual([]);
  });

  it('keeps a column an older phone does not know', async () => {
    run("UPDATE transactions SET vehicle_id = 'v1' WHERE id = 'txn'");
    edit('transactions', 'txn', { name: 'Renamed' });
    delete remote('transactions', 'txn').vehicle_id;
    expect((await syncNow()).ok).toBe(true);
    expect(one('transactions', 'txn')).toMatchObject({ name: 'Renamed', vehicle_id: 'v1' });
  });

  it('moves a child before its old parent is deleted', async () => {
    edit('transactions', 'txn', { subcategory_id: 'other' });
    kill('subcategories', 'line');
    expect((await syncNow()).ok).toBe(true);
    expect(one('transactions', 'txn').subcategory_id).toBe('other');
    expect(one('subcategories', 'line')).toBeUndefined();
  });

  it('a child added to a line deleted here does not break sync for good', async () => {
    copyIn('transactions', 'txn', { id: 'late', subcategory_id: 'other' });
    run("DELETE FROM subcategories WHERE id = 'other'");
    expect((await syncNow()).ok).toBe(true);
    expect((await syncNow()).ok).toBe(true);
    expect(one('transactions', 'late')).toBeUndefined();
    expect(all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('a deleted house leaves its bills, unhoused', async () => {
    kill('houses', 'house');
    expect((await syncNow()).ok).toBe(true);
    expect(one('houses', 'house')).toBeUndefined();
    expect(one('subcategories', 'line').house_id).toBeNull();
  });

  it('both phones ticking the same bill is one row: the newer', async () => {
    copyIn('subcategory_states', 'state', { id: 'their-state', status: 'pending' });
    expect((await syncNow()).ok).toBe(true);
    expect(all('SELECT id, status FROM subcategory_states')).toEqual([{ id: 'their-state', status: 'pending' }]);
    expect(remote('subcategory_states', 'state').deleted_at).toBeTruthy();
  });

  it('a resolved message is never asked again because another phone still has it pending', async () => {
    run("INSERT INTO sms_inbox (id, raw, fingerprint, status, created_at, updated_at) VALUES ('mine', 'm', 'f', 'confirmed', ?, ?)", T, T);
    file!.sms_inbox = [{ id: 'theirs', raw: 'm', fingerprint: 'f', status: 'pending', created_at: T, updated_at: T + DAY }];
    expect((await syncNow()).ok).toBe(true);
    expect(all('SELECT id, status FROM sms_inbox')).toEqual([{ id: 'mine', status: 'confirmed' }]);
  });

  it('an edit made while the file downloads is kept', async () => {
    duringDownload = () => run("UPDATE transactions SET amount_minor = 1234, updated_at = ? WHERE id = 'txn'", T + DAY);
    expect((await syncNow()).ok).toBe(true);
    expect(one('transactions', 'txn').amount_minor).toBe(1234);
  });

  it("keeps the other phone's time for its delete", async () => {
    kill('transaction_splits', 'part', T + 5000);
    expect((await syncNow()).ok).toBe(true);
    expect(all('SELECT deleted_at FROM sync_deletions')).toEqual([{ deleted_at: T + 5000 }]);
  });

  it('a failed search never creates a second Drive file', async () => {
    findFails = true;
    const result = await sync.runSync(gateway as never, { fileId: null }, T + DAY);
    expect(result.ok).toBe(false);
    expect(created).toBe(1);
  });
});

describe('the first sync after sync was broken', () => {
  const lastSyncAt = new Date(T + 1000).toISOString();
  const forget = (table: string, id: string) => {
    // How deletes looked before they were logged.
    run(`DELETE FROM ${table} WHERE id = ?`, id);
    client.expoDb.execSync('DELETE FROM sync_deletions');
  };

  it('does not bring back what was deleted here meanwhile, nor delete it in Drive', async () => {
    forget('transactions', 'txn');
    const result = await syncNow({ lastSyncAt });
    expect(result.ok).toBe(true);
    expect(one('transactions', 'txn')).toBeUndefined();
    expect(remote('transactions', 'txn').deleted_at).toBeFalsy();

    expect((await syncNow({ lastSyncAt: result.at, heldBack: result.heldBack })).ok).toBe(true);
    expect(one('transactions', 'txn')).toBeUndefined();
  });

  it('still takes what the other phone added or edited since', async () => {
    copyIn('transactions', 'txn', { id: 'new' });
    forget('merchant_rules', 'rule');
    const first = await syncNow({ lastSyncAt });
    expect(one('transactions', 'new')).toBeDefined();
    expect(one('merchant_rules', 'rule')).toBeUndefined();

    edit('merchant_rules', 'rule', { pattern: 'keells super' });
    await syncNow({ lastSyncAt: first.at, heldBack: first.heldBack });
    expect(one('merchant_rules', 'rule')?.pattern).toBe('keells super');
  });

  it('brings back a held line when something new needs it', async () => {
    forget('subcategories', 'other');
    copyIn('transactions', 'txn', { id: 'new', subcategory_id: 'other' });
    expect((await syncNow({ lastSyncAt })).ok).toBe(true);
    expect(one('transactions', 'new')).toBeDefined();
    expect(one('subcategories', 'other')).toBeDefined();
  });
});
