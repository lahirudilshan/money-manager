import { describe, expect, it } from 'vitest';
import { monthInsights, type InsightLine } from '../monthInsights';

const line = (over: Partial<InsightLine>): InsightLine => ({
  id: over.name ?? 'x',
  name: 'x',
  categoryName: 'Living',
  plannedMinor: 0,
  actualMinor: 0,
  status: 'pending',
  type: 'expense',
  frequency: 'monthly',
  ...over,
});

describe('monthInsights', () => {
  const today = new Date(2026, 11, 4); // 4 Dec 2026

  it('an overspent budget never cancels a bill still due', () => {
    const out = monthInsights(
      [
        line({ name: 'Rent', plannedMinor: 35_000_00 }),
        line({ name: 'Others', frequency: 'ongoing', plannedMinor: 0, actualMinor: 40_000_00 }),
      ],
      '2026-12',
      today,
    );
    expect(out.stillToPayMinor).toBe(35_000_00);
    expect(out.over).toEqual([{ name: 'Others', categoryName: 'Living', overMinor: 40_000_00 }]);
  });

  it('splits bills and budgets, and paces budgets against the calendar', () => {
    const out = monthInsights(
      [
        line({ name: 'Rent', plannedMinor: 35_000_00, actualMinor: 35_000_00, status: 'paid' }),
        line({ name: 'Water', plannedMinor: 2_000_00, dueDay: 25 }),
        line({ name: 'Groceries', frequency: 'ongoing', plannedMinor: 31_000_00, actualMinor: 3_100_00 }),
      ],
      '2026-12',
      today,
    );
    expect(out.bills).toMatchObject({ count: 2, paidCount: 1, dueMinor: 2_000_00 });
    expect(out.bills.next[0]).toEqual({ name: 'Water', dueDay: 25, amountMinor: 2_000_00 });
    expect(out.budgets).toEqual({ plannedMinor: 31_000_00, spentMinor: 3_100_00, leftMinor: 27_900_00, netLeftMinor: 27_900_00 });
    expect(out.daysLeft).toBe(28);
    expect(out.perDayMinor).toBe(Math.floor(27_900_00 / 28));
    // 10% spent, 4/31 ≈ 13% of the month gone → slightly behind pace.
    expect(out.pacePts).toBe(-3);
  });

  it('keeps card payments out of spending but in what is still to pay', () => {
    const out = monthInsights(
      [line({ name: 'NTB card', plannedMinor: 36_667_00, paysCardId: 'card' })],
      '2026-12',
      today,
    );
    expect(out.spentMinor).toBe(0);
    expect(out.plannedSpendMinor).toBe(0);
    expect(out.stillToPayMinor).toBe(36_667_00);
  });

  it('has no per-day figure for a past month', () => {
    const out = monthInsights([line({ name: 'Food', frequency: 'ongoing', plannedMinor: 100 })], '2026-11', today);
    expect(out.perDayMinor).toBeNull();
    expect(out.daysLeft).toBe(0);
  });
});
