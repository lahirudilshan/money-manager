import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A salary or bill landing near a month boundary is filed against the month it
 * is FOR, while the account moves on the day the money moved.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let INBOX: string;
const S = () => store.useAppStore.getState();
const ids: Record<string, string> = {};
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const balance = (nickname: string) =>
  selectors.selectCardViews(S()).find((v) => v.card.nickname === nickname)!.balanceMinor;

function deliver(message: string) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, message + '\n');
  S().drainSmsInbox();
  S().pruneSmsQueue();
  S().loadSmsDrafts();
}
const draft = (fragment: string) => S().smsDrafts.find((d) => d.parsed.raw.includes(fragment))!;
// A dated bill's payment is either an entry or the month's paid state.
const periodsOf = (lineId: string) =>
  [
    ...new Set([
      ...S().history.transactions.filter((t) => t.subcategoryId === lineId && t.deletedAt == null).map((t) => t.period),
      ...S().history.states.filter((st) => st.subcategoryId === lineId && st.status === 'paid').map((st) => st.period),
    ]),
  ].sort();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-01T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-10');

  const createdAt = new Date('2026-09-01T08:00:00');
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt } as never);
  const income = S().addCategory({ name: 'Income', cardId: card('Online').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Salary', type: 'income', categoryId: income, plannedMinor: rs(300_000), frequency: 'monthly', dueDay: 25, fundsNextMonth: false } as never);
  ids.salary = S().subcategories.find((s) => s.name === 'Salary')!.id;
  const living = S().addCategory({ name: 'Living', cardId: card('Online').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Rent', categoryId: living, plannedMinor: rs(35_000), frequency: 'monthly', dueDay: 1 } as never);
  ids.rent = S().subcategories.find((s) => s.name === 'Rent')!.id;
  S().setAccountBalance(card('Online').id, rs(10_000));
});

describe('a late salary', () => {
  it('landing on 2 Nov is October’s while October has none', () => {
    vi.setSystemTime(new Date('2026-11-02T10:00:00'));
    deliver('LKR 300,000.00 credited to AC XXXXXXXX6796 on 02 Nov 2026 09:12 as Inward SWIFT Payment. Avl Bal 310,000.00 Call 94112448888 for info');
    S().confirmDraft(draft('300,000.00').id, { subcategoryId: ids.salary });
    expect(periodsOf(ids.salary)).toEqual(['2026-10']);
    // The account still moved on 2 Nov.
    expect(balance('Online')).toBe(rs(310_000));
  });

  it('November’s, on the 26th, is November’s', () => {
    vi.setSystemTime(new Date('2026-11-26T10:00:00'));
    deliver('LKR 300,000.00 credited to AC XXXXXXXX6796 on 26 Nov 2026 09:12 as Inward SWIFT Payment. Avl Bal 610,000.00 Call 94112448888 for info');
    S().confirmDraft(draft('26 Nov 2026').id, { subcategoryId: ids.salary });
    expect(periodsOf(ids.salary)).toEqual(['2026-10', '2026-11']);
    expect(balance('Online')).toBe(rs(610_000));
  });
});

describe('rent paid early', () => {
  it('due on the 1st, paid on 29 Nov, is December’s', () => {
    S().setPeriod('2026-11');
    vi.setSystemTime(new Date('2026-11-29T10:00:00'));
    deliver('LKR 35,000.00 debited from AC XXXXXXXX6796 on 29 Nov 2026 18:45 as CEFTS Outward Transfer. Avl Bal 575,000.00 Call 94112448888 for info');
    S().confirmDraft(draft('35,000.00').id, { subcategoryId: ids.rent });
    expect(periodsOf(ids.rent)).toContain('2026-12');
  });

  it('the user can keep it in the month it was paid', () => {
    vi.setSystemTime(new Date('2026-11-30T10:00:00'));
    deliver('LKR 1,000.00 debited from AC XXXXXXXX6796 on 30 Nov 2026 18:45 as CEFTS Outward Transfer. Avl Bal 574,000.00 Call 94112448888 for info');
    S().confirmDraft(draft('1,000.00').id, { subcategoryId: ids.rent, period: '2026-11' });
    expect(periodsOf(ids.rent)).toContain('2026-11');
  });
});

describe('a salary that funds next month', () => {
  it('lands on 26 Nov, and the user confirms it for December', () => {
    S().addSubcategory({
      name: 'Contract pay',
      type: 'income',
      categoryId: S().subcategories.find((s) => s.id === ids.salary)!.categoryId,
      plannedMinor: rs(123_456),
      frequency: 'monthly',
      dueDay: 25,
    } as never);
    const line = S().subcategories.find((s) => s.name === 'Contract pay')!.id;
    vi.setSystemTime(new Date('2026-11-26T10:00:00'));
    S().setPeriod('2026-12');
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(INBOX, 'LKR 123,456.00 credited to AC XXXXXXXX6796 on 26 Nov 2026 09:30 as Inward SWIFT Payment. Avl Bal 697,456.00 Call 94112448888 for info\n');
    S().syncSmsNow();
    const salaryDraft = draft('123,456.00');
    S().confirmDraft(salaryDraft.id, { subcategoryId: line, period: '2026-12' });
    expect(periodsOf(line)).toEqual(['2026-12']);
  });

  it('an amount that is merely close stays for the user to confirm', () => {
    S().addSubcategory({
      name: 'Side gig',
      type: 'income',
      categoryId: S().subcategories.find((s) => s.id === ids.salary)!.categoryId,
      plannedMinor: rs(50_000),
      frequency: 'monthly',
      dueDay: 25,
    } as never);
    vi.setSystemTime(new Date('2026-11-27T10:00:00'));
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(INBOX, 'LKR 50,400.00 credited to AC XXXXXXXX6796 on 27 Nov 2026 09:30 as CEFTS Inward Transfer. Avl Bal 747,856.00 Call 94112448888 for info\n');
    S().syncSmsNow();
    expect(S().smsDrafts.find((d) => d.parsed.raw.includes('50,400.00'))).toBeDefined();
  });
});
