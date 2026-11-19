import { describe, expect, it } from 'vitest';
import {
  allocateRepayment,
  repayableLoans,
  settlesDirection,
  suggestedRepayment,
  type RepayableLoanLike,
} from '~/features/buddyloans/logic/fromDraft';

const loan = (over: Partial<RepayableLoanLike> & { id: string }): RepayableLoanLike => ({
  personName: 'Nuwan',
  amountMinor: 540_000,
  direction: 'borrowed',
  status: 'outstanding',
  lentOn: new Date('2026-11-01'),
  ...over,
});

describe('settlesDirection', () => {
  it('money out pays back a borrowed loan, money in a lent one', () => {
    expect(settlesDirection('transfer_out')).toBe('borrowed');
    expect(settlesDirection('transfer_in')).toBe('lent');
    expect(settlesDirection('purchase')).toBeNull();
    expect(settlesDirection('atm')).toBeNull();
  });
});

describe('suggestedRepayment', () => {
  it('the shared-dinner case: 5,400 out against a 5,400 borrowed loan', () => {
    const hit = suggestedRepayment('transfer_out', 540_000, [loan({ id: 'a' })], []);
    expect(hit).toEqual({ personName: 'Nuwan', direction: 'borrowed', owedMinor: 540_000 });
  });

  it('never matches the wrong direction', () => {
    // Money OUT cannot be someone paying the user back.
    expect(
      suggestedRepayment('transfer_out', 540_000, [loan({ id: 'a', direction: 'lent' })], []),
    ).toBeNull();
    expect(suggestedRepayment('transfer_in', 540_000, [loan({ id: 'a' })], [])).toBeNull();
    expect(
      suggestedRepayment('transfer_in', 540_000, [loan({ id: 'a', direction: 'lent' })], []),
    ).not.toBeNull();
  });

  it('matches what is still OWED, after part repayments', () => {
    const loans = [loan({ id: 'a', amountMinor: 1_000_000 })];
    const paid = [{ loanId: 'a', amountMinor: 460_000 }];
    expect(suggestedRepayment('transfer_out', 540_000, loans, paid)?.personName).toBe('Nuwan');
    expect(suggestedRepayment('transfer_out', 1_000_000, loans, paid)).toBeNull();
  });

  it("matches a person's whole open balance across loans", () => {
    const loans = [
      loan({ id: 'a', amountMinor: 300_000 }),
      loan({ id: 'b', amountMinor: 240_000, lentOn: new Date('2026-11-05') }),
    ];
    expect(suggestedRepayment('transfer_out', 540_000, loans, [])?.owedMinor).toBe(540_000);
  });

  it('ignores settled and written-off loans', () => {
    expect(
      suggestedRepayment('transfer_out', 540_000, [loan({ id: 'a', status: 'paid' })], []),
    ).toBeNull();
    expect(
      suggestedRepayment('transfer_out', 540_000, [loan({ id: 'a', status: 'written_off' })], []),
    ).toBeNull();
  });

  it('stays silent when two people are owed the same figure', () => {
    const loans = [loan({ id: 'a' }), loan({ id: 'b', personName: 'Kasun' })];
    expect(suggestedRepayment('transfer_out', 540_000, loans, [])).toBeNull();
  });

  it('treats name case and spacing as one person', () => {
    const loans = [loan({ id: 'a', amountMinor: 200_000 }), loan({ id: 'b', personName: ' nuwan ', amountMinor: 340_000 })];
    expect(suggestedRepayment('transfer_out', 540_000, loans, [])?.owedMinor).toBe(540_000);
  });

  it('does not guess from a near amount, zero, or a purchase', () => {
    expect(suggestedRepayment('transfer_out', 539_999, [loan({ id: 'a' })], [])).toBeNull();
    expect(suggestedRepayment('transfer_out', 0, [loan({ id: 'a' })], [])).toBeNull();
    expect(suggestedRepayment('purchase', 540_000, [loan({ id: 'a' })], [])).toBeNull();
  });
});

describe('repayableLoans', () => {
  it('lists only that person, oldest first, with what is left', () => {
    const loans = [
      loan({ id: 'new', lentOn: new Date('2026-11-10') }),
      loan({ id: 'old', lentOn: new Date('2026-10-01') }),
      loan({ id: 'other', personName: 'Kasun' }),
    ];
    const open = repayableLoans('transfer_out', loans, [{ loanId: 'old', amountMinor: 40_000 }], 'NUWAN');
    expect(open.map((l) => [l.loanId, l.remainingMinor])).toEqual([
      ['old', 500_000],
      ['new', 540_000],
    ]);
  });

  it('drops a loan already fully repaid but not yet closed', () => {
    const open = repayableLoans('transfer_out', [loan({ id: 'a' })], [{ loanId: 'a', amountMinor: 540_000 }]);
    expect(open).toEqual([]);
  });
});

describe('allocateRepayment', () => {
  const open = repayableLoans('transfer_out', [
    loan({ id: 'old', amountMinor: 300_000, lentOn: new Date('2026-10-01') }),
    loan({ id: 'dinner', amountMinor: 540_000, lentOn: new Date('2026-11-10') }),
  ], []);

  it('an exact match takes the whole payment, not the oldest loan', () => {
    expect(allocateRepayment(540_000, open)).toEqual([{ loanId: 'dinner', amountMinor: 540_000 }]);
  });

  it('otherwise pays the oldest first and spills over', () => {
    expect(allocateRepayment(400_000, open)).toEqual([
      { loanId: 'old', amountMinor: 300_000 },
      { loanId: 'dinner', amountMinor: 100_000 },
    ]);
  });

  it('refuses more than is owed, and nothing at all', () => {
    expect(allocateRepayment(840_001, open)).toBeNull();
    expect(allocateRepayment(0, open)).toBeNull();
    expect(allocateRepayment(100, [])).toBeNull();
  });
});
