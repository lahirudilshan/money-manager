import { describe, expect, it } from 'vitest';
import { budgetAttention, dueWords } from '~/features/budget/logic/budgetAttention';
import type { DueLine } from '~/features/budget/logic/planInsights';

const now = new Date(2026, 11, 10, 15, 0);
const clock = { running: true, daysLeft: 22, elapsedPct: 30 };
const due = (id: string, day: number, overdue: boolean, amountMinor = 1000): DueLine => ({
  id,
  name: id,
  categoryName: 'Bills',
  categoryColor: '#000',
  icon: 'flash',
  amountMinor,
  dueDate: new Date(2026, 11, day),
  overdue,
});

describe('budgetAttention', () => {
  it('orders late bills, then due soon, then over, then pace', () => {
    const out = budgetAttention({
      now,
      clock,
      dueLines: [due('old', 2, true), due('late', 8, true), due('today', 10, false), due('later', 20, false)],
      categories: [
        { id: 'fast', name: 'Food', icon: 'x', budgetMinor: 10000, spentMinor: 4500, lines: [{ ongoing: true, budgetMinor: 10000, spentMinor: 4500 }] },
        { id: 'over', name: 'Fun', icon: 'x', budgetMinor: 1000, spentMinor: 1500, lines: [] },
      ],
    });
    expect(out.map((a) => `${a.kind}:${a.id}`)).toEqual([
      'overdue:old',
      'overdue:late',
      'dueSoon:today',
      'over:over',
      'pace:fast',
    ]);
    const pace = out[4] as Extract<(typeof out)[number], { kind: 'pace' }>;
    expect(pace.projectedMinor).toBe(15000);
    expect(pace.perDayMinor).toBe(250);
  });

  it('does not call a bill paid early "spending fast"', () => {
    const out = budgetAttention({
      now,
      clock,
      dueLines: [],
      categories: [
        { id: 'home', name: 'Housing', icon: 'x', budgetMinor: 100000, spentMinor: 90000, lines: [{ ongoing: false, budgetMinor: 100000, spentMinor: 90000 }] },
      ],
    });
    expect(out).toEqual([]);
  });

  it('words the due date', () => {
    expect([dueWords(-3), dueWords(-1), dueWords(0), dueWords(1), dueWords(2)]).toEqual([
      '3 days late',
      'Due yesterday',
      'Due today',
      'Due tomorrow',
      'Due in 2 days',
    ]);
  });
});
