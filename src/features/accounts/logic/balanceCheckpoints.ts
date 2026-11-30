/**
 * Turning a bank alert's reported balance into a checkpoint the ledger anchors to.
 *
 * Pure: the drain, the paste path and the launch backfill all call this with a
 * parsed message and the user's cards, and record what it returns.
 */

import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import {
  accountFragmentOf,
  matchAccountLeg,
  type OwnedAccount,
} from '~/features/sms/logic/accountMasks';
import { parseSms, type ParsedSms } from '~/features/sms/logic/smsParser';
import type { Minor } from '~/shared/lib/money';

export interface CheckpointCard extends OwnedAccount {
  currency?: string | null;
  foreignCurrency?: string | null;
}

export interface SmsCheckpoint {
  cardId: string;
  balanceMinor: Minor;
  at: Date;
  /** What the message was about — its merchant or transfer label. */
  note: string | null;
  /** 'foreign' = the card's foreign-currency leg; null = primary. */
  leg: 'foreign' | null;
  /** The alert's own movement, signed: + credit, − debit. Null when unknown. */
  amountMinor: Minor | null;
}

/**
 * When an alert's figure was true: its own date and time, local.
 *
 * A message with a date but no clock (DFCC prints "on 30 OCT 2026") is taken
 * as the END of that day. Its own transaction is dated that day too, so it
 * falls inside the figure either way; and a later same-day movement from
 * another account's message carries its own balance and anchors itself.
 */
export function alertMoment(date: string | null, time: string | null): Date | null {
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) return null;
  if (time) {
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(year, month - 1, day, hours || 0, minutes || 0, 59);
  }
  return new Date(year, month - 1, day, 23, 59, 59);
}

/**
 * Which leg of a card a message's money (or balance) is on.
 *
 * The number decides first: DFCC's USD ...7427 is the foreign leg. A bank that
 * keeps both currencies behind ONE number gives no such clue, so a currency
 * that is the card's foreign one (and not what the primary leg holds) puts it
 * on the foreign leg too.
 */
export function legOf(
  account: CheckpointCard,
  matchedLeg: 'primary' | 'foreign',
  currency: string | null | undefined,
  homeCurrency: string,
): 'primary' | 'foreign' {
  if (matchedLeg === 'foreign') return 'foreign';
  const foreign = account.foreignCurrency?.trim().toUpperCase();
  const code = currency?.trim().toUpperCase();
  if (!foreign || !code) return 'primary';
  return code === foreign && code !== accountCurrency(account, homeCurrency).toUpperCase()
    ? 'foreign'
    : 'primary';
}

/**
 * The checkpoint a message states, or null.
 *
 * Each leg of a dual-currency card is its own balance in its own currency:
 * "Your bal is USD5,912.67" on the USD number anchors the USD leg and never
 * the rupee one. A message whose balance names a currency the leg does not
 * hold is refused — it cannot be that leg's figure.
 */
export function checkpointFromSms(
  parsed: Pick<ParsedSms, 'account' | 'balance' | 'date' | 'time' | 'raw'> & {
    merchant?: string;
    currency?: string | null;
    amountMinor?: number;
    direction?: ParsedSms['direction'];
  },
  cards: readonly CheckpointCard[],
  homeCurrency: string,
): SmsCheckpoint | null {
  if (!parsed.balance) return null;
  const match = matchAccountLeg(cards, accountFragmentOf(parsed));
  if (!match) return null;
  const leg = legOf(match.account, match.leg, parsed.balance.currency, homeCurrency);
  const held =
    leg === 'foreign'
      ? match.account.foreignCurrency?.trim().toUpperCase()
      : accountCurrency(match.account, homeCurrency).toUpperCase();
  if (!held) return null;
  if (parsed.balance.currency && parsed.balance.currency.toUpperCase() !== held) return null;
  const at = alertMoment(parsed.date, parsed.time);
  if (!at) return null;
  return {
    cardId: match.account.id,
    balanceMinor: parsed.balance.amountMinor,
    at,
    note: parsed.merchant?.trim() || null,
    leg: leg === 'foreign' ? 'foreign' : null,
    amountMinor:
      parsed.amountMinor &&
      parsed.amountMinor > 0 &&
      (parsed.direction === 'credit' || parsed.direction === 'debit') &&
      // Only when the amount is in the balance's own currency (a conversion is not).
      (!parsed.currency || !parsed.balance.currency || parsed.currency.toUpperCase() === parsed.balance.currency.toUpperCase())
        ? parsed.direction === 'credit'
          ? parsed.amountMinor
          : -parsed.amountMinor
        : null,
  };
}

/**
 * An entry's figure in the bank's own currency.
 *
 * Stored on the row since confirm learned to keep it; an entry confirmed
 * before that still has the message as its note, which states it.
 */
export function withForeignAmount<T extends { amountMinor: number; note?: string | null; cardLeg?: string | null; foreignAmountMinor?: number | null; foreignCurrency?: string | null }>(
  txn: T,
): T {
  if (txn.foreignAmountMinor != null || txn.cardLeg !== 'foreign' || !txn.note) return txn;
  const parsed = parseSms(txn.note);
  if (!parsed?.currency || parsed.amountMinor <= 0) return txn;
  return { ...txn, foreignAmountMinor: parsed.amountMinor, foreignCurrency: parsed.currency };
}
