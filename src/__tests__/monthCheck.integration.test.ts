import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * An early or late payment is filed where the guess puts it AND asked about in
 * NEEDS YOU. Keeping it clears the question; moving it changes only the month
 * it counts for — never the balance, never a payment lost or counted twice.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let mc: typeof import('~/features/budget/logic/monthCheck');
let planning: typeof import('~/features/budget/logic/planning');
let INBOX: string;
const S = () => store.useAppStore.getState();
const ids: Record<string, string> = {};
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const balance = (nickname: string) =>
  selectors.selectCardViews(S()).find((v) => v.card.nickname === nickname)!.balanceMinor;
const questions = () => mc.monthQuestions(S().history.transactions, S().subcategories);
/** What the board counts for a line in a month — entries, else the ticked figure. */
const counted = (lineId: string, period: string) => {
  const entries = S()
    .history.transactions.filter((t) => t.subcategoryId === lineId && t.period === period && t.deletedAt == null)
    .reduce((sum, t) => sum + t.amountMinor, 0);
  const st = S().history.states.find((s) => s.subcategoryId === lineId && s.period === period);
  return planning.billActual(entries, st?.status === 'paid' ? st.actualMinor : null) ?? 0;
};

function deliver(message: string) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, message + '\n');
  S().drainSmsInbox();
  S().pruneSmsQueue();
  S().loadSmsDrafts();
}
const draft = (fragment: string) => S().smsDrafts.find((d) => d.parsed.raw.includes(fragment))!;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  mc = await import('~/features/budget/logic/monthCheck');
  planning = await import('~/features/budget/logic/planning');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-06');

  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt: new Date('2026-05-01T08:00:00') } as never);
  const income = S().addCategory({ name: 'Income', cardId: card('Online').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  // Due the 25th → funds next month (June's salary is spent in July).
  S().addSubcategory({ name: 'Salary', type: 'income', categoryId: income, plannedMinor: rs(300_000), frequency: 'monthly', dueDay: 25 } as never);
  ids.salary = S().subcategories.find((s) => s.name === 'Salary')!.id;
  const living = S().addCategory({ name: 'Living', cardId: card('Online').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Rent', categoryId: living, plannedMinor: rs(35_000), frequency: 'monthly', dueDay: 1 } as never);
  ids.rent = S().subcategories.find((s) => s.name === 'Rent')!.id;
  S().setAccountBalance(card('Online').id, rs(10_000));
});

describe('a late salary is asked about', () => {
  it('1 Jul: auto-ticked for July AND asked — June’s salary, a little late', () => {
    vi.setSystemTime(new Date('2026-07-01T10:00:00'));
    S().setPeriod('2026-07');
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(INBOX, 'LKR 300,000.00 credited to AC XXXXXXXX6796 on 01 Jul 2026 09:12 as Inward SWIFT Payment. Avl Bal 310,000.00 Call 94112448888 for info\n');
    S().syncSmsNow();
    expect(S().smsDrafts).toHaveLength(0);
    expect(counted(ids.salary, '2026-07')).toBe(rs(300_000));
    const q = questions();
    expect(q).toHaveLength(1);
    expect(q[0].timing).toBe('late');
    expect(q[0].period).toBe('2026-07');
    expect(q[0].choices.map((c) => c.period)).toEqual(['2026-06', '2026-07', '2026-08']);
    expect(q[0].explanation).toMatch(/June's salary, a little late\. July 2026 is spent from it/);
  });

  it('"Yes, count it for July" clears the question and changes nothing else', () => {
    const before = balance('Online');
    S().settleMonthCheck(questions()[0].transactionId, '2026-07');
    expect(questions()).toHaveLength(0);
    expect(counted(ids.salary, '2026-07')).toBe(rs(300_000));
    expect(balance('Online')).toBe(before);
  });

  it('31 Jul (July’s salary, on time) is not asked about', () => {
    vi.setSystemTime(new Date('2026-07-31T10:00:00'));
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(INBOX, 'LKR 300,000.00 credited to AC XXXXXXXX6796 on 31 Jul 2026 09:12 as Inward SWIFT Payment. Avl Bal 610,000.00 Call 94112448888 for info\n');
    S().syncSmsNow();
    expect(counted(ids.salary, '2026-08')).toBe(rs(300_000));
    expect(questions()).toHaveLength(0);
  });
});

describe('rent paid early, moved back by the user', () => {
  it('29 Jul: filed for August and asked', () => {
    vi.setSystemTime(new Date('2026-07-29T18:00:00'));
    deliver('LKR 35,000.00 debited from AC XXXXXXXX6796 on 29 Jul 2026 18:45 as CEFTS Outward Transfer. Avl Bal 575,000.00 Call 94112448888 for info');
    S().confirmDraft(draft('35,000.00').id, { subcategoryId: ids.rent });
    expect(counted(ids.rent, '2026-08')).toBe(rs(35_000));
    const q = questions();
    expect(q).toHaveLength(1);
    expect(q[0].timing).toBe('early');
  });

  it('July already ticked with a typed figure: moving it there keeps BOTH, once each', () => {
    // The user had ticked July's rent by hand (no SMS) earlier.
    S().logTransaction(ids.rent, { status: 'paid', actualMinor: rs(35_000), date: new Date('2026-07-02T09:00:00') });
    expect(counted(ids.rent, '2026-07')).toBe(rs(35_000));
    const before = balance('Online');

    S().settleMonthCheck(questions()[0].transactionId, '2026-07');

    expect(questions()).toHaveLength(0);
    expect(counted(ids.rent, '2026-07')).toBe(rs(70_000));
    expect(counted(ids.rent, '2026-08')).toBe(0);
    // Moving the month moves no money.
    expect(balance('Online')).toBe(before);
  });
});

describe('a month the user picked on the confirm screen', () => {
  it('is not asked again', () => {
    vi.setSystemTime(new Date('2026-08-29T18:00:00'));
    deliver('LKR 35,000.00 debited from AC XXXXXXXX6796 on 29 Aug 2026 18:45 as CEFTS Outward Transfer. Avl Bal 540,000.00 Call 94112448888 for info');
    S().confirmDraft(draft('29 Aug 2026').id, { subcategoryId: ids.rent, period: '2026-09', monthChecked: true });
    expect(counted(ids.rent, '2026-09')).toBe(rs(35_000));
    expect(questions()).toHaveLength(0);
  });
});
