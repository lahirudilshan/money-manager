import { describe, expect, it } from 'vitest';
import { loanHistory, personLedger, type HistoryLoan } from '../history';

const loan: HistoryLoan = {
  amountMinor: 10_000_00,
  direction: 'lent',
  lentOn: new Date(2026, 9, 1),
  dueOn: new Date(2026, 11, 31),
  status: 'outstanding',
  closedOn: null,
  method: 'cash',
  note: null,
  imageUri: null,
};

const rep = (id: string, amount: number, on: Date) => ({ id, amountMinor: amount, paidOn: on, note: null, imageUri: null });

describe('loanHistory', () => {
  it('orders repayments oldest first with a running balance and ends on the due date', () => {
    const events = loanHistory(loan, [rep('b', 3_000_00, new Date(2026, 10, 1)), rep('a', 2_000_00, new Date(2026, 9, 11))]);
    expect(events.map((e) => e.kind)).toEqual(['start', 'repayment', 'repayment', 'due']);
    const [, first, second, due] = events;
    expect(first).toMatchObject({ id: 'a', number: 1, balanceAfter: 8_000_00, daysIn: 10 });
    expect(second).toMatchObject({ id: 'b', number: 2, balanceAfter: 5_000_00, daysIn: 31 });
    expect(due).toMatchObject({ balanceAfter: 5_000_00 });
  });

  it('a loan with no date and no repayments is just its start', () => {
    expect(loanHistory({ ...loan, dueOn: null }, []).map((e) => e.kind)).toEqual(['start']);
  });

  it('a written-off loan ends on what was lost, with no due marker', () => {
    const closedOn = new Date(2026, 10, 15);
    const events = loanHistory({ ...loan, status: 'written_off', closedOn }, [rep('a', 4_000_00, new Date(2026, 9, 5))]);
    expect(events.at(-1)).toMatchObject({ kind: 'closed', status: 'written_off', amountMinor: 6_000_00, daysIn: 45 });
  });

  it('settled by repayments leaves nothing on the closing step', () => {
    const events = loanHistory({ ...loan, status: 'paid', closedOn: new Date(2026, 9, 20) }, [rep('a', 10_000_00, new Date(2026, 9, 20))]);
    expect(events.at(-1)).toMatchObject({ kind: 'closed', status: 'paid', amountMinor: 0 });
  });
});

describe('personLedger', () => {
  const mk = (id: string, name: string, amount: number, direction: 'lent' | 'borrowed', status: 'outstanding' | 'paid' | 'written_off', day: number) => ({
    id, personName: name, amountMinor: amount, direction, status, lentOn: new Date(2026, 8, day),
  });
  const loans = [
    mk('a', 'Kavindu', 1_000, 'lent', 'outstanding', 11),
    mk('b', ' kavindu ', 3_500, 'lent', 'outstanding', 20),
    mk('c', 'Kavindu', 5_400, 'borrowed', 'paid', 25),
    mk('d', 'Kavindu', 2_000, 'borrowed', 'outstanding', 26),
    mk('x', 'Mudith', 15_000, 'lent', 'outstanding', 1),
  ];

  it('collects one person newest first and nets open money both ways', () => {
    const ledger = personLedger(loans, [{ loanId: 'b', amountMinor: 500 }, { loanId: 'c', amountMinor: 5_400 }], 'Kavindu');
    expect(ledger.lines.map((l) => l.loan.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(ledger.lines.find((l) => l.loan.id === 'b')).toMatchObject({ backMinor: 500, leftMinor: 3_000 });
    expect(ledger).toMatchObject({ gaveMinor: 4_500, tookMinor: 7_400, openCount: 3, netMinor: 1_000 + 3_000 - 2_000 });
  });

  it('closed loans leave nothing owed', () => {
    const ledger = personLedger([mk('w', 'Aiya', 10_000, 'lent', 'written_off', 1)], [], 'Aiya');
    expect(ledger).toMatchObject({ netMinor: 0, openCount: 0 });
    expect(ledger.lines[0].leftMinor).toBe(0);
  });
});
