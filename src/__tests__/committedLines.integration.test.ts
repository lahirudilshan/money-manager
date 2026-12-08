import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * "Need LKR 9,605 more · To pay from here: LKR 14,857" — the account screen
 * now says WHAT the 14,857 is. Every line behind the figure is listed, and the
 * list adds up to the figure exactly, whatever mix of bills, budgets, paid,
 * one-off, income and overridden lines the account carries.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
const S = () => store.useAppStore.getState();
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const view = (nickname: string) => store.selectCardViews(S()).find((v) => v.card.nickname === nickname)!;
const sub = (name: string) => S().subcategories.find((s) => s.name === name)!;
const names = (nickname: string) => view(nickname).committedLines.map((l) => l.name);
const sum = (nickname: string) => view(nickname).committedLines.reduce((t, l) => t + l.amountMinor, 0);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  S().refresh();
  S().setPeriod('2026-11');
  const createdAt = new Date('2026-11-01T08:00:00');
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt } as never);
  S().addCard({ nickname: 'Household', bankId: 'boc', bankName: 'Bank of Ceylon', isCard: false, accountNumber: '0001234567', last4: '4567', sortOrder: 1, createdAt } as never);

  const living = S().addCategory({ name: 'Living', cardId: card('Online').id, icon: 'albums-outline', dueDay: 5 } as never).id;
  S().addSubcategory({ name: 'Rent', categoryId: living, plannedMinor: rs(35_000), frequency: 'monthly', dueDay: 30 } as never);
  // No due day of its own — falls back to the category's.
  S().addSubcategory({ name: 'Internet', categoryId: living, plannedMinor: rs(4_000), frequency: 'monthly' } as never);
  S().addSubcategory({ name: 'Groceries', categoryId: living, plannedMinor: rs(20_000), frequency: 'ongoing' } as never);
  S().addSubcategory({ name: 'Phone', categoryId: living, plannedMinor: rs(1_500), frequency: 'monthly', dueDay: 2 } as never);
  // A one-off in another month owes nothing now; one in this month does.
  S().addSubcategory({ name: 'Old repair', categoryId: living, plannedMinor: rs(9_000), frequency: 'one_time', onceInPeriod: '2026-09' } as never);
  S().addSubcategory({ name: 'New tyre', categoryId: living, plannedMinor: rs(12_000), frequency: 'one_time', onceInPeriod: '2026-11' } as never);
  // Paid from a different account than its category's.
  S().addSubcategory({ name: 'Water', categoryId: living, plannedMinor: rs(2_500), frequency: 'monthly', dueDay: 12, cardId: card('Household').id } as never);
  // Money in is not a bill.
  S().addSubcategory({ name: 'Side income', categoryId: living, plannedMinor: rs(50_000), frequency: 'monthly', type: 'income' } as never);

  S().setAccountBalance(card('Online').id, rs(10_000));
  S().setAccountBalance(card('Household').id, rs(1_000));
});

describe('what "still to pay from here" is made of', () => {
  it('lists each unpaid bill, the budget remainder and this month’s one-off — largest first', () => {
    expect(names('Online')).toEqual(['Rent', 'Groceries', 'New tyre', 'Internet', 'Phone']);
    const amounts = view('Online').committedLines.map((l) => l.amountMinor);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
  });

  it('adds up to the figure on screen, and the shortfall follows from it', () => {
    expect(sum('Online')).toBe(view('Online').committedMinor);
    expect(view('Online').committedMinor).toBe(rs(35_000 + 20_000 + 12_000 + 4_000 + 1_500));
    expect(view('Online').shortMinor).toBe(view('Online').committedMinor - rs(10_000));
  });

  it('says when each bill is due, and marks a budget as what is left of it', () => {
    const line = (n: string) => view('Online').committedLines.find((l) => l.name === n)!;
    expect(line('Rent')).toMatchObject({ dueDay: 30, ongoing: false, categoryName: 'Living', subcategoryId: sub('Rent').id });
    expect(line('Internet').dueDay).toBe(5);
    expect(line('Groceries')).toMatchObject({ ongoing: true, dueDay: null });
  });

  it('a line paid from another account is listed there, not under its category’s account', () => {
    expect(names('Online')).not.toContain('Water');
    expect(names('Household')).toEqual(['Water']);
    expect(view('Household').shortMinor).toBe(rs(1_500));
  });

  it('a paid bill drops out, and the sum still matches', () => {
    S().addTransaction({ subcategoryId: sub('Phone').id, name: 'Phone', amountMinor: rs(1_500), date: new Date('2026-11-02T09:00:00'), cardId: card('Online').id });
    expect(names('Online')).not.toContain('Phone');
    expect(sum('Online')).toBe(view('Online').committedMinor);
  });

  it('spending on a budget shrinks its row to what is left; overspending removes it', () => {
    S().addTransaction({ subcategoryId: sub('Groceries').id, name: 'Keells', amountMinor: rs(8_000), date: new Date('2026-11-05T18:00:00'), cardId: card('Online').id, keepOthers: true });
    expect(view('Online').committedLines.find((l) => l.name === 'Groceries')!.amountMinor).toBe(rs(12_000));
    S().addTransaction({ subcategoryId: sub('Groceries').id, name: 'Cargills', amountMinor: rs(15_000), date: new Date('2026-11-08T18:00:00'), cardId: card('Online').id, keepOthers: true });
    expect(names('Online')).not.toContain('Groceries');
    expect(sum('Online')).toBe(view('Online').committedMinor);
  });

  it('nothing left to pay means an empty list and no shortfall', () => {
    for (const n of ['Rent', 'New tyre', 'Internet']) {
      S().addTransaction({ subcategoryId: sub(n).id, name: n, amountMinor: sub(n).plannedMinor, date: new Date('2026-11-09T09:00:00'), cardId: card('Online').id, period: '2026-11', monthChecked: true });
    }
    expect(view('Online').committedLines).toEqual([]);
    expect(view('Online').committedMinor).toBe(0);
    expect(view('Online').shortMinor).toBe(0);
  });
});
