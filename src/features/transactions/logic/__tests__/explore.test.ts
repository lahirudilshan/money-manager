import { describe, expect, it } from 'vitest';
import { rangeSpending, spanFor } from '~/features/budget/logic/rangeSpending';
import {
  activeFilterCount,
  exploreTransactions,
  NO_ACCOUNT,
  shiftSpan,
  spanLabel,
  paramsFromState,
  stateFromParams,
  type TxnFilter,
} from '~/features/transactions/logic/explore';

const lines = [
  { id: 'gas', name: 'Gas cylinder', type: 'expense' as const, categoryId: 'living', cardId: 'hnb' },
  { id: 'food', name: 'Groceries', type: 'expense' as const, categoryId: 'living', cardId: 'hnb' },
  { id: 'fuel', name: 'Fuel', type: 'expense' as const, categoryId: 'vehicle', cardId: 'ntb' },
  { id: 'card', name: 'NTB card', type: 'expense' as const, categoryId: 'debt', cardId: 'hnb', paysCardId: 'ntb' },
  { id: 'salary', name: 'Salary', type: 'income' as const, categoryId: 'income', cardId: 'hnb' },
  { id: 'xfer', name: 'Bank transfers in', type: 'income' as const, categoryId: 'income', cardId: 'hnb', transferIn: true },
  { id: 'misc', name: 'Misc', type: 'expense' as const, categoryId: 'other' },
];
const categories = [
  { id: 'living', name: 'Living' },
  { id: 'vehicle', name: 'Vehicle' },
  { id: 'debt', name: 'Debt' },
  { id: 'income', name: 'Income' },
  { id: 'other', name: 'Other' },
];
const today = new Date(2026, 11, 4, 15);
const transactions = [
  { id: 't1', subcategoryId: 'gas', name: 'Gas cylinder', amountMinor: 599500, date: new Date(2026, 11, 3, 9) },
  { id: 't2', subcategoryId: 'food', name: 'Keells', amountMinor: 1000000, date: new Date(2026, 11, 2, 10) },
  { id: 't3', subcategoryId: 'food', name: 'Refund', amountMinor: -100000, date: new Date(2026, 11, 2, 12) },
  { id: 't4', subcategoryId: 'card', name: 'NTB payment', amountMinor: 3000000, date: new Date(2026, 11, 1) },
  { id: 't5', subcategoryId: 'salary', name: 'Salary', amountMinor: 20000000, date: new Date(2026, 10, 25) },
  // Paid from NTB, though Groceries draws from HNB.
  { id: 't6', subcategoryId: 'food', name: 'Split shop', amountMinor: 500000, date: new Date(2026, 11, 1), cardId: 'ntb' },
  { id: 't7', subcategoryId: 'xfer', name: 'From savings', amountMinor: 700000, date: new Date(2026, 11, 3) },
  { id: 't8', subcategoryId: 'misc', name: 'Cash thing', amountMinor: 1000, date: new Date(2026, 11, 3) },
];
const splits = [
  { transactionId: 't6', subcategoryId: 'food', amountMinor: 300000 },
  { transactionId: 't6', subcategoryId: 'fuel', amountMinor: 200000 },
];
const base: TxnFilter = { span: spanFor('thisMonth', today), categoryIds: [], lineIds: [], accountIds: [], flow: 'all' };
const run = (f: Partial<TxnFilter>) =>
  exploreTransactions({
    transactions,
    splits,
    lines,
    categories,
    accountNames: new Map([
      ['hnb', 'HNB'],
      ['ntb', 'NTB'],
    ]),
    filter: { ...base, ...f },
    today,
  });

