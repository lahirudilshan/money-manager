import { describe, expect, it } from 'vitest';
import { valueForeignIncome, type ConversionMove, type IncomeArrival } from '../foreignIncomeValue';

const line = { id: 'sal', cardId: 'dfcc', foreignCurrency: 'USD' };
const arrival = (over: Partial<IncomeArrival> = {}): IncomeArrival => ({
  id: 't1',
  subcategoryId: 'sal',
  period: '2026-12',
  date: new Date('2026-11-27T10:00:00'),
  amountMinor: 75_000_000, // booked at 300
  foreignAmountMinor: 250_000, // USD 2,500
  foreignCurrency: 'USD',
  cardId: 'dfcc',
  cardLeg: 'foreign',
  ...over,
});
const move = (over: Partial<ConversionMove> = {}): ConversionMove => ({
  id: 'm1',
  fromCardId: 'dfcc',
  fromLeg: 'foreign',
  toCardId: 'dfcc',
  toLeg: null,
  amountMinor: 59_400_000, // Rs 594,000
  sentMinor: 180_000, // USD 1,800 → 330
  standardRate: 305,
  date: new Date('2026-11-28T09:00:00'),
  ...over,
});
const base = {
  line,
  period: '2026-12',
  lineCardId: 'dfcc',
  receivesHome: () => true,
  todayRate: { rate: 300, source: 'bank' as const },
};

describe('valueForeignIncome', () => {
  it('values the converted part at the rate got and the rest at today', () => {
    const v = valueForeignIncome({ ...base, transactions: [arrival()], moves: [move()] })!;
    expect(v.convertedForeign).toBe(180_000);
    expect(v.convertedHome).toBe(59_400_000);
    expect(v.converted[0].rate).toBe(330);
    expect(v.heldForeign).toBe(70_000);
    expect(v.heldHome).toBe(21_000_000); // 700 × 300
    expect(v.totalHome).toBe(80_400_000);
  });

  it('with nothing converted, the whole income is worth today’s rate', () => {
    const v = valueForeignIncome({
      ...base,
      transactions: [arrival()],
      moves: [],
      todayRate: { rate: 310, source: 'bank' },
    })!;
    expect(v.totalHome).toBe(77_500_000);
  });

  it('caps conversions at the income: older dollars are not income', () => {
    const v = valueForeignIncome({
      ...base,
      transactions: [arrival()],
      moves: [move(), move({ id: 'm2', sentMinor: 200_000, amountMinor: 64_000_000, date: new Date('2026-12-02') })],
    })!;
    expect(v.convertedForeign).toBe(250_000);
    expect(v.converted[1].foreignMinor).toBe(70_000);
    expect(v.converted[1].homeMinor).toBe(22_400_000); // 700 × 320
    expect(v.heldForeign).toBe(0);
    expect(v.totalHome).toBe(59_400_000 + 22_400_000);
  });

  it('ignores conversions before the arrival, after the next one, or from another account', () => {
    const v = valueForeignIncome({
      ...base,
      transactions: [arrival(), arrival({ id: 't2', period: '2027-01', date: new Date('2026-12-27') })],
      moves: [
        move({ id: 'before', date: new Date('2026-11-20') }),
        move({ id: 'next', date: new Date('2026-12-28') }),
        move({ id: 'other', fromCardId: 'hnb' }),
        move({ id: 'homeLeg', fromLeg: null }),
      ],
    })!;
    expect(v.converted).toHaveLength(0);
  });

  it('ignores moves into another foreign-currency account', () => {
    const v = valueForeignIncome({ ...base, transactions: [arrival()], moves: [move()], receivesHome: () => false })!;
    expect(v.converted).toHaveLength(0);
  });

  it('works for any currency', () => {
    const v = valueForeignIncome({
      ...base,
      line: { ...line, foreignCurrency: 'EUR' },
      transactions: [arrival({ foreignCurrency: 'EUR', foreignAmountMinor: 100_000 })],
      moves: [move({ sentMinor: 40_000, amountMinor: 14_000_000 })],
      todayRate: { rate: 345, source: 'market' },
    })!;
    expect(v.convertedHome).toBe(14_000_000);
    expect(v.heldHome).toBe(60_000 * 345);
  });

  it('without a rate today, the held part keeps its booked rate', () => {
    const v = valueForeignIncome({ ...base, transactions: [arrival()], moves: [move()], todayRate: null })!;
    expect(v.heldHome).toBe(21_000_000);
  });

  it('a home-currency arrival is not valued here', () => {
    expect(
      valueForeignIncome({
        ...base,
        transactions: [arrival({ foreignAmountMinor: null, foreignCurrency: null })],
        moves: [],
      }),
    ).toBeNull();
  });
});
