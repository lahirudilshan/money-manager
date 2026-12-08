import { describe, expect, it } from 'vitest';
import { fxHoldings } from '~/features/accounts/logic/conversions';

describe('fxHoldings', () => {
  const balances: Record<string, number> = { usd: 50_000, 'boc::foreign': 71_200, boc: 9_000_000, old: 99_999 };
  const balanceOf = (id: string) => balances[id];

  it('sums USD accounts and USD legs of home accounts, largest first, skipping archived', () => {
    const r = fxHoldings({
      currency: 'usd',
      home: 'LKR',
      accounts: [
        { id: 'usd', currency: 'USD' },
        { id: 'boc', currency: 'LKR', foreignCurrency: 'USD' },
        { id: 'old', currency: 'USD', archived: true },
        { id: 'eur', currency: 'EUR' },
      ],
      balanceOf,
    });
    expect(r.totalMinor).toBe(121_200);
    expect(r.holdings.map((h) => h.legId)).toEqual(['boc::foreign', 'usd']);
  });

  it('is zero when nothing holds the currency', () => {
    expect(fxHoldings({ currency: 'AED', home: 'LKR', accounts: [{ id: 'boc', currency: 'LKR' }], balanceOf }).totalMinor).toBe(0);
  });
});
