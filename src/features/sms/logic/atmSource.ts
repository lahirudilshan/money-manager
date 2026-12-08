import type { Card } from '~/db/schema';
import { isWallet } from '~/features/accounts/logic/wallets';
import { accountFragmentOf, matchAccountLeg } from './accountMasks';

type Parsed = { account: string; raw: string; payeeAccount?: string | null };

/**
 * The bank account an ATM withdrawal came out of.
 *
 * By the account digits when the message has them. HNB's "ATM Withdrawal
 * e-Receipt" has none, so then by the bank named in the text — but only when
 * the user holds exactly ONE live account at that bank; two would be a guess.
 */
export function atmSourceAccount<C extends Pick<Card, 'id' | 'kind' | 'bankId' | 'bankName' | 'isCard' | 'archivedAt'> & Parameters<typeof matchAccountLeg>[0][number]>(
  cards: readonly C[],
  parsed: Parsed,
): { account: C; leg: 'primary' | 'foreign' } | null {
  const banks = cards.filter((c) => !c.isCard && !c.archivedAt && !isWallet(c));
  const byDigits = matchAccountLeg(banks, accountFragmentOf(parsed));
  if (byDigits) return byDigits;
  const text = parsed.raw.toLowerCase();
  const named = banks.filter((c) => {
    const names = [c.bankName, c.bankId].filter((n): n is string => Boolean(n && n.length >= 2));
    return names.some((n) => new RegExp(`\\b${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
  });
  return named.length === 1 ? { account: named[0], leg: 'primary' } : null;
}
