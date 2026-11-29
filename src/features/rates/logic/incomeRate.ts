/**
 * The USD rate one income converts at — the rate of the bank it is PAID INTO.
 *
 * A dollar salary wired to DFCC is credited at DFCC's TT buying rate, not at
 * whatever figure was typed into the form months ago. So the income's own
 * account decides the rate, and when that bank publishes none, the honest
 * stand-in is what banks are paying on average today — a real rate someone is
 * actually credited at, unlike mid-market, which no bank pays.
 *
 * Order, most specific first:
 *   1. the paid-into bank's TT buying rate;
 *   2. the average TT buying rate across every bank that published one;
 *   3. the market (mid) rate from the fetched rate table;
 *   4. the app's saved USD rate.
 */

import { resolveBankRates, roundRate, type BankRate } from './bankRates';
import { rateBetween, type RateTable } from './rateTable';

export type IncomeRateSource = 'bank' | 'average' | 'market' | 'saved';

export interface IncomeRate {
  rate: number;
  source: IncomeRateSource;
  /** How many banks the average was taken over (source 'average' only). */
  banks?: number;
}

export function incomeUsdRate(options: {
  /** `bankId` of the account the income is paid into, if any. */
  bankId: string | null | undefined;
  bankRates: readonly BankRate[];
  rates: RateTable;
  homeCurrency: string;
  savedUsdRate: number;
}): IncomeRate | null {
  const resolved = resolveBankRates(options.bankRates).filter(
    (row) => row.ttBuying !== null && Number.isFinite(row.ttBuying) && row.ttBuying > 0,
  );

  const own = options.bankId ? resolved.find((row) => row.bankId === options.bankId) : undefined;
  if (own) return { rate: roundRate(own.ttBuying!), source: 'bank' };

  // One row per bank: a source listing a bank twice must not weight it double.
  const perBank = new Map<string, number>();
  for (const row of resolved) if (!perBank.has(row.bankId!)) perBank.set(row.bankId!, row.ttBuying!);
  if (perBank.size > 0) {
    const values = [...perBank.values()];
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    return { rate: roundRate(mean), source: 'average', banks: values.length };
  }

  const market = rateBetween(options.rates, 'USD', options.homeCurrency);
  if (market !== null && market > 1) return { rate: roundRate(market), source: 'market' };

  if (Number.isFinite(options.savedUsdRate) && options.savedUsdRate > 0) {
    return { rate: roundRate(options.savedUsdRate), source: 'saved' };
  }
  return null;
}

/** "DFCC's rate today", "Average of 12 banks today" — the caption under the field. */
export function describeIncomeRate(rate: IncomeRate, bankShortName: string | null): string {
  switch (rate.source) {
    case 'bank':
      return `${bankShortName ?? 'Your bank'}'s TT buying rate today`;
    case 'average':
      return `${bankShortName ? `${bankShortName} publishes no rate — ` : ''}average of ${rate.banks} banks today`;
    case 'market':
      return 'Market rate — no bank rates fetched yet';
    case 'saved':
      return 'Your saved rate — no live rates yet';
  }
}
