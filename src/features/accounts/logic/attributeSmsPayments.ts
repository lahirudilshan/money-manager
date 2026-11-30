import { isSameBankEvent } from '~/features/sms/logic/smsInbox';

/**
 * Put payments saved from a bank SMS on the account that SMS names.
 *
 * A payment with no account of its own falls back to its line's account, then
 * its category's. Payments confirmed before account matching worked on full
 * numbers were saved that way even when the message named another account:
 * a 2,570 Savings (…5891) purchase on a Clothing line fell through to the
 * category's Salary account and took that balance to −2,569 while the bank
 * said 0.62. Bank fees were saved with no account at all, so 590 rupees of
 * charges reached no balance.
 *
 * Only payments with NO account are touched, and only when the note is a bank
 * message that names one of the user's accounts — anything the user chose by
 * hand, or that names nothing, is left exactly as it is.
 */

import type { ParsedSms } from '~/features/sms/logic/smsParser';
import { accountFragmentOf, matchAccountLeg } from '~/features/sms/logic/accountMasks';
import { legOf, type CheckpointCard } from './balanceCheckpoints';

export interface AttributablePayment {
  id: string;
  subcategoryId: string;
  cardId: string | null;
  cardLeg: string | null;
  note: string | null;
}

export interface AttributionPatch {
  id: string;
  cardId: string;
  cardLeg: 'foreign' | null;
}

export function attributeSmsPayments<A extends CheckpointCard>(options: {
  payments: readonly AttributablePayment[];
  lineAccount: (subcategoryId: string) => string | null;
  accounts: readonly A[];
  homeCurrency: string;
  parse: (raw: string) => ParsedSms | null;
}): AttributionPatch[] {
  const { payments, lineAccount, accounts, homeCurrency, parse } = options;
  const patches: AttributionPatch[] = [];
  for (const payment of payments) {
    if (payment.cardId || !payment.note) continue;
    const raw = payment.note.replace(/^From SMS:\s*/i, '');
    const parsed = parse(raw);
    if (!parsed?.account) continue;
    const match = matchAccountLeg(accounts, accountFragmentOf(parsed));
    if (!match) continue;
    const leg = legOf(match.account, match.leg, parsed.currency, homeCurrency) === 'foreign' ? 'foreign' : null;
    // Already where it falls back to, on the primary leg: nothing to change.
    if (!leg && lineAccount(payment.subcategoryId) === match.account.id) continue;
    patches.push({ id: payment.id, cardId: match.account.id, cardLeg: leg });
  }
  return patches;
}

/**
 * SMS payments saved with the TIME thrown away, put back at the message's moment.
 *
 * Older confirms built the date as `new Date('2026-09-15')`, which JavaScript
 * reads as UTC midnight — 05:30 in Sri Lanka — so a Keells payment made at
 * 11:47 sat at 05:30. Its account then moved six hours before the bank alert
 * that reported it, the statement ordered it wrongly, and comparing the books
 * with the bank put it in the wrong window. (A date-only save in any zone shows
 * the same shape: exactly midnight UTC or local midnight.)
 *
 * Only a payment still carrying that artefact is moved, and only to the moment
 * its own message states on the SAME day — a time the user typed is never
 * touched. Idempotent: a repaired payment no longer looks like the artefact.
 */
export function repairSmsPaymentTimes(options: {
  payments: readonly { id: string; date: Date; note: string | null }[];
  parse: (raw: string) => { date: string | null; time: string | null } | null;
  moment: (date: string | null, time: string | null) => Date | null;
}): { id: string; date: Date }[] {
  const patches: { id: string; date: Date }[] = [];
  for (const payment of options.payments) {
    if (!payment.note) continue;
    const stored = new Date(payment.date);
    const utcMidnight =
      stored.getUTCHours() === 0 && stored.getUTCMinutes() === 0 && stored.getUTCSeconds() === 0;
    const localMidnight = stored.getHours() === 0 && stored.getMinutes() === 0 && stored.getSeconds() === 0;
    if (!utcMidnight && !localMidnight) continue;

    const parsed = options.parse(payment.note);
    if (!parsed?.date || !parsed.time) continue;
    const moment = options.moment(parsed.date, parsed.time);
    if (!moment) continue;

    // The same calendar day the message names, read either way the artefact can arise.
    const [y, m, d] = parsed.date.split('-').map(Number);
    const sameDay =
      (stored.getUTCFullYear() === y && stored.getUTCMonth() === m - 1 && stored.getUTCDate() === d) ||
      (stored.getFullYear() === y && stored.getMonth() === m - 1 && stored.getDate() === d);
    if (!sameDay || moment.getTime() === stored.getTime()) continue;
    patches.push({ id: payment.id, date: moment });
  }
  return patches;
}

/**
 * Payments saved twice from one bank event re-sent with different text — see
 * `isSameBankEvent`. Returns the LATER copy of each pair to remove; the first
 * keeps its line, account and any edits. Only payments whose notes are both
 * the bank's messages are considered.
 */
export function sameEventDuplicatePayments(options: {
  payments: readonly { id: string; date: Date; note: string | null; amountMinor: number; subcategoryId: string }[];
  parse: (raw: string) => Parameters<typeof isSameBankEvent>[0] | null;
}): string[] {
  const parsed = options.payments
    .map((p) => ({ p, sms: p.note ? options.parse(p.note) : null }))
    .filter((x): x is { p: (typeof options.payments)[number]; sms: NonNullable<typeof x.sms> } => x.sms !== null && x.sms.balance != null)
    .sort((a, b) => `${a.sms.date}${a.sms.time}`.localeCompare(`${b.sms.date}${b.sms.time}`) || a.p.id.localeCompare(b.p.id));
  const remove = new Set<string>();
  for (let i = 0; i < parsed.length; i += 1) {
    if (remove.has(parsed[i].p.id)) continue;
    for (let j = i + 1; j < parsed.length; j += 1) {
      if (parsed[j].sms.date !== parsed[i].sms.date) break;
      if (remove.has(parsed[j].p.id)) continue;
      if (Math.abs(parsed[i].p.amountMinor) !== Math.abs(parsed[j].p.amountMinor)) continue;
      if (isSameBankEvent(parsed[i].sms, parsed[j].sms)) remove.add(parsed[j].p.id);
    }
  }
  return [...remove];
}
