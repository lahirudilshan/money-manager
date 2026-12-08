import './harness/nativeMocks';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Figures found disagreeing by the numbers audit (docs/qa.md #53–54), each
 * pinned to the real case that showed it.
 */
let store: typeof import('~/store/useAppStore');
const S = () => store.useAppStore.getState();

const LOAN_REPAYMENT =
  'Your A/C No: ********5584 is debited with LKR158,346.15 on 30 NOV 2026 ref: Loan Repayment. Your bal is LKR0.85. If unauthorized call 0112350035';

beforeAll(async () => {
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  S().refresh();
});

describe('an alert follows its account when the account number changes', () => {
  it('moves a stored balance to the account the message names now', async () => {
    S().addCard({ nickname: 'Salary', bankId: 'dfcc', isCard: false, sortOrder: 0, accountNumber: '102007415584' } as never);
    S().refresh();
    const salary = S().cards.find((c) => c.nickname === 'Salary')!;
    const { recordBalanceCheckpoints } = await import('~/store/smsSlice');
    const { parseSms } = await import('~/features/sms/logic/smsParser');
    recordBalanceCheckpoints(S, [{ raw: LOAN_REPAYMENT, sms: parseSms(LOAN_REPAYMENT)! }]);
    S().refresh();
    expect(S().history.checkpoints.filter((c) => c.source === 'sms').map((c) => c.cardId)).toEqual([salary.id]);

    // The user corrects Salary's number and adds the Loan account that really is …5584.
    S().updateCard(salary.id, { accountNumber: '102007417068', last4: '7068' } as never);
    S().addCard({ nickname: 'Loan', bankId: 'dfcc', isCard: false, sortOrder: 1, accountNumber: '102060635584' } as never);
    S().refresh();
    const loan = S().cards.find((c) => c.nickname === 'Loan')!;

    recordBalanceCheckpoints(S, [{ raw: LOAN_REPAYMENT, sms: parseSms(LOAN_REPAYMENT)! }]);
    S().refresh();
    const sms = S().history.checkpoints.filter((c) => c.source === 'sms');
    expect(sms).toHaveLength(1);
    expect(sms[0].cardId).toBe(loan.id);
  });
});

describe('the Income tab adds up to its total', () => {
  it('each declared income counts one figure, and the rows make the total', () => {
    const salary = S().cards.find((c) => c.nickname === 'Salary')!;
    S().addIncome({ name: 'Salary', amountMinor: 75_000_000, cardId: salary.id, foreignAmount: 2500, foreignRate: 300 } as never);
    S().refresh();
    const income = S().incomes[0];
    // No arrival yet: the row is the plan.
    const b = store.selectIncomeBreakdown(S());
    expect(b.declared.get(income.id)).toBe(75_000_000);
    expect(b.totalMinor).toBe(store.selectTotalIncome(S()));
  });
});