describe('exploreTransactions', () => {
  it('agrees with rangeSpending on spent, for the same period and categories', () => {
    for (const categoryIds of [[], ['living'], ['living', 'vehicle']]) {
      const r = run({ categoryIds });
      const s = rangeSpending({ transactions, splits, lines, categories, span: base.span, categoryIds, today });
      expect(r.spentMinor).toBe(s.outMinor);
      expect(r.cardPaymentsMinor).toBe(s.cardPaymentsMinor);
      expect(r.transfersInMinor).toBe(s.transfersInMinor);
    }
  });

  it('lists everything in the period, newest day first, grouped by day', () => {
    const r = run({});
    expect(r.count).toBe(7); // salary is November's
    expect(r.dayGroups.map((d) => d.key)).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
    expect(r.dayGroups[1].rows.map((x) => x.name)).toEqual(['Refund', 'Keells']);
    const refund = r.dayGroups[1].rows[0];
    expect(refund.incoming).toBe(true);
    expect(refund.kind).toBe('refund');
    expect(r.dayGroups[1].outMinor).toBe(1000000);
    expect(r.dayGroups[1].inMinor).toBe(100000);
  });

  it('filters by account, using the payment account over the line account', () => {
    const ntb = run({ accountIds: ['ntb'] });
    expect(ntb.dayGroups.flatMap((d) => d.rows.map((x) => x.id))).toEqual(['t6']);
    expect(ntb.spentMinor).toBe(500000);
    const hnb = run({ accountIds: ['hnb'] });
    expect(hnb.dayGroups.flatMap((d) => d.rows.map((x) => x.id)).sort()).toEqual(['t1', 't2', 't3', 't4', 't7']);
    expect(run({ accountIds: [NO_ACCOUNT] }).count).toBe(1);
  });

  it('a split matching one category shows only that part', () => {
    const r = run({ categoryIds: ['vehicle'] });
    expect(r.count).toBe(1);
    const row = r.dayGroups[0].rows[0];
    expect(row).toMatchObject({ id: 't6', amountMinor: 200000, partial: true, split: true, wholeMinor: 500000 });
    expect(row.lineNames).toEqual(['Fuel']);
  });

  it('narrows to bills', () => {
    const r = run({ lineIds: ['food'] });
    expect(r.spentMinor).toBe(1000000 - 100000 + 300000);
    expect(r.byLine.map((b) => b.name)).toEqual(['Groceries']);
  });

  it('flow: out keeps money leaving, in keeps money arriving', () => {
    const out = run({ flow: 'out' });
    expect(out.dayGroups.flatMap((d) => d.rows).every((x) => !x.incoming)).toBe(true);
    expect(out.spentMinor).toBe(599500 + 1000000 + 500000 + 1000);
    const inn = run({ flow: 'in' });
    expect(inn.dayGroups.flatMap((d) => d.rows.map((x) => x.id)).sort()).toEqual(['t3', 't7']);
  });

  it('one day', () => {
    const r = run({ span: { from: new Date(2026, 11, 2), to: new Date(2026, 11, 3) } });
    expect(r.count).toBe(2);
    expect(r.days).toBe(1);
  });

  it('breaks spending down by category and account', () => {
    const r = run({});
    expect(r.byCategory.map((b) => [b.name, b.outMinor])).toEqual([
      ['Living', 599500 + 1000000 - 100000 + 300000],
      ['Vehicle', 200000],
      ['Other', 1000],
    ]);
    expect(r.byAccount.map((b) => [b.name, b.outMinor])).toEqual([
      ['HNB', 599500 + 1000000 - 100000],
      ['NTB', 500000],
      ['No account', 1000],
    ]);
  });
});

describe('route params', () => {
  it('round-trips a custom single day and the lists', () => {
    const s = stateFromParams({ from: '2026-12-02', cats: 'a,b', accts: 'hnb', flow: 'out' });
    expect(s.range).toBe('custom');
    expect(s.custom).toEqual({ from: new Date(2026, 11, 2), to: new Date(2026, 11, 3) });
    expect(s.categoryIds).toEqual(['a', 'b']);
    expect(activeFilterCount(s)).toBe(3);
    expect(paramsFromState(s)).toEqual({ from: '2026-12-02', to: '2026-12-02', cats: 'a,b', accts: 'hnb', flow: 'out' });
  });
  it('defaults to this month, all', () => {
    const s = stateFromParams({});
    expect(s).toMatchObject({ range: 'thisMonth', custom: null, flow: 'all', categoryIds: [] });
    expect(stateFromParams({ range: 'lastWeek' }).range).toBe('lastWeek');
    expect(stateFromParams({ range: 'bogus' }).range).toBe('thisMonth');
  });
});

describe('shiftSpan / spanLabel', () => {
  const t = new Date(2026, 11, 6);
  it('steps whole months by months', () => {
    const dec = spanFor('thisMonth', t);
    expect(shiftSpan(dec, -1)).toEqual({ from: new Date(2026, 10, 1), to: new Date(2026, 11, 1) });
    expect(shiftSpan(dec, 1)).toEqual({ from: new Date(2027, 0, 1), to: new Date(2027, 1, 1) });
    expect(spanLabel(dec, t)).toBe('December');
    expect(spanLabel(shiftSpan(dec, 1), t)).toBe('January 2027');
    expect(spanLabel(spanFor('thisYear', t), t)).toBe('2026');
  });
  it('steps a day or a week by days', () => {
    const day = spanFor('today', t);
    expect(shiftSpan(day, -1)).toEqual(spanFor('yesterday', t));
    expect(spanLabel(day, t)).toBe('6 Dec');
    expect(spanLabel(spanFor('thisWeek', t), t)).toBe('30 Nov – 6 Dec');
  });
});
