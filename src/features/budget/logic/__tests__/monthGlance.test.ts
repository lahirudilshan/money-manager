import { describe, expect, it } from 'vitest';
import { monthGlance } from '../monthGlance';
import { monthInsights, type InsightLine } from '../monthInsights';

const line = (over: Partial<InsightLine>): InsightLine => ({
  id: `${over.categoryName ?? 'Living'}/${over.name ?? 'x'}`,
  name: 'x',
  categoryName: 'Living',
  plannedMinor: 0,
  actualMinor: 0,
  status: 'pending',
  type: 'expense',
  frequency: 'ongoing',
  ...over,
});

const glance = (lines: InsightLine[], day: number, last: number | null = null) => {
  const m = monthInsights(lines, '2026-12', new Date(2026, 11, day));
  return monthGlance({ ...m, budgetSpentToDateMinor: m.budgets.spentMinor, lastMonthToDateMinor: last });
};

describe('monthInsights debt', () => {
  it('splits loans & card payments out of bills and keeps them out of budgets and spend', () => {
    const m = monthInsights(
      [
        line({ name: 'Food', plannedMinor: 30_000_00, actualMinor: 10_000_00 }),
        line({ name: 'Home loan', frequency: 'monthly', plannedMinor: 50_000_00, isDebt: true, dueDay: 5 }),
        line({ name: 'Card', frequency: 'monthly', plannedMinor: 20_000_00, isDebt: true, paysCardId: 'c1', status: 'paid', actualMinor: 20_000_00 }),
        line({ name: 'Water', frequency: 'monthly', plannedMinor: 2_000_00, dueDay: 12 }),
      ],
      '2026-12',
      new Date(2026, 11, 9),
    );
    expect(m.debt).toEqual({ count: 2, paidCount: 1, dueMinor: 50_000_00, paidMinor: 20_000_00 });
    expect(m.bills.dueMinor).toBe(52_000_00);
    expect(m.bills.next.find((b) => b.name === 'Home loan')?.isDebt).toBe(true);
    expect(m.budgets.plannedMinor).toBe(30_000_00);
    // The card payment is not spending: its purchases were counted where made.
    expect(m.spentMinor).toBe(10_000_00);
  });
});

describe('monthGlance', () => {
  it('fast spending: ahead of the calendar, a run-out day, and safe vs average per day', () => {
    // 31 days, 31,000 planned, 16,000 spent by day 8 → plan by now 8,000; avg 2,000/day.
    const g = glance([line({ name: 'Food', plannedMinor: 31_000_00, actualMinor: 16_000_00 })], 8);
    expect(g.status).toBe('fast');
    expect(g.expectedByTodayMinor).toBe(8_000_00);
    expect(g.aheadMinor).toBe(8_000_00);
    expect(g.avgPerDayMinor).toBe(2_000_00);
    expect(g.runOutDay).toBe(15);
    expect(g.safePerDayMinor).toBe(Math.floor(15_000_00 / 24));
  });

  it('on track: no run-out day, spending under the calendar', () => {
    const g = glance([line({ name: 'Food', plannedMinor: 31_000_00, actualMinor: 5_000_00 })], 10);
    expect(g.status).toBe('onTrack');
    expect(g.runOutDay).toBeNull();
    expect(g.aheadMinor).toBeLessThan(0);
  });

  it('watch list: over first with category kept, two "Other" lines stay apart', () => {
    const g = glance(
      [
        line({ name: 'Other', categoryName: 'Living', plannedMinor: 10_000_00, actualMinor: 17_000_00 }),
        line({ name: 'Other', categoryName: 'Vehicle', plannedMinor: 10_000_00, actualMinor: 16_100_00 }),
        line({ name: 'Fuel', categoryName: 'Vehicle', plannedMinor: 20_000_00, actualMinor: 15_000_00 }),
        line({ name: 'Snacks', plannedMinor: 20_000_00, actualMinor: 1_000_00 }),
        line({ name: 'Rent', frequency: 'monthly', plannedMinor: 50_000_00 }),
      ],
      8,
    );
    expect(g.watch.map((w) => `${w.categoryName}/${w.name}:${w.state}`)).toEqual([
      'Living/Other:over',
      'Vehicle/Other:over',
      'Vehicle/Fuel:fast',
      'Living/Snacks:ok',
    ]);
    expect(g.overCount).toBe(2);
    expect(g.overMinor).toBe(13_100_00);
  });

  it('compares with last month by the same day', () => {
    const g = glance([line({ name: 'Food', plannedMinor: 31_000_00, actualMinor: 13_000_00 })], 8, 10_000_00);
    expect(g.vsLast).toEqual({ pct: 30, thisMinor: 13_000_00, lastMinor: 10_000_00 });
  });

  it('no budgets and a finished month', () => {
    expect(glance([line({ name: 'Rent', frequency: 'monthly', plannedMinor: 1_000_00 })], 8).status).toBe('noBudget');
    const m = monthInsights([line({ name: 'Food', plannedMinor: 1_000_00, actualMinor: 2_000_00 })], '2026-11', new Date(2026, 11, 8));
    expect(monthGlance({ ...m, budgetSpentToDateMinor: 0, lastMonthToDateMinor: null }).status).toBe('finishedOver');
  });
});
