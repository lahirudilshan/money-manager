import { describe, expect, it } from 'vitest';
import { incomeUsdRate } from '../incomeRate';

const at = '2026-11-27T08:00:00Z';
const bankRates = [
  { bankName: 'DFCC Bank', ttBuying: 300.5, ttSelling: 310, at },
  { bankName: 'Hatton National Bank', ttBuying: 302.5, ttSelling: 311, at },
  { bankName: 'Bank of Ceylon', ttBuying: null, ttSelling: 309, at },
];
const base = { bankRates, rates: { LKR: 1 / 305 }, homeCurrency: 'LKR', savedUsdRate: 290 };

describe('incomeUsdRate', () => {
  it("uses the paid-into bank's TT buying rate", () => {
    expect(incomeUsdRate({ ...base, bankId: 'dfcc' })).toEqual({ rate: 300.5, source: 'bank' });
  });
  it('a bank with no published rate gets the average of the banks that have one', () => {
    expect(incomeUsdRate({ ...base, bankId: 'boc' })).toEqual({ rate: 301.5, source: 'average', banks: 2 });
    expect(incomeUsdRate({ ...base, bankId: null })?.source).toBe('average');
  });
  it('no bank rates → market rate, then the saved rate', () => {
    expect(incomeUsdRate({ ...base, bankRates: [], bankId: 'dfcc' })).toEqual({ rate: 305, source: 'market' });
    expect(incomeUsdRate({ ...base, bankRates: [], rates: {}, bankId: 'dfcc' })).toEqual({ rate: 290, source: 'saved' });
  });
});
