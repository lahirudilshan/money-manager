/**
 * What on the home screen needs the user — and nothing else.
 *
 * The goal is one promise: every account in Dayly holds exactly what the bank
 * says. When one does not, the user hears it here, with the likeliest reason
 * and the one thing to do. When all agree, there is nothing to show.
 *
 * Smart Detect is NOT repeated here. A difference that the messages still
 * waiting there account for is already in front of the user — confirming
 * them closes it — so only what is left over, what no waiting message
 * explains, becomes a notice.
 */

import type { BankCheck } from '~/features/accounts/logic/ledgerStatement';

export interface LegInput {
  cardId: string;
  /** 'foreign' for the account's second-currency leg. */
  leg: 'foreign' | null;
  name: string;
  currency: string;
  check: BankCheck | null;
  /** The user ever set this leg's balance (a manual checkpoint). */
  balanceSet: boolean;
  /** Smart Detect messages still waiting for this leg, up to the bank's figure. */
  waiting: number;
  /**
   * Their signed total in this leg's currency (+ in, − out): what confirming
   * them would move the records by. Defaults to 0.
   */
  waitingMinor?: number;
}

export interface Notice {
  key: string;
  cardId: string;
  leg: 'foreign' | null;
  name: string;
  currency: string;
  /** bank − records, AFTER the waiting messages: what nothing explains yet. */
  gapMinor: number;
  /** The one thing to do first. */
  action: 'set-balance' | 'find';
  /** Waiting messages that explain part of it (they stay in Smart Detect). */
  waiting: number;
  waitingMinor: number;
  balanceSet: boolean;
  /** The comparison behind it: the bank's figure, Dayly's, and when. */
  check: BankCheck;
}

/** Below a rupee is rounding, not money. */
const TOLERANCE_MINOR = 100;

export function needsYou(legs: readonly LegInput[]): Notice[] {
  const out: Notice[] = [];
  for (const leg of legs) {
    if (!leg.check) continue;
    const waitingMinor = leg.waitingMinor ?? 0;
    // What is left once the waiting messages are confirmed.
    const residual = leg.check.gapMinor - waitingMinor;
    if (Math.abs(residual) < TOLERANCE_MINOR) continue;
    out.push({
      key: `${leg.cardId}|${leg.leg ?? ''}`,
      cardId: leg.cardId,
      leg: leg.leg,
      name: leg.name,
      currency: leg.currency,
      gapMinor: residual,
      // A balance never set is a fixed offset no message can explain.
      action: !leg.balanceSet ? 'set-balance' : 'find',
      waiting: leg.waiting,
      waitingMinor,
      balanceSet: leg.balanceSet,
      check: leg.check,
    });
  }
  return out.sort((a, b) => Math.abs(b.gapMinor) - Math.abs(a.gapMinor));
}
