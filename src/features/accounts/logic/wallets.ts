import type { Card } from '~/db/schema';

/**
 * Cash wallets — money in hand, kept as an account like any other.
 *
 * An ATM withdrawal is not spending: the money just moves from the bank into
 * the wallet. It is SPENT later, a gas cylinder at a time, and each of those
 * payments is "paid from" the wallet. Modelled that way the bank balance drops
 * by the withdrawal (as the bank says), the wallet's goes up, and every cash
 * purchase brings it back down — so both match reality and the budget counts
 * the cylinder, not the withdrawal.
 *
 * A wallet is a `cards` row with kind 'wallet' (the catalog's "Cash" brand).
 * Its balance comes only from records — no bank texts about it — and can be
 * set by hand when the user counts what is in it.
 */

type Kindish = Pick<Card, 'kind' | 'bankId' | 'isCard'>;

export function isWallet(card: Kindish): boolean {
  return !card.isCard && (card.kind === 'wallet' || card.bankId === 'cash');
}

/** The cash wallet to use by default: the first live one. */
export function defaultWallet<C extends Kindish & Pick<Card, 'archivedAt' | 'sortOrder'>>(
  cards: readonly C[],
): C | null {
  return (
    [...cards]
      .filter((c) => isWallet(c) && !c.archivedAt)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0] ?? null
  );
}

export type AccountSection = 'accounts' | 'cards' | 'wallets';

export const SECTION_LABELS: Record<AccountSection, string> = {
  accounts: 'BANK ACCOUNTS',
  cards: 'CARDS',
  wallets: 'WALLETS',
};

export function sectionOf(card: Kindish): AccountSection {
  if (card.isCard) return 'cards';
  if (isWallet(card)) return 'wallets';
  return 'accounts';
}

/** Cards grouped for a picker, keeping each group's order. Empty groups dropped. */
export function groupBySection<C extends Kindish>(cards: readonly C[]): { section: AccountSection; cards: C[] }[] {
  const order: AccountSection[] = ['accounts', 'wallets', 'cards'];
  return order
    .map((section) => ({ section, cards: cards.filter((c) => sectionOf(c) === section) }))
    .filter((g) => g.cards.length > 0);
}

/** The new-wallet row: what `addCard` needs. */
export function newCashWallet(sortOrder: number, nickname = 'Cash wallet') {
  return {
    kind: 'wallet' as const,
    bankId: 'cash',
    bankName: 'Cash',
    nickname,
    last4: null,
    icon: 'cash-outline',
    sortOrder,
  };
}
