import { describe, expect, it } from 'vitest';
import { computeCategoryInsights, tidyName, type InsightTxn } from '~/features/budget/logic/categoryInsights';

const t = (id: string, period: string, day: number, amount: number, name = 'Keells'): InsightTxn => ({
  id,
  subcategoryId: 'groceries',
  period,
  name,
  amountMinor: amount,
  date: new Date(Number(period.slice(0, 4)), Number(period.slice(5)) - 1, day, 14, 0),
});

describe('computeCategoryInsights', () => {
  const txns = [
    t('a', '2026-09', 5, 10_000),
    t('b', '2026-10', 3, 20_000, 'Cargills'),
    t('c', '2026-10', 20, -5_000), // refund
    t('d', '2026-11', 2, 30_000),
    t('e', '2026-12', 1, 6_000),
  ];
  const now = new Date(2026, 11, 4, 9, 0);
  const res = computeCategoryInsights(txns, { income: false, currentPeriod: '2026-12', planMinor: 12_000, now });

  it('nets refunds into the month and averages only completed months', () => {
    expect(res.months.map((m) => [m.period, m.totalMinor])).toEqual([
      ['2026-12', 6_000],
      ['2026-11', 30_000],
      ['2026-10', 15_000],
      ['2026-09', 10_000],
    ]);
    expect(res.averageMinor).toBe(18_333);
    expect(res.averageOver).toBe(3);
    expect(res.currentVsAverage).toBeCloseTo(6_000 / 18_333 - 1);
  });

  it('finds the last, biggest and most frequent place', () => {
    expect(res.last?.txn.id).toBe('e');
    expect(res.last?.daysAgo).toBe(3);
    expect(res.biggest?.id).toBe('d');
    expect(res.topPlace).toEqual({ name: 'Keells', count: 3, totalMinor: 46_000 });
  });

  it('counts months over plan for spending and under plan for income', () => {
    expect(res.overPlanMonths).toBe(2);
    const inc = computeCategoryInsights(txns, { income: true, currentPeriod: '2026-12', planMinor: 12_000, now });
    expect(inc.overPlanMonths).toBe(2);
  });

  it('is empty-safe', () => {
    const empty = computeCategoryInsights([], { income: false, currentPeriod: '2026-12', planMinor: 0 });
    expect(empty).toMatchObject({ averageMinor: null, last: null, biggest: null, topPlace: null, current: null });
  });
});

describe('tidyName', () => {
  it('cleans bank SMS merchant names', () => {
    expect(tidyName('SPAR . .KELANIYA')).toBe('Spar Kelaniya');
    expect(tidyName('SPAR - -KELANIYA')).toBe('Spar Kelaniya');
    expect(tidyName('KEELLS SUPER ....')).toBe('Keells Super');
    expect(tidyName('TSC CHAINS PVT LTD')).toBe('TSC Chains PVT LTD');
    expect(tidyName('Electricity bill')).toBe('Electricity bill');
  });
});
