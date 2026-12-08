import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { hasBankRates, rateForBank, resolveBankRates, roundRate, type BankRatesByCurrency } from '~/features/rates/logic/bankRates';
import { rateBetween, type RateTable } from '~/features/rates/logic/rateTable';

interface CardLike {
  id: string;
  bankId?: string | null;
  currency?: string | null;
  foreignCurrency?: string | null;
}

/** The currency one end of a move is in: the account's own, or its foreign leg's. */
export function legCurrency(card: CardLike | undefined, leg: string | null | undefined, home: string): string | null {
  if (!card) return null;
  if (leg === 'foreign') return card.foreignCurrency?.trim().toUpperCase() || null;
  return accountCurrency(card, home);
}

/**
 * The STANDARD rate for a conversion, recorded beside it when it happens, so
 * the rate the user actually got can be judged later ("you got 302.10; the
 * bank's board said 298.40 — your special rate earned LKR 6,660").
 *
 * Any foreign currency into home through a bank: that bank's published TT
 * buying rate, the figure an ordinary customer is paid. Anything else, or a
 * bank with no published row: mid-market. Null when the two ends share a
 * currency or nothing is known.
 *
 * Expressed as units of the RECEIVING currency per one unit SENT — the same
 * way round as `amountMinor / sentMinor`.
 */
export function standardRateFor(input: {
  cards: readonly CardLike[];
  home: string;
  rates: RateTable;
  bankRatesByCurrency: BankRatesByCurrency;
  fromCardId: string | null;
  fromLeg?: string | null;
  toCardId: string;
  toLeg?: string | null;
}): number | null {
  const home = (input.home || 'LKR').toUpperCase();
  const fromCard = input.fromCardId ? input.cards.find((c) => c.id === input.fromCardId) : undefined;
  const toCard = input.cards.find((c) => c.id === input.toCardId);
  const from = legCurrency(fromCard, input.fromLeg, home);
  const to = legCurrency(toCard, input.toLeg, home);
  if (!from || !to || from === to) return null;
  if (to === home && hasBankRates(from, home)) {
    const bank = rateForBank(resolveBankRates(input.bankRatesByCurrency[from] ?? []), fromCard?.bankId)?.ttBuying;
    if (bank && bank > 0) return roundRate(bank);
  }
  const market = rateBetween(input.rates, from, to);
  return market && market > 0 ? Math.round(market * 10_000) / 10_000 : null;
}
