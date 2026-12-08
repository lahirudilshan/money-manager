import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The user's real USD salary: $2,500 by SWIFT into DFCC's USD leg (••7427).
 * Month M's salary is paid around the 25th–30th of M and is SPENT in M+1.
 * June's came late, on 1 Jul; July's came on 31 Jul. Each must tick the
 * budget month it funds (June's → July, July's → August) — never two in one
 * month and never a month left showing "not received".
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let INBOX: string;
const S = () => store.useAppStore.getState();
let salary = '';

function deliverAndSync(message: string) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, message + '\n');
  S().syncSmsNow();
}
const draft = (fragment: string) => S().smsDrafts.find((d) => d.parsed.raw.includes(fragment));
const periodsOf = (lineId: string) =>
  [
    ...new Set([
      ...S().history.transactions.filter((t) => t.subcategoryId === lineId && t.deletedAt == null).map((t) => t.period),
      ...S().history.states.filter((st) => st.subcategoryId === lineId && st.status === 'paid').map((st) => st.period),
    ]),
  ].sort();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-06');

  S().addCard({
    nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false,
    accountNumber: '102060635584', last4: '5584',
    foreignAccountNumber: '102007417427', foreignCurrency: 'USD', foreignLast4: '7427',
    sortOrder: 0, createdAt: new Date('2026-05-01T08:00:00'),
  } as never);
  const cardId = S().cards.find((c) => c.nickname === 'Salary')!.id;
  const income = S().addCategory({ name: 'Income', cardId, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({
    name: 'Salary', type: 'income', categoryId: income, plannedMinor: rs(821_250),
    frequency: 'monthly', dueDay: 25, foreignAmountMinor: 250_000, foreignCurrency: 'USD',
  } as never);
  salary = S().subcategories.find((s) => s.name === 'Salary')!.id;
});

describe('USD salary landing late, then early', () => {
  it('1 Jul is JUNE’s salary, late — it funds July', () => {
    vi.setSystemTime(new Date('2026-07-01T10:00:00'));
    deliverAndSync('Your A/C No: ********7427 is credited with USD2,500.00 on 01 JUL 2026 ref: Inward SWIFT Payment. Your bal is USD2,500.00. If unauthorized call 0112350035');
    // The suggested month is kept, but the salary still needs confirmation.
    const lateSalary = draft('01 JUL 2026');
    expect(lateSalary).toBeDefined();
    S().confirmDraft(lateSalary!.id, { subcategoryId: salary, period: '2026-07' });
    expect(periodsOf(salary)).toEqual(['2026-07']);
  });

  it('31 Jul is JULY’s salary — it funds August, not a second July', () => {
    vi.setSystemTime(new Date('2026-07-31T10:00:00'));
    deliverAndSync('Your A/C No: ********7427 is credited with USD2,500.00 on 31 JUL 2026 ref: Inward SWIFT Payment. Your bal is USD5,002.26. If unauthorized call 0112350035');
    const onTimeSalary = draft('31 JUL 2026');
    expect(onTimeSalary).toBeDefined();
    S().confirmDraft(onTimeSalary!.id, { subcategoryId: salary, period: '2026-08' });
    expect(periodsOf(salary)).toEqual(['2026-07', '2026-08']);
  });
});
