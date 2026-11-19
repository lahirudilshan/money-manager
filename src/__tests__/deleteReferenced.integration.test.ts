import './harness/nativeMocks';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Deleting something other rows still point at.
 *
 * `house_id` was added to three tables by `ALTER TABLE … ADD COLUMN …
 * REFERENCES houses(id)` with no ON DELETE rule — SQLite's NO ACTION — while
 * schema.ts claims `set null`. Deleting a house any payment used threw
 * "FOREIGN KEY constraint failed".
 */
let client: typeof import('~/db/client');
let store: typeof import('~/store/useAppStore');
let repos: typeof import('~/db/repositories');
const S = () => store.useAppStore.getState();

beforeAll(async () => {
  client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  repos = await import('~/db/repositories');
  S().refresh();
});

describe('a referenced house can be deleted', () => {
  it('keeps the payment and its line, unhoused', () => {
    const house = S().addHouse({ name: 'Weligama', isPrimary: false, color: '#000', icon: 'home', sortOrder: 5 } as never);
    const category = S().addCategory({ name: 'Homes', icon: 'home', sortOrder: 9 } as never);
    const line = S().addSubcategory({
      name: 'Weligama electricity',
      categoryId: category.id,
      plannedMinor: 500_000,
      houseScoped: true,
      houseId: house.id,
    });
    S().addTransaction({
      subcategoryId: line.id,
      name: 'CEB',
      amountMinor: 432_100,
      date: new Date(),
      houseId: house.id,
    });

    expect(() => S().deleteHouse(house.id)).not.toThrow();

    const tx = repos.transactionRepo.all().find((t) => t.subcategoryId === line.id)!;
    expect(tx.amountMinor).toBe(432_100);
    expect(tx.houseId).toBeNull();
    expect(S().subcategories.find((s) => s.id === line.id)?.houseId ?? null).toBeNull();
    expect(S().houses.some((h) => h.id === house.id)).toBe(false);
  });
});

describe('foreign keys that BLOCK a delete', () => {
  /*
   * Every NO ACTION / RESTRICT key must have a delete path that clears it
   * first. A new one added here without that handling crashes the delete.
   */
  it('are exactly the known, handled ones', () => {
    const tables = (
      client.expoDb.getAllSync(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      ) as { name: string }[]
    ).map((r) => r.name);
    const blocking: string[] = [];
    for (const table of tables) {
      for (const key of client.expoDb.getAllSync(`PRAGMA foreign_key_list(${table})`) as {
        from: string;
        table: string;
        on_delete: string;
      }[]) {
        if (key.on_delete !== 'CASCADE' && key.on_delete !== 'SET NULL') {
          blocking.push(`${table}.${key.from}->${key.table}`);
        }
      }
    }
    // Handled by houseRepo.remove (clears all three before deleting).
    expect(blocking.sort()).toEqual([
      'subcategories.house_id->houses',
      'subcategory_states.house_id->houses',
      'transactions.house_id->houses',
    ]);
  });
});
