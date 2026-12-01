import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Changing WHICH account a bill uses must never rewrite what it already paid.
 *
 * Entries and ticks with no account of their own read the line's account, so
 * before pinning, giving Rent a new bank moved every past rent payment onto
 * that bank — both balances changed back to the first month. Deleting an
 * account did the same through ON DELETE SET NULL.
 */
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
const S = () => store.useAppStore.getState();
const rs = (n: number) => n * 100;
const ids: Record<string, string> = {};

const balance = (id: string) => selectors.selectAccountLedgers(S()).get(id)?.balanceMinor ?? null;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-05T09:00:00'));
  const client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  S().refresh();
  S().setPeriod('2026-10');

  const account = (nickname: string) =>
    S().addCard({
      nickname,
      bankId: 'ndb',
      bankName: 'NDB',
      isCard: false,
      sortOrder: 0,
      createdAt: new Date('2026-10-01T09:00:00'),
    } as never).id;
  ids.a = account('Old bank');
  ids.b = account('New bank');
  S().updateCard(ids.a, { openingBalanceMinor: rs(100_000) });
  S().updateCard(ids.b, { openingBalanceMinor: rs(50_000) });

  ids.home = S().addCategory({ name: 'Home', cardId: ids.a, icon: 'home', dueDay: 1 } as never).id;
  ids.rent = S().addSubcategory({ name: 'Rent', categoryId: ids.home, plannedMinor: rs(30_000) }).id;
  ids.food = S().addSubcategory({
    name: 'Food',
    categoryId: ids.home,
    plannedMinor: rs(20_000),
    frequency: 'ongoing',
  }).id;

  // October: rent ticked paid, one grocery entry — both from the old bank.
  S().logTransaction(ids.rent, { status: 'paid', actualMinor: rs(30_000), date: new Date('2026-10-03') });
  S().addTransaction({ subcategoryId: ids.food, name: 'Keells', amountMinor: rs(5_000), date: new Date('2026-10-04') });
});

describe('moving a category to another account', () => {
  it('keeps past payments on the account that paid them', () => {
    expect(balance(ids.a)).toBe(rs(65_000));
    expect(balance(ids.b)).toBe(rs(50_000));

    S().updateCategory(ids.home, { cardId: ids.b });

    expect(balance(ids.a)).toBe(rs(65_000));
    expect(balance(ids.b)).toBe(rs(50_000));
  });

  it('books new payments on the new account', () => {
    S().addTransaction({ subcategoryId: ids.food, name: 'Cargills', amountMinor: rs(2_000), date: new Date('2026-10-05') });
    expect(balance(ids.a)).toBe(rs(65_000));
    expect(balance(ids.b)).toBe(rs(48_000));
  });

  it('unticking a pinned bill frees it to follow the line again', () => {
    S().logTransaction(ids.rent, { status: 'pending', actualMinor: null });
    expect(balance(ids.a)).toBe(rs(95_000));
    S().logTransaction(ids.rent, { status: 'paid', actualMinor: rs(30_000), date: new Date('2026-10-05') });
    expect(balance(ids.a)).toBe(rs(95_000));
    expect(balance(ids.b)).toBe(rs(18_000));
  });
});

describe('a line overriding its account', () => {
  it('keeps what it paid before the override', () => {
    S().updateSubcategory(ids.food, { cardId: ids.a });
    // Cargills (2,000) was paid from the new bank; it stays there.
    expect(balance(ids.b)).toBe(rs(18_000));
    expect(balance(ids.a)).toBe(rs(95_000));
  });
});

describe('deleting an account that has history', () => {
  it('archives it and leaves every other balance untouched', () => {
    const before = balance(ids.a);
    S().deleteCard(ids.b);
    expect(S().cards.some((c) => c.id === ids.b)).toBe(false);
    expect(balance(ids.a)).toBe(before);
    // The category now needs an account, as it did after a hard delete.
    expect(S().categories.find((c) => c.id === ids.home)?.cardId ?? null).toBeNull();
  });

  it('hard-deletes an account that never moved money', () => {
    const unused = S().addCard({ nickname: 'Unused', bankId: 'hnb', isCard: false, sortOrder: 0 } as never).id;
    S().deleteCard(unused);
    expect(S().cards.some((c) => c.id === unused)).toBe(false);
  });
});
