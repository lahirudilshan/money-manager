import { describe, expect, it } from 'vitest';
import { accountsSummary, type SummaryView } from '../accountsSummary';

const acct = (balanceMinor: number, extra: Partial<SummaryView> = {}): SummaryView => ({
  card: { isCard: false, currency: 'LKR' },
  balanceMinor,
  committedMinor: 0,
  estimated: false,
  foreignLeg: null,
  ...extra,
});

describe('accountsSummary', () => {
  // Pivot is USD: 1 LKR = 1/300 USD, i.e. USD 1 = LKR 300.
  const rates = { LKR: 1 / 300 };

  it('totals each currency on its own and converts for the headline', () => {
    const s = accountsSummary(
      [
        acct(100_000_00),
        acct(-20_000_00, {
          foreignLeg: { currency: 'USD', balanceMinor: 1_000_00, estimated: true },
        }),
      ],
      'LKR',
      rates,
    );
    // The USD leg's balance is not set, so it stays out of every total.
    expect(s.byCurrency.map((c) => [c.currency, c.totalMinor])).toEqual([['LKR', 80_000_00]]);
    expect(s.totalMinor).toBe(80_000_00);
    expect(s.afterBillsMinor).toBeNull();
    expect(s.notSet).toBe(1);
    expect(s.balances).toBe(3);
  });

  it('converts a set foreign balance into the headline', () => {
    const s = accountsSummary(
      [acct(80_000_00, { foreignLeg: { currency: 'USD', balanceMinor: 1_000_00, estimated: false } })],
      'LKR',
      rates,
    );
    expect(s.byCurrency[1].rate).toBeCloseTo(300, 6);
    // 80,000 + 1,000 × 300
    expect(s.totalMinor).toBe(380_000_00);
  });

  it('has no total at all when no balance is set', () => {
    const s = accountsSummary([acct(5_00, { estimated: true })], 'LKR', rates);
    expect(s.totalMinor).toBeNull();
    expect(s.byCurrency).toEqual([]);
  });

  it('says what the month still needs and what is left after it', () => {
    const s = accountsSummary(
      [acct(50_000_00, { committedMinor: 30_000_00 }), acct(10_000_00, { committedMinor: 15_000_00 })],
      'LKR',
      rates,
    );
    expect(s.toPayMinor).toBe(45_000_00);
    expect(s.afterBillsMinor).toBe(15_000_00);
  });

  it("counts what the credit cards are owed, not the accounts' money", () => {
    const s = accountsSummary(
      [acct(5_000_00), { ...acct(-36_666_00), card: { isCard: true, currency: 'LKR' } }],
      'LKR',
      rates,
    );
    expect(s.totalMinor).toBe(5_000_00);
    expect(s.cardsOwedMinor).toBe(36_666_00);
  });

  it('leaves out, and counts, a currency with no rate', () => {
    const s = accountsSummary([acct(1_00), acct(5_00, { card: { isCard: false, currency: 'EUR' } })], 'LKR', rates);
    expect(s.totalMinor).toBe(1_00);
    expect(s.excluded).toBe(1);
  });
});
