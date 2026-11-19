import './harness/nativeMocks';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * A full backup restores — and a sync merge applies — on a database carrying
 * a column named after an SQL keyword.
 *
 * The user's phone has `maintenance_overrides."group"`, left by an early dev
 * build before the column became `item_group`. Restore and merge built their
 * INSERTs with bare column names, so EVERY full restore failed with
 * 'near "group": syntax error' (rolled back, nothing lost, nothing restored),
 * and so did every sync. Found by round-tripping a copy of the device DB.
 */
let client: typeof import('~/db/client');
let backup: typeof import('~/features/backup/logic/backup');
let backupRepo: typeof import('~/features/backup/logic/backupRepo');

const dump = () =>
  Object.fromEntries(
    backup.SNAPSHOT_TABLES.filter((t) => t !== 'sms_inbox').map((t) => [
      t,
      (client.expoDb.getAllSync(`SELECT * FROM ${t}`) as unknown[])
        .map((r) => JSON.stringify(r))
        .sort(),
    ]),
  );

beforeAll(async () => {
  client = await import('~/db/client');
  client.initialiseDatabase();
  backup = await import('~/features/backup/logic/backup');
  backupRepo = await import('~/features/backup/logic/backupRepo');
  const store = await import('~/store/useAppStore');
  store.useAppStore.getState().refresh();

  // The legacy keyword column, exactly as it exists on the device.
  client.expoDb.execSync('ALTER TABLE maintenance_overrides ADD COLUMN "group" TEXT');
  client.expoDb.runSync(
    `INSERT INTO vehicles (id, name, kind, fuel_type, odometer_unit, color, icon, is_active, sort_order, created_at, updated_at)
     VALUES ('v1', 'Dio', 'bike', 'petrol', 'km', '#000', 'bicycle-outline', 1, 0, 1, 1)`,
  );
  client.expoDb.runSync(
    `INSERT INTO maintenance_overrides (id, vehicle_id, item_key, item_group, "group", applies, source, created_at, updated_at)
     VALUES ('o1', 'v1', 'bike_chain', 'drivetrain', NULL, 1, 'user', 1, 1)`,
  );
});

describe('backup round trip', () => {
  it('restores a full backup row-for-row', () => {
    const before = dump();
    const snapshot = backup.parseSnapshot(
      backup.serialiseSnapshot(backupRepo.exportSnapshot('test', { parts: backup.ALL_PARTS })),
    )!;
    const result = backupRepo.restoreSnapshot(snapshot, backup.ALL_PARTS);
    expect(result.error).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(dump()).toEqual(before);
  });

  it('applies a sync merge', () => {
    const before = dump();
    const result = backupRepo.applyMerged(backupRepo.exportForSync());
    expect(result.error).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(dump()).toEqual(before);
  });
});
