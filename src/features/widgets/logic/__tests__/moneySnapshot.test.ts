import { describe, expect, it } from 'vitest';
import { buildMoneySnapshot, type MoneyInputs } from '~/features/widgets/logic/moneySnapshot';

const view = (paid: number, count: number, incomeOnly = false) =>
  ({ isIncomeOnly: incomeOnly, summary: { counts: { paid, pending: count - paid, transferred: 0 }, subcategoryCount: count } }) as never;

const base: MoneyInputs = {
  now: 5,
  monthLabel: 'December 2026',
  health: 'healthy',
  healthLabel: 'On track',
  disposableMinor: 4_825_000,
  incomeMinor: 42_000_000,
  totals: { plannedMinor: 1_000_000, paidMinor: 250_000, outstandingMinor: 750_000, fundedMinor: 0, categoryCount: 2, settledCategoryCount: 0, fullyFundedCategoryCount: 0 },
  views: [view(2, 5), view(1, 3), view(1, 1, true)],
  reminders: [
    {
      subcategory: { id: 'elec', name: 'Electricity' },
      categoryColor: '#D97706',
      card: undefined,
      amountMinor: 907_200,
      dueDate: new Date(2026, 11, 2),
      daysUntil: -1,
    } as never,
  ],
  cardViews: [
    { card: { id: 'a', kind: 'bank', bankName: 'HNB', nickname: 'Salary', color: '#2563EB', currency: null }, balanceMinor: -5000, committedMinor: 0, shortMinor: 120_000 } as never,
    { card: { id: 'g', kind: 'goal', bankName: null, nickname: 'Trip', color: '#7C3AED', currency: null }, balanceMinor: 1, committedMinor: 0, shortMinor: 0 } as never,
  ],
  homeCurrency: 'LKR',
  reviewCount: 3,
};

describe('buildMoneySnapshot', () => {
  it('counts bills outside income-only categories and grades the month', () => {
    const snap = buildMoneySnapshot(base);
    expect(snap.billsPaid).toBe(3);
    expect(snap.billsTotal).toBe(8);
    expect(snap.paidRatio).toBeCloseTo(0.25);
    expect(snap.health).toBe('On track');
    expect(snap.leftNegative).toBe(false);
    expect(snap.reviewCount).toBe(3);
  });

  it('marks a late bill overdue and leaves goals out of accounts', () => {
    const snap = buildMoneySnapshot(base);
    expect(snap.bills[0]).toMatchObject({ id: 'elec', urgency: 'overdue', daysUntil: -1 });
    expect(snap.accounts.map((a) => a.id)).toEqual(['a']);
    expect(snap.accounts[0].negative).toBe(true);
    expect(snap.accounts[0].short).not.toBe('');
    expect(snap.accounts[0].committed).toBe('');
  });

  it('no income yet: no health word', () => {
    expect(buildMoneySnapshot({ ...base, health: 'unknown' }).health).toBe('');
  });
});
