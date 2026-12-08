/**
 * Lines whose figure is set in another currency — "Salary, USD 2,500".
 *
 * The board is summed in one currency, so such a line still carries a
 * home-currency `plannedMinor`. That figure is an ESTIMATE, re-derived from the
 * foreign amount at today's rate, never typed. Typing it froze the rate: a
 * salary planned at 300 kept reading LKR 750K while the bank was crediting
 * 328.15, and the real LKR 820,375 arrival showed as an overrun of a plan that
 * was simply stale.
 *
 * The rate is the one the money is actually converted at: for USD, the TT
 * buying rate of the bank the line is paid into for THAT currency (see
 * `incomeForeignRate`) — USD, EUR, AED, any the bank source carries — falling
 * back to the banks' average, then the market rate.
 */

import { incomeForeignRate, type IncomeRate } from '~/features/rates/logic/incomeRate';
import { hasBankRates, type BankRatesByCurrency } from '~/features/rates/logic/bankRates';
import { rateBetween, type RateTable } from '~/features/rates/logic/rateTable';
import type { Minor } from '~/shared/lib/money';

export interface ForeignRateContext {
  homeCurrency: string;
  /** Cached bank rows per currency — `state.bankRatesByCurrency`. */
  bankRatesByCurrency: BankRatesByCurrency;
  rates: RateTable;
  savedUsdRate: number;
}

/** Home currency per ONE unit of `currency`, with where it came from. */
export function foreignLineRate(
  currency: string,
  /** `bankId` of the account the line is paid into/from, if any. */
  bankId: string | null | undefined,
  context: ForeignRateContext,
): IncomeRate | null {
  const code = currency.toUpperCase();
  if (code === context.homeCurrency.toUpperCase()) return { rate: 1, source: 'market' };
  return incomeForeignRate({
    currency: code,
    bankId,
    bankRates: hasBankRates(code, context.homeCurrency) ? (context.bankRatesByCurrency[code] ?? []) : [],
    rates: context.rates,
    homeCurrency: context.homeCurrency,
    savedUsdRate: context.savedUsdRate,
  });
}

/** The home-currency estimate of a foreign figure, or null with no rate. */
export function estimateHomeMinor(foreignMinor: Minor, rate: IncomeRate | null): Minor | null {
  if (!rate || !(rate.rate > 0)) return null;
  return Math.round(foreignMinor * rate.rate);
}

/** True when a line's figure is set in another currency. */
export function isForeignLine(line: {
  foreignAmountMinor?: Minor | null;
  foreignCurrency?: string | null;
}): line is { foreignAmountMinor: Minor; foreignCurrency: string } {
  return line.foreignAmountMinor != null && line.foreignAmountMinor > 0 && Boolean(line.foreignCurrency);
}

/**
 * Lines whose stored estimate no longer matches today's rate, with the new one.
 *
 * Lines with no rate available are left alone: the last estimate is better
 * than zero, and far better than silently converting at 1.
 */
export function staleForeignEstimates<
  T extends { id: string; plannedMinor: Minor; foreignAmountMinor?: Minor | null; foreignCurrency?: string | null },
>(
  lines: readonly T[],
  bankIdOf: (line: T) => string | null,
  context: ForeignRateContext,
): { id: string; plannedMinor: Minor }[] {
  const out: { id: string; plannedMinor: Minor }[] = [];
  for (const line of lines) {
    if (!isForeignLine(line)) continue;
    const estimate = estimateHomeMinor(
      line.foreignAmountMinor,
      foreignLineRate(line.foreignCurrency, bankIdOf(line), context),
    );
    if (estimate !== null && estimate !== line.plannedMinor) out.push({ id: line.id, plannedMinor: estimate });
  }
  return out;
}

/**
 * Whether a board income line and a declared income are the SAME income.
 *
 * Onboarding writes a salary both ways, as a board line and as an income row,
 * and every total skips one of the pair. They used to be paired by name AND
 * home amount, but a line set in USD now re-estimates its home plan at today's
 * rate (820,875) while the declared row keeps the rate it was saved at
 * (750,000). The amounts drifted apart, the pairing broke, and the dashboard
 * counted the salary twice. The same foreign figure (USD 2,500) is the same
 * income whatever either side converted it at.
 */
export function isDeclaredTwin(
  line: { name: string; plannedMinor: Minor; foreignAmountMinor?: Minor | null },
  income: { name: string; amountMinor: Minor; foreignAmount?: number | null },
): boolean {
  if (line.name.trim().toLowerCase() !== income.name.trim().toLowerCase()) return false;
  if (line.plannedMinor === income.amountMinor) return true;
  return (
    income.foreignAmount != null &&
    line.foreignAmountMinor != null &&
    line.foreignAmountMinor === Math.round(income.foreignAmount * 100)
  );
}
