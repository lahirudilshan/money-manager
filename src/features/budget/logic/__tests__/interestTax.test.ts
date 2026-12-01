import { describe, expect, it } from 'vitest';
import { isInterestLine, isInterestTax, summarizeInterestTax, taxYearOf } from '../interestTax';

const interest = { id: 'int', name: 'Interest / dividends', type: 'income', cardId: 'ndb' };
const salary = { id: 'sal', name: 'Salary', type: 'income', cardId: 'ndb' };
const lines = [interest, salary];
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 21, 25);

describe('interest tax', () => {
  it('knows an interest line and its tax entries', () => {
    expect(isInterestLine(interest)).toBe(true);
    expect(isInterestLine(salary)).toBe(false);
    expect(isInterestLine({ name: 'Loan interest', type: 'expense' })).toBe(false);
    expect(isInterestTax({ amountMinor: -2583 }, interest)).toBe(true);
    expect(isInterestTax({ amountMinor: 25829 }, interest)).toBe(false);
    expect(isInterestTax({ amountMinor: -2583 }, salary)).toBe(false);
  });

  it('splits the Sri Lankan tax year at April', () => {
    expect(taxYearOf(at(2026, 11, 30)).label).toBe('2026/27');
    expect(taxYearOf(at(2027, 3, 31)).label).toBe('2026/27');
    expect(taxYearOf(at(2026, 3, 31)).label).toBe('2025/26');
  });

  it('sums earned, tax and received by month, year and account', () => {
    const summary = summarizeInterestTax(
      [
        { subcategoryId: 'int', amountMinor: 30654, date: at(2026, 10, 31) },
        { subcategoryId: 'int', amountMinor: 25829, date: at(2026, 11, 30) },
        { subcategoryId: 'int', amountMinor: -2583, date: at(2026, 11, 30) },
        { subcategoryId: 'int', amountMinor: 537, date: at(2026, 11, 28), cardId: 'dfcc' },
        { subcategoryId: 'int', amountMinor: -9999, date: at(2026, 11, 29), deletedAt: 1 },
        { subcategoryId: 'sal', amountMinor: -5000, date: at(2026, 11, 25) },
      ],
      lines,
    );
    expect(summary.hasTax).toBe(true);
    expect(summary.months[0]).toEqual({ period: '2026-11', earnedMinor: 26366, taxMinor: 2583, receivedMinor: 23783 });
    expect(summary.months[1]).toEqual({ period: '2026-10', earnedMinor: 30654, taxMinor: 0, receivedMinor: 30654 });
    const year = summary.years[0];
    expect(year.label).toBe('2026/27');
    expect(year.taxMinor).toBe(2583);
    expect(year.accounts.map((a) => [a.cardId, a.taxMinor, a.earnedMinor])).toEqual([
      ['ndb', 2583, 56483],
      ['dfcc', 0, 537],
    ]);
  });

  it('stays quiet with no tax', () => {
    const summary = summarizeInterestTax([{ subcategoryId: 'int', amountMinor: 100, date: at(2026, 11, 1) }], lines);
    expect(summary.hasTax).toBe(false);
  });
});
