import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/** A loan's "paid" count follows the installments actually paid on the board. */

let store: typeof import('~/store/useAppStore');
const S = () => store.useAppStore.getState();
const view = () => store.selectLoanViews(S())[0];
const line = () => S().subcategories.find((s) => s.loanId === view().loan.id)!;
/** What the loan form saves: the start back-dated by the paid count (see LoanForm). */
const input = (name: string, paid: number) => {
  const start = new Date();
  start.setMonth(start.getMonth() - paid);
  return { name, kind: 'personal', bankId: 'dfcc', principalMinor: 720_000_000, annualRatePct: 11.5, interestMethod: 'emi', termMonths: 60, startDate: start, paidInstallments: paid, color: '#B7791F', isActive: true } as never;
};
const payMonth = (period: string) => {
  S().setPeriod(period);
  S().setStatus(line().id, 'paid');
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-30T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  S().refresh();
  S().setPeriod('2026-08');
  S().addLoan(input('DFCC Personal loan', 8));
});

describe('installments paid', () => {
  it('starts at what was typed', () => {
    expect(view().paidCount).toBe(8);
  });

  it('counts every month paid on the board since', () => {
    payMonth('2026-08');
    payMonth('2026-09');
    payMonth('2026-10');
    expect(view().paidCount).toBe(11);
  });

  it('saving the loan again (any edit) keeps the count, never doubles it', () => {
    vi.setSystemTime(new Date('2026-11-05T08:00:00'));
    const v = view();
    // The form is seeded with the CURRENT count (loans screen), then saved.
    S().updateLoan(v.loan.id, input('DFCC loan', v.paidCount));
    expect(view().paidCount).toBe(11);
    payMonth('2026-11');
    expect(view().paidCount).toBe(12);
  });
});
