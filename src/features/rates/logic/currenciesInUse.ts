/**
 * Every foreign currency the board actually holds or is paid in.
 *
 * Which bank-rate caches the launch refresh keeps current, and which currencies
 * a picker offers first. Read off the data rather than asked: a line set in
 * AED, an income declared in EUR or an account with a GBP leg all mean the
 * user deals in that currency.
 */
export function currenciesInUse(state: {
  currency: string;
  cards: readonly { currency?: string | null; foreignCurrency?: string | null }[];
  subcategories: readonly { foreignCurrency?: string | null }[];
  incomes: readonly { foreignAmount?: number | null; foreignCurrency?: string | null }[];
  /** The salary currency, always first. */
  primary?: string | null;
}): string[] {
  const home = (state.currency || 'LKR').toUpperCase();
  const out: string[] = [];
  const add = (code: string | null | undefined) => {
    const upper = code?.trim().toUpperCase();
    if (upper && upper !== home && !out.includes(upper)) out.push(upper);
  };
  add(state.primary);
  for (const line of state.subcategories) add(line.foreignCurrency);
  for (const income of state.incomes) {
    if (income.foreignAmount) add(income.foreignCurrency || 'USD');
  }
  for (const card of state.cards) {
    add(card.currency);
    add(card.foreignCurrency);
  }
  return out;
}
