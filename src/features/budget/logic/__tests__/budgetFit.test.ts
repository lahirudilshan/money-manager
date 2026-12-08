import { describe, expect, it } from 'vitest';
import { budgetFit, niceBudget, type FitLine } from '../budgetFit';

const line = (plan: number, spends: Record<string, number>, over: Partial<FitLine> = {}): FitLine => ({
  id: 'g',
  name: 'Groceries',
  categoryName: 'Living',
  plannedMinor: plan * 100,
  createdPeriod: null,
  months: Object.entries(spends).map(([period, v]) => ({ period, totalMinor: v * 100 })),
  ...over,
});

describe('budgetFit', () => {
  it('raises a budget that went over every month to the rounded-up average', () => {
    const [f] = budgetFit([line(30_000, { '2026-09': 42_000, '2026-10': 45_000, '2026-11': 39_500 })], '2026-12');
    expect(f.kind).toBe('raise');
    expect(f.overMonths).toBe(3);
    expect(f.averageMinor).toBe(42_166_67);
    expect(f.suggestedMinor).toBe(43_000_00);
  });

  it('2 of 3 over counts, but not when last month was under', () => {
    expect(budgetFit([line(30_000, { '2026-09': 25_000, '2026-10': 40_000, '2026-11': 41_000 })], '2026-12')).toHaveLength(1);
    expect(budgetFit([line(30_000, { '2026-09': 40_000, '2026-10': 41_000, '2026-11': 25_000 })], '2026-12')).toHaveLength(0);
  });

  it('ignores the current month and noise under 5%', () => {
    expect(budgetFit([line(30_000, { '2026-09': 31_000, '2026-10': 31_000, '2026-11': 31_000, '2026-12': 90_000 })], '2026-12')).toHaveLength(0);
  });

  it('a line newer than two finished months is too young to judge', () => {
    expect(budgetFit([line(30_000, { '2026-11': 60_000 }, { createdPeriod: '2026-11' })], '2026-12')).toHaveLength(0);
  });

  it('a month with no spend counts as 0, not as missing', () => {
    // Over in Oct and Nov, nothing in Sep: still 2 of 3 with the latest over.
    const [f] = budgetFit([line(10_000, { '2026-10': 20_000, '2026-11': 20_000 })], '2026-12');
    expect(f.kind).toBe('raise');
    expect(f.averageMinor).toBe(13_333_33);
  });

  it('unplanned spending every month gets a budget suggestion', () => {
    const [f] = budgetFit([line(0, { '2026-09': 5_000, '2026-10': 6_000, '2026-11': 7_000 })], '2026-12');
    expect(f.kind).toBe('raise');
    expect(f.suggestedMinor).toBe(6_000_00);
  });

  it('lowers a budget used ≤70% for three months to the busiest month', () => {
    const [f] = budgetFit([line(50_000, { '2026-09': 20_000, '2026-10': 31_200, '2026-11': 25_000 })], '2026-12');
    expect(f.kind).toBe('lower');
    expect(f.suggestedMinor).toBe(32_000_00);
  });

  it('rounds to figures a person would type', () => {
    expect(niceBudget(1_234_00)).toBe(1_300_00);
    expect(niceBudget(12_340_00)).toBe(12_500_00);
    expect(niceBudget(123_400_00)).toBe(124_000_00);
    expect(niceBudget(212_000_00)).toBe(215_000_00);
  });
});
