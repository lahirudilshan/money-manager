import './harness/nativeMocks';
import { beforeAll, describe, expect, it } from 'vitest';
import { unseal, useTestBackupKey } from './harness/testBackupKey';

/**
 * Deletes survive a Drive sync — over the REAL store, repositories and SQL.
 *
 * The merge has always understood tombstones, but no repository wrote one:
 * every delete was a hard DELETE, so the row was merely absent here, lost to
 * the Drive file's live copy, and came back on the next tap of "Sync".
 */
let store: typeof import('~/store/useAppStore');
let backupRepo: typeof import('~/features/backup/logic/backupRepo');
let sync: typeof import('~/features/sync/logic/syncDrive');
const S = () => store.useAppStore.getState();

/** One Drive file, held in memory. */
let driveFile: string | null = null;
const gateway = {
  token: async () => 'token',
  folder: async () => 'folder',
  send: async (request: { url: string; method: string; body?: string }) => {
    if (request.method === 'GET') return { files: driveFile ? [{ id: 'sync' }] : [] };
    const body = request.body ?? '';
    // A media PATCH is the file itself; a multipart create carries metadata
    // first and the file in the second part.
    driveFile = unseal(
      request.method === 'PATCH' ? body : body.split('\r\n').filter((l) => l.startsWith('{'))[1],
    );
    return { id: 'sync' };
  },
  download: async () => ({ ok: driveFile != null, contents: driveFile ?? undefined }),
};
const syncNow = () => sync.runSync(gateway as never, { fileId: driveFile ? 'sync' : null });
const fileRows = (table: string) =>
  (JSON.parse(driveFile!) as Record<string, Record<string, unknown>[]>)[table] ?? [];

beforeAll(async () => {
  await useTestBackupKey();
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  backupRepo = await import('~/features/backup/logic/backupRepo');
  sync = await import('~/features/sync/logic/syncDrive');
  S().refresh();
});

describe('a delete travels through sync', () => {
  it('a deleted buddy loan does not come back, and its repayment goes with it', async () => {
    const loan = S().addBuddyLoan({
      personName: 'Kavindu',
      amountMinor: 540_000,
      direction: 'borrowed',
      method: 'cash',
      lentOn: new Date('2026-11-14'),
    } as never);
    S().addBuddyRepayment({ loanId: loan.id, amountMinor: 100_000, paidOn: new Date('2026-11-14') } as never);
    const repaymentId = S().buddyRepayments.find((r) => r.loanId === loan.id)!.id;

    expect((await syncNow()).ok).toBe(true);
    expect(fileRows('buddy_loans').some((r) => r.id === loan.id && r.deleted_at == null)).toBe(true);

    S().deleteBuddyLoan(loan.id);
    const second = await syncNow();
    expect(second.ok).toBe(true);
    S().refresh();

    expect(S().buddyLoans.some((l) => l.id === loan.id)).toBe(false);
    expect(S().buddyRepayments.some((r) => r.id === repaymentId)).toBe(false);
    // The file now carries the delete for the other phone — child included.
    expect(fileRows('buddy_loans').find((r) => r.id === loan.id)?.deleted_at).toBeTruthy();
    expect(fileRows('buddy_repayments').find((r) => r.id === repaymentId)?.deleted_at).toBeTruthy();

    // And a third sync still does not bring it back.
    await syncNow();
    S().refresh();
    expect(S().buddyLoans.some((l) => l.id === loan.id)).toBe(false);
  });

  it("the other phone's delete removes the row here instead of being stored as live", async () => {
    const loan = S().addBuddyLoan({
      personName: 'Chamara',
      amountMinor: 100_000,
      direction: 'lent',
      method: 'cash',
      lentOn: new Date('2026-11-10'),
    } as never);
    await syncNow();

    // The other phone deleted it later.
    const file = JSON.parse(driveFile!) as Record<string, Record<string, unknown>[]>;
    const later = Date.now() + 60_000;
    file.buddy_loans = file.buddy_loans.map((r) =>
      r.id === loan.id ? { id: loan.id, deleted_at: later, updated_at: later } : r,
    );
    driveFile = JSON.stringify(file);

    await syncNow();
    S().refresh();
    expect(S().buddyLoans.some((l) => l.id === loan.id)).toBe(false);
  });

  it('a restore does not broadcast its own wipe as deletes', async () => {
    S().addBuddyLoan({
      personName: 'Mudith',
      amountMinor: 200_000,
      direction: 'lent',
      method: 'cash',
      lentOn: new Date('2026-11-01'),
    } as never);
    const snapshot = backupRepo.exportSnapshot('test');
    const result = backupRepo.restoreSnapshot(snapshot, 'everything');
    expect(result.ok).toBe(true);

    const exported = backupRepo.exportForSync();
    const tombstones = Object.values(exported)
      .flat()
      .filter((row) => row.deleted_at != null && Object.keys(row).length === 3);
    expect(tombstones.filter((row) => S().buddyLoans.some((l) => l.id === row.id))).toEqual([]);
    expect(S().buddyLoans.some((l) => l.personName === 'Mudith')).toBe(true);
  });

  it('two phones edit: the newer edit wins on both, and both additions survive', async () => {
    const mine = S().addBuddyLoan({
      personName: 'Nuwan',
      amountMinor: 50_000,
      direction: 'lent',
      method: 'cash',
      lentOn: new Date('2026-11-02'),
    } as never);
    await syncNow();

    // The other phone: edits Nuwan's loan LATER, and adds a loan of its own.
    const file = JSON.parse(driveFile!) as Record<string, Record<string, unknown>[]>;
    const later = Date.now() + 120_000;
    file.buddy_loans = file.buddy_loans.map((r) =>
      r.id === mine.id ? { ...r, amount_minor: 75_000, updated_at: later } : r,
    );
    file.buddy_loans.push({
      ...file.buddy_loans.find((r) => r.id === mine.id)!,
      id: 'other-phone-loan',
      person_name: 'Sanduni',
      amount_minor: 20_000,
      updated_at: later,
    });
    driveFile = JSON.stringify(file);

    // Meanwhile this phone adds one too.
    const local = S().addBuddyLoan({
      personName: 'Ravi',
      amountMinor: 10_000,
      direction: 'lent',
      method: 'cash',
      lentOn: new Date('2026-11-03'),
    } as never);

    const result = await syncNow();
    expect(result.ok).toBe(true);
    S().refresh();

    expect(S().buddyLoans.find((l) => l.id === mine.id)?.amountMinor).toBe(75_000);
    expect(S().buddyLoans.some((l) => l.id === 'other-phone-loan')).toBe(true);
    expect(S().buddyLoans.some((l) => l.id === local.id)).toBe(true);
    // ...and the file now has this phone's addition for the other one.
    expect(fileRows('buddy_loans').some((r) => r.id === local.id)).toBe(true);
  });

  it('an OLDER remote edit does not overwrite a newer local one', async () => {
    const loan = S().buddyLoans.find((l) => l.personName === 'Ravi')!;
    const file = JSON.parse(driveFile!) as Record<string, Record<string, unknown>[]>;
    file.buddy_loans = file.buddy_loans.map((r) =>
      r.id === loan.id ? { ...r, amount_minor: 1, updated_at: 1 } : r,
    );
    driveFile = JSON.stringify(file);
    await syncNow();
    S().refresh();
    expect(S().buddyLoans.find((l) => l.id === loan.id)?.amountMinor).toBe(10_000);
  });
});
