import { describe, expect, it } from 'vitest';
import { comparableSpan, isOngoing, previousSpan, rangeSpending, spanFor } from '~/features/budget/logic/rangeSpending';

const lines = [
  { id: 'gas', name: 'Gas cylinder', type: 'expense' as const, categoryId: 'living' },
  { id: 'food', name: 'Groceries', type: 'expense' as const, categoryId: 'living' },
  { id: 'fuel', name: 'Fuel', type: 'expense' as const, categoryId: 'vehicle' },
  { id: 'card', name: 'NTB card', type: 'expense' as const, categoryId: 'debt', paysCardId: 'ntb' },
  { id: 'salary', name: 'Salary', type: 'income' as const, categoryId: 'income' },
];
const categories = [
  { id: 'living', name: 'Living' },
  { id: 'vehicle', name: 'Vehicle' },
  { id: 'debt', name: 'Debt' },
  { id: 'income', name: 'Income' },
];
const today = new Date(2026, 11, 4, 15);

describe('spanFor', () => {
  it('weeks start on Monday', () => {
    // 4 Dec 2026 is a Friday.
    expect(spanFor('thisWeek', today).from).toEqual(new Date(2026, 10, 30));
    expect(spanFor('lastWeek', today)).toEqual({ from: new Date(2026, 10, 23), to: new Date(2026, 10, 30) });
  });
  it('months and years', () => {
    expect(spanFor('lastMonth', today)).toEqual({ from: new Date(2026, 10, 1), to: new Date(2026, 11, 1) });
    expect(spanFor('lastYear', today)).toEqual({ from: new Date(2025, 0, 1), to: new Date(2026, 0, 1) });
    expect(previousSpan(spanFor('thisMonth', today), 'thisMonth').from).toEqual(new Date(2026, 10, 1));
  });
});

describe('rangeSpending', () => {
  const transactions = [
    { id: 't1', subcategoryId: 'gas', name: 'Gas cylinder', amountMinor: 599500, date: new Date(2026, 11, 3) },
    { id: 't2', subcategoryId: 'food', name: 'Keells', amountMinor: 1000000, date: new Date(2026, 11, 2) },
    { id: 't3', subcategoryId: 'food', name: 'Refund', amountMinor: -100000, date: new Date(2026, 11, 2) },
    { id: 't4', subcategoryId: 'card', name: 'NTB payment', amountMinor: 3000000, date: new Date(2026, 11, 1) },
    { id: 't5', subcategoryId: 'salary', name: 'Salary', amountMinor: 20000000, date: new Date(2026, 10, 25) },
    { id: 't6', subcategoryId: 'food', name: 'Split shop', amountMinor: 500000, date: new Date(2026, 11, 1) },
  ];
  const splits = [
    { transactionId: 't6', subcategoryId: 'food', amountMinor: 300000 },
    { transactionId: 't6', subcategoryId: 'fuel', amountMinor: 200000 },
  ];

  it('counts spending, refunds and splits; card payments apart; range-bound', () => {
    const r = rangeSpending({ transactions, splits, lines, categories, span: spanFor('thisMonth', today), today });
    expect(r.outMinor).toBe(599500 + 1000000 - 100000 + 500000);
    expect(r.cardPaymentsMinor).toBe(3000000);
    expect(r.inMinor).toBe(0); // the salary is November's
    expect(r.buckets.map((b) => [b.name, b.outMinor])).toEqual([
      ['Living', 599500 + 1000000 - 100000 + 300000],
      ['Vehicle', 200000],
    ]);
    expect(r.days).toBe(4);
    expect(r.top[0].name).toBe('Keells');
  });

  it('one category breaks down by line', () => {
    const r = rangeSpending({
      transactions,
      splits,
      lines,
      categories,
      span: spanFor('thisMonth', today),
      categoryIds: ['living'],
      today,
    });
    expect(r.outMinor).toBe(599500 + 1000000 - 100000 + 300000);
    expect(r.buckets.map((b) => b.name)).toEqual(['Groceries', 'Gas cylinder']);
    expect(r.cardPaymentsMinor).toBe(0);
  });

  it('several categories add up and break down by category', () => {
    const r = rangeSpending({
      transactions,
      splits,
      lines,
      categories,
      span: spanFor('thisMonth', today),
      categoryIds: ['living', 'vehicle'],
      today,
    });
    expect(r.outMinor).toBe(599500 + 1000000 - 100000 + 500000);
    expect(r.buckets.map((b) => b.name)).toEqual(['Living', 'Vehicle']);
    expect(r.cardPaymentsMinor).toBe(0); // Debt is not chosen
  });
});

describe('comparableSpan', () => {
  const today = new Date(2026, 11, 6);
  it('cuts last month to the same days while this month is running', () => {
    const span = spanFor('thisMonth', today);
    const prev = comparableSpan(previousSpan(span, 'thisMonth'), span, today);
    expect(prev.from).toEqual(new Date(2026, 10, 1));
    expect(prev.to).toEqual(new Date(2026, 10, 7));
    expect(isOngoing(span, today)).toBe(true);
  });
  it('leaves a finished span whole', () => {
    const span = spanFor('lastMonth', today);
    const prev = previousSpan(span, 'lastMonth');
    expect(comparableSpan(prev, span, today)).toEqual(prev);
    expect(isOngoing(span, today)).toBe(false);
  });
  it('never runs past the previous span', () => {
    const span = { from: new Date(2026, 2, 1), to: new Date(2026, 3, 1) };
    const prev = { from: new Date(2026, 1, 1), to: new Date(2026, 2, 1) };
    expect(comparableSpan(prev, span, new Date(2026, 2, 30)).to).toEqual(new Date(2026, 2, 1));
  });
});
