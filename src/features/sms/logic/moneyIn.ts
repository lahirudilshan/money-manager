/**
 * Money that ARRIVED in one of your accounts from outside, with no line to
 * file it on.
 *
 * A CEFT credit ("LKR 240 credited … Reason:CEFT-KG BURGERS") is a transfer
 * in. Normally "Yes, log this" files it on the "Bank transfers in" income
 * line, but a user who archived that line has said money moving in is not
 * income — and the button then had nowhere to go. The money still landed in a
 * known account, so the honest one-tap answer is: record it as money in to
 * that account (a move from outside Dayly), which is what its balance needs.
 */

import { accountFragmentOf, matchAccountLeg, type OwnedAccount } from './accountMasks';
import { proposalKeyFor } from './hintCatalog';

export function moneyInAccount<T extends OwnedAccount & { isCard?: boolean | null; archivedAt?: unknown }>(
  draft: Parameters<typeof proposalKeyFor>[0] & {
    parsed: Parameters<typeof accountFragmentOf>[0] & { direction: string };
  },
  accounts: readonly T[],
): { account: T; leg: 'primary' | 'foreign' } | null {
  if (draft.parsed.direction !== 'credit') return null;
  if (proposalKeyFor(draft) !== 'transfer_in') return null;
  const own = accounts.filter((a) => !a.isCard && a.archivedAt == null);
  return matchAccountLeg(own, accountFragmentOf(draft.parsed));
}
