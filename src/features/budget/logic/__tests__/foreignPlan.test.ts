import { describe, expect, it } from 'vitest';
import {
  estimateHomeMinor,
  foreignLineRate,
  isDeclaredTwin,
  isForeignLine,
  staleForeignEstimates,
} from '~/features/budget/logic/foreignPlan';

const context = {
  homeCurrency: 'LKR',
  bankRatesByCurrency: {
    USD: [
      { bankName: 'DFCC Bank', ttBuying: 328.35, ttSelling: 337.85, at: '2026-11-30T00:00:00Z' },
      { bankName: 'Hatton National Bank', ttBuying: 329.15, ttSelling: 336.4, at: '2026-11-30T00:00:00Z' },
    ],
    AED: [{ bankName: 'Hatton National Bank', ttBuying: 88.96, ttSelling: 92.29, at: '2026-11-30T00:00:00Z' }],
    JPY: [{ bankName: 'DFCC Bank', ttBuying: 2.0357, ttSelling: 2.1157, at: '2026-11-30T00:00:00Z' }],
  },
  rates: { USD: 1, LKR: 1 / 328, GBP: 1.31 },
  savedUsdRate: 300,
};

describe('a line set in another currency', () => {
  it('converts USD at the paid-into bank’s TT buying rate', () => {
    const rate = foreignLineRate('USD', 'dfcc', context);
    expect(rate?.rate).toBe(328.35);
    expect(estimateHomeMinor(250000, rate)).toBe(82087500);
  });

  it('converts any currency at its own bank rate — AED averages the banks, JPY keeps 4 decimals', () => {
    expect(foreignLineRate('AED', 'dfcc', context)).toEqual({ rate: 88.96, source: 'average', banks: 1 });
    expect(foreignLineRate('JPY', 'dfcc', context)).toEqual({ rate: 2.0357, source: 'bank' });
  });

  it('a currency with no bank rows falls back to the market rate', () => {
    const rate = foreignLineRate('GBP', null, context);
    expect(rate?.source).toBe('market');
    expect(rate!.rate).toBeCloseTo(429.68, 1);
  });

  it('re-estimates only lines whose stored plan is stale', () => {
    const lines = [
      { id: 'salary', plannedMinor: 75000000, foreignAmountMinor: 250000, foreignCurrency: 'USD' },
      { id: 'fresh', plannedMinor: 82087500, foreignAmountMinor: 250000, foreignCurrency: 'USD' },
      { id: 'rent', plannedMinor: 3500000, foreignAmountMinor: null, foreignCurrency: null },
    ];
    expect(staleForeignEstimates(lines, () => 'dfcc', context)).toEqual([{ id: 'salary', plannedMinor: 82087500 }]);
  });

  it('leaves the last estimate alone when no rate exists', () => {
    const lines = [{ id: 'x', plannedMinor: 100, foreignAmountMinor: 500, foreignCurrency: 'XYZ' }];
    expect(staleForeignEstimates(lines, () => null, context)).toEqual([]);
  });

  it('is not foreign without both an amount and a currency', () => {
    expect(isForeignLine({ foreignAmountMinor: 500, foreignCurrency: null })).toBe(false);
    expect(isForeignLine({ foreignAmountMinor: 0, foreignCurrency: 'USD' })).toBe(false);
  });
});

describe('a board income line and its declared twin', () => {
  const declared = { name: 'Salary', amountMinor: 75000000, foreignAmount: 2500 };
  it('still pair once the line re-estimates at today’s rate', () => {
    expect(isDeclaredTwin({ name: 'Salary', plannedMinor: 82087500, foreignAmountMinor: 250000 }, declared)).toBe(true);
  });
  it('pair on name and home amount, as before', () => {
    expect(isDeclaredTwin({ name: ' salary ', plannedMinor: 75000000 }, declared)).toBe(true);
  });
  it('do not pair different incomes', () => {
    expect(isDeclaredTwin({ name: 'Bonus', plannedMinor: 75000000, foreignAmountMinor: 250000 }, declared)).toBe(false);
    expect(isDeclaredTwin({ name: 'Salary', plannedMinor: 82087500, foreignAmountMinor: 300000 }, declared)).toBe(false);
  });
});
