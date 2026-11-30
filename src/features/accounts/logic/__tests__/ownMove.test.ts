import { describe, expect, it } from 'vitest';
import { almostSame, earlyFunding, isFundingAmount, fundingPeriods, interestTaxOf } from '../ownMove';

describe('fundingPeriods', () => {
  it('on 30 Nov with November ticked, offers December only', () => {
    expect(fundingPeriods({ at: new Date(2026, 10, 30, 22), isFunded: (p) => p === '2026-11' })).toEqual(['2026-12']);
  });
  it('near month end, next month comes first', () => {
    expect(fundingPeriods({ at: new Date(2026, 10, 28), isFunded: () => false })).toEqual(['2026-12', '2026-11']);
  });
  it('mid-month, this month comes first', () => {
    expect(fundingPeriods({ at: new Date(2026, 10, 3), isFunded: () => false })).toEqual(['2026-11', '2026-12']);
  });
  it('crosses the year', () => {
    expect(fundingPeriods({ at: new Date(2026, 11, 31), isFunded: () => false })[0]).toBe('2027-01');
  });
});

const m = (direction: 'debit' | 'credit', amountMinor: number, raw: string, time = '21:25') => ({
  direction, amountMinor, raw, account: '6796', date: '2026-11-30', time,
});

describe('interestTaxOf', () => {
  const interest = m('credit', 25829, 'LKR 258.29 credited to AC XXXXXXXX6796 on 30 Nov 2026 21:25 as Interest - Capitalise.');
  it('reads NDB "Debit Arrangement" at the interest minute as the tax', () => {
    const tax = m('debit', 2583, 'LKR 25.83 debited from AC XXXXXXXX6796 on 30 Nov 2026 21:25 as Debit Arrangement.');
    expect(interestTaxOf(tax, [interest, tax])).toEqual({ interestMinor: 25829, percent: 10 });
  });
  it('a debit at another minute is not the tax', () => {
    const fee = m('debit', 2500, 'LKR 25.00 debited ... CEFTS Transfer Charges', '22:19');
    expect(interestTaxOf(fee, [interest, fee])).toBeNull();
  });
  it('a debit larger than a fifth of the interest is not the tax', () => {
    const big = m('debit', 20000, 'LKR 200.00 debited ... Debit Arrangement');
    expect(interestTaxOf(big, [interest, big])).toBeNull();
  });
});

describe('earlyFunding', () => {
  const nov = { period: '2026-11', amountMinor: 15834700, at: new Date(2026, 10, 30, 11, 33) };
  const funded = (p: string) => p === '2026-11';
  it('158,350 after 158,347 for November is December money', () => {
    expect(earlyFunding({ amountMinor: 15835000, at: new Date(2026, 10, 30, 22, 2), records: [nov], isFunded: funded })).toEqual({
      period: '2026-12',
      previous: nov,
    });
  });
  it('a different amount is not a repeat', () => {
    expect(earlyFunding({ amountMinor: 7433300, at: new Date(2026, 10, 30, 22), records: [nov], isFunded: funded })).toBeNull();
  });
  it('more than a month later is not a repeat', () => {
    expect(earlyFunding({ amountMinor: 15834700, at: new Date(2027, 0, 10), records: [nov], isFunded: funded })).toBeNull();
  });
  it('rounded amounts count as the same; far ones do not', () => {
    expect(almostSame(15834677, 15835000)).toBe(true);
    expect(almostSame(15834677, 15900000)).toBe(false);
    expect(almostSame(2500, 2600)).toBe(true);
  });
});

describe('isFundingAmount', () => {
  it('the plan, or rounded up to 5% over, is the funding', () => {
    expect(isFundingAmount(11500000, 11500000)).toBe(true);
    expect(isFundingAmount(12000000, 11500000)).toBe(true);
    expect(isFundingAmount(15835000, 15834677)).toBe(true);
  });
  it('a top-up or a big rebalance is not', () => {
    expect(isFundingAmount(5000000, 11500000)).toBe(false);
    expect(isFundingAmount(20000000, 11500000)).toBe(false);
  });
});
