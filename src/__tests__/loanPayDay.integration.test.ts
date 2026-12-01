import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A loan's pay day — the 30th, the 1st — is set in the loan form, lands on its
 * board line's due day, and can be changed later.
 */

let store: typeof import('~/store/useAppStore');
let form: typeof import('~/features/loans/logic/loanDraft');
const S = () => store.useAppStore.getState();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-31T09:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  form = await import('~/features/loans/logic/loanDraft');
  S().refresh();
});

const lineOf = (loanId: string) => S().subcategories.find((s) => s.loanId === loanId)!;

describe('loan pay day', () => {
  it('a new loan paid on the 30th puts its line on the 30th', () => {
    const draft = { ...form.emptyLoanDraft, name: 'DFCC Personal loan', amount: '1,000,000', rate: '12', paidInstallments: '1', payDay: 30 };
    S().addLoan(form.loanDraftToInput(draft, '#000'), draft.payDay);
    const loan = S().loans.find((l) => l.name === 'DFCC Personal loan')!;
    expect(lineOf(loan.id).dueDay).toBe(30);
    // On 31 Mar, one installment back is FEBRUARY (not an overflowed March),
    // and the 30th clamps to February's last day.
    const start = new Date(loan.startDate);
    expect([start.getFullYear(), start.getMonth() + 1, start.getDate()]).toEqual([2026, 2, 28]);
  });

  it('editing it to the 1st moves the line to the 1st', () => {
    const loan = S().loans.find((l) => l.name === 'DFCC Personal loan')!;
    const draft = form.loanDraftFrom({ ...loan, paidInstallments: 1 }, lineOf(loan.id).dueDay);
    expect(draft.payDay).toBe(30);
    S().updateLoan(loan.id, form.loanDraftToInput({ ...draft, payDay: 1 }, '#000'), 1);
    expect(lineOf(loan.id).dueDay).toBe(1);
  });
});
