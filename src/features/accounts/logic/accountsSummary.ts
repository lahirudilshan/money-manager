/**
 * The Accounts screen's headline: what every account holds, per currency and
 * as one home-currency total, plus what that money still has to cover.
 *
 * Pure — fed card views and rates, so the card and its test agree.
 */

import { rateBetween, type RateTable } from '~/features/rates/logic/rateTable';
import type { Minor } from '~/shared/lib/money';
import { accountCurrency, sumInHome } from './accountCurrency';

export interface SummaryView {
  card: { isCard?: boolean | null; currency?: string | null };
  balanceMinor: Minor;
  /** In the account's own currency. */
  committedMinor: Minor;
  estimated: boolean;
  foreignLeg: { currency: string; balanceMinor: Minor; estimated: boolean } | null;
}

export interface CurrencyTotal {
  currency: string;
  /** Sum of every balance held in this currency, in it. */
  totalMinor: Minor;
  /** Home units per one of this currency; null for home or with no rate. */
  rate: number | null;
}

export interface AccountsSummary {
  /**
   * The balances the USER SET, converted to home and added — null when none
   * is set. A balance nobody set is only records counted from zero, so it is
   * never added into a headline that claims to be what the user holds.
   */
  totalMinor: Minor | null;
  /** Each currency's own total over the SET balances — home first, then A→Z. */
  byCurrency: CurrencyTotal[];
  /** Balances left out for want of a rate. */
  excluded: number;
  /** Still to pay this month from these accounts, in home. */
  toPayMinor: Minor;
  /** total − to pay, once every balance is set; null until then. */
  afterBillsMinor: Minor | null;
  /** What the credit cards are owed, as a positive figure, in home. */
  cardsOwedMinor: Minor;
  /** Balances (legs) not yet set by the user, and how many there are. */
  notSet: number;
  balances: number;
}

export function accountsSummary(
  views: readonly SummaryView[],
  homeCurrency: string,
  rates: RateTable,
): AccountsSummary {
  const home = (homeCurrency || 'LKR').toUpperCase();
  const accounts = views.filter((v) => !v.card.isCard);
  const cards = views.filter((v) => v.card.isCard);

  const legs: { currency: string; amountMinor: Minor; estimated: boolean }[] = [];
  for (const v of accounts) {
    legs.push({ currency: accountCurrency(v.card, home).toUpperCase(), amountMinor: v.balanceMinor, estimated: v.estimated });
    if (v.foreignLeg) {
      legs.push({
        currency: v.foreignLeg.currency.toUpperCase(),
        amountMinor: v.foreignLeg.balanceMinor,
        estimated: v.foreignLeg.estimated,
      });
    }
  }

  const setLegs = legs.filter((l) => !l.estimated);
  const sums = new Map<string, Minor>();
  for (const leg of setLegs) sums.set(leg.currency, (sums.get(leg.currency) ?? 0) + leg.amountMinor);
  const byCurrency = [...sums.entries()]
    .map(([currency, totalMinor]) => ({
      currency,
      totalMinor,
      rate: currency === home ? null : rateBetween(rates, currency, home),
    }))
    .sort((a, b) => (a.currency === home ? -1 : b.currency === home ? 1 : a.currency.localeCompare(b.currency)));

  const total = sumInHome(
    setLegs.map((leg) => ({ account: { currency: leg.currency }, amountMinor: leg.amountMinor })),
    home,
    rates,
  );
  const toPay = sumInHome(
    accounts.map((v) => ({ account: v.card, amountMinor: v.committedMinor })),
    home,
    rates,
  ).totalMinor;
  const owed = sumInHome(
    cards.map((v) => ({ account: v.card, amountMinor: Math.max(0, -v.balanceMinor) })),
    home,
    rates,
  ).totalMinor;

  const allSet = legs.length > 0 && setLegs.length === legs.length;
  return {
    totalMinor: setLegs.length > 0 ? total.totalMinor : null,
    byCurrency,
    excluded: total.excluded,
    toPayMinor: toPay,
    afterBillsMinor: allSet ? total.totalMinor - toPay : null,
    cardsOwedMinor: owed,
    notSet: legs.filter((l) => l.estimated).length,
    balances: legs.length,
  };
}
