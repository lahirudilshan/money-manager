import { describe, expect, it } from 'vitest';
import {
  AUTO_RECEIVE_CONFIDENCE,
  confidentIncomeArrival,
  planForwardRefile,
  scoreIncomeArrival,
  type IncomeArrivalInput,
} from '../incomeArrival';
import { fundsNextMonth, paymentMonth } from '../paymentMonth';

// The user's real line: Salary, USD 2,500 on the 25th, into DFCC (USD leg …7427).
const salary = {
  id: 'salary',
  type: 'income' as const,
  frequency: 'monthly',
  dueDay: 25,
  fundsNextMonth: null,
  plannedMinor: 82_087_500,
  foreignAmountMinor: 250_000,
  foreignCurrency: 'USD',
};

function input(over: Partial<IncomeArrivalInput> = {}): IncomeArrivalInput {
  return {
    sms: { direction: 'credit', amountMinor: 250_000, currency: 'USD', occurredAt: new Date(2026, 10, 26, 23, 59) },
    homeAmountMinor: 82_037_500,
    homeCurrency: 'LKR',
    line: salary,
    ownAccount: true,
    paidPeriods: new Set(),
    pastAmounts: [],
    ...over,
  };
}

describe('fundsNextMonth', () => {
  it('defaults on for a monthly income arriving late in the month', () => {
    expect(fundsNextMonth(salary)).toBe(true);
    expect(fundsNextMonth({ ...salary, dueDay: 5 })).toBe(false);
  });
  it('respects the explicit choice and ignores spend lines', () => {
    expect(fundsNextMonth({ ...salary, fundsNextMonth: false })).toBe(false);
    expect(fundsNextMonth({ ...salary, dueDay: 5, fundsNextMonth: true })).toBe(true);
    expect(fundsNextMonth({ ...salary, type: 'expense' })).toBe(false);
  });
});

describe('paymentMonth with fundsNextMonth', () => {
  it('files the 26 Nov salary as December', () => {
    const m = paymentMonth({
      occurredAt: new Date(2026, 10, 26),
      frequency: 'monthly',
      dueDay: 25,
      paidPeriods: new Set(),
      fundsNextMonth: true,
    });
    expect(m.period).toBe('2026-12');
    expect(m.timing).toBe('on_time');
  });
  it('a salary landing on 3 Dec is still December when December is open', () => {
    const m = paymentMonth({
      occurredAt: new Date(2026, 11, 3),
      frequency: 'monthly',
      dueDay: 25,
      paidPeriods: new Set(),
      fundsNextMonth: true,
    });
    expect(m.period).toBe('2026-12');
    expect(m.timing).toBe('late');
  });
});

describe('scoreIncomeArrival', () => {
  it('is sure of the real SWIFT credit: exact USD, own account, a day after payday', () => {
    const r = scoreIncomeArrival(input());
    expect(r.confidence).toBeGreaterThanOrEqual(AUTO_RECEIVE_CONFIDENCE);
    expect(r.period).toBe('2026-12');
  });

  it('is NOT sure without the account', () => {
    expect(scoreIncomeArrival(input({ ownAccount: false })).confidence).toBeLessThan(AUTO_RECEIVE_CONFIDENCE);
  });

  it('is NOT sure of a nearby amount alone', () => {
    const r = scoreIncomeArrival(
      input({ sms: { direction: 'credit', amountMinor: 82_100_000, currency: 'LKR', occurredAt: new Date(2026, 10, 26) }, homeAmountMinor: 82_100_000 }),
    );
    expect(r.confidence).toBeLessThan(AUTO_RECEIVE_CONFIDENCE);
  });

  it('rejects a debit, a different amount, a paid month, or a date far from payday', () => {
    expect(scoreIncomeArrival(input({ sms: { ...input().sms, direction: 'debit' } })).confidence).toBe(0);
    expect(scoreIncomeArrival(input({ sms: { ...input().sms, amountMinor: 120_000 }, homeAmountMinor: 39_000_000 })).confidence).toBe(0);
    expect(scoreIncomeArrival(input({ paidPeriods: new Set(['2026-12', '2026-11', '2027-01']) })).confidence).toBe(0);
    expect(scoreIncomeArrival(input({ sms: { ...input().sms, occurredAt: new Date(2026, 10, 8) } })).confidence).toBe(0);
  });

  it('a credit sure for two lines is left to the user', () => {
    const a = { lineId: 'a', ...scoreIncomeArrival(input()) };
    const b = { lineId: 'b', ...scoreIncomeArrival(input()) };
    expect(confidentIncomeArrival([a])?.lineId).toBe('a');
    expect(confidentIncomeArrival([a, b])).toBeNull();
  });
});

describe('planForwardRefile', () => {
  it('moves the November-filed 26 Nov salary to December, leaves interest alone', () => {
    const interest = { ...salary, id: 'interest', dueDay: 1, foreignAmountMinor: null, foreignCurrency: null, plannedMinor: 0 };
    const moves = planForwardRefile(
      [salary, interest],
      [
        { id: 't1', subcategoryId: 'salary', period: '2026-11', amountMinor: 82_037_500, date: new Date(2026, 10, 26, 23, 59) },
        { id: 't2', subcategoryId: 'interest', period: '2026-11', amountMinor: 212_313, date: new Date(2026, 10, 27) },
      ],
    );
    expect(moves).toEqual([{ txnId: 't1', period: '2026-12' }]);
  });
});
