/**
 * Payments still waiting in Smart Detect for one account (one currency leg),
 * that the bank's latest balance ALREADY includes — dated up to it.
 *
 * Their SMS told the app the new balance before the payment itself was
 * confirmed, so the account reads "doesn't match the bank" by exactly their
 * sum. That is not a missing payment: it is a waiting one. Offering "Use
 * bank's balance" there invited a correction for money that confirming the
 * draft records properly.
 */

import { accountFragmentOf, matchAccountLeg } from '~/features/sms/logic/accountMasks';
import { alertMoment } from '~/features/accounts/logic/balanceCheckpoints';
import type { Card } from '~/db/schema';
import type { Minor } from '~/shared/lib/money';
import type { ParsedSms } from '~/features/sms/logic/smsParser';

export interface WaitingDraft {
  parsed: ParsedSms;
}

export interface Waiting {
  count: number;
  /** Signed: what confirming them would move the account by. */
  minor: Minor;
  names: string[];
}

export function waitingFor(
  drafts: readonly WaitingDraft[],
  cards: readonly Card[],
  cardId: string,
  leg: 'foreign' | null,
  currency: string,
  upTo: Date | null,
  /** The bank's previous balance: earlier drafts were already part of THAT gap. */
  after: Date | null = null,
): Waiting {
  const accounts = cards.filter((c) => !c.isCard && !c.archivedAt);
  const out: Waiting = { count: 0, minor: 0, names: [] };
  for (const d of drafts) {
    const hit = matchAccountLeg(accounts, accountFragmentOf(d.parsed));
    if (hit?.account.id !== cardId || (hit.leg === 'foreign') !== (leg === 'foreign')) continue;
    const when = alertMoment(d.parsed.date ?? null, d.parsed.time ?? null);
    if (upTo && when && when.getTime() > upTo.getTime()) continue;
    if (after && when && when.getTime() <= after.getTime()) continue;
    const sign = d.parsed.direction === 'credit' ? 1 : d.parsed.direction === 'debit' ? -1 : 0;
    const sameCurrency = !d.parsed.currency || d.parsed.currency.toUpperCase() === currency.toUpperCase();
    out.count += 1;
    if (sign !== 0 && sameCurrency) out.minor += sign * d.parsed.amountMinor;
    if (d.parsed.merchant) out.names.push(d.parsed.merchant);
  }
  return out;
}
