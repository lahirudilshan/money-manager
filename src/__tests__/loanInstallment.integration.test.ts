import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * DFCC takes one installment in two real deductions — what the account held,
 * then the rest when money arrived. Both are shown, at their own amounts, on
 * the loan; together they pay it.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let INBOX: string;
const S = () => store.useAppStore.getState();
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;

function deliver(...messages: string[]) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, messages.join('\n---\n') + '\n');
  S().drainSmsInbox();
  S().pruneSmsQueue();
  S().loadSmsDrafts();
}

const FIRST = 'Your A/C No: ********5584 is debited with LKR0.62 on 30 NOV 2026 ref: Loan Repayment. Your bal is LKR-158,346.15. If unauthorized call 0112350035';
const SECOND = 'Your A/C No: ********5584 is debited with LKR158,346.15 on 30 NOV 2026 ref: Loan Repayment. Your bal is LKR0.85. If unauthorized call 0112350035';

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-11');
  S().addCard({ nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false, accountNumber: '102060635584', last4: '5584', sortOrder: 0, createdAt: new Date('2026-11-01') } as never);
  const debt = S().addCategory({ name: 'Debt', cardId: card('Salary').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'DFCC Personal loan', categoryId: debt, plannedMinor: rs(158_346.77), frequency: 'monthly', dueDay: 30 } as never);
});

describe('one loan installment, two deductions', () => {
  it('shows BOTH, each at the amount the bank took, both on the loan', () => {
    S().setAccountBalance(card('Salary').id, rs(0.62));
    deliver(FIRST, SECOND);
    const loans = S().smsDrafts.filter((d) => d.parsed.kind === 'loan_payment');
    expect(loans.map((d) => d.amountMinor).sort((a, b) => a - b)).toEqual([62, rs(158_346.15)]);
    const line = S().subcategories.find((s) => s.name === 'DFCC Personal loan')!;
    expect(loans.every((d) => d.subcategoryId === line.id)).toBe(true);
  });

  it('confirming both pays the installment in full, in November', () => {
    const line = S().subcategories.find((s) => s.name === 'DFCC Personal loan')!;
    for (const d of S().smsDrafts.filter((x) => x.parsed.kind === 'loan_payment')) {
      S().confirmDraft(d.id, { subcategoryId: line.id });
    }
    const view = store.selectCategoryViews(S()).flatMap((v) => v.subcategories).find((l) => l.id === line.id)!;
    expect(view.actualMinor).toBe(rs(158_346.77));
    expect(view.status).toBe('paid');
    // The account lost exactly what the bank took: 0.62 held, 158,346.77 out.
    expect(store.selectCardViews(S()).find((v) => v.card.nickname === 'Salary')!.balanceMinor).toBe(rs(0.62) - rs(158_346.77));
  });
});
