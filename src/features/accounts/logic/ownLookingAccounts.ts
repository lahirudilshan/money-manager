/**
 * An account the bank texts about that is clearly the user's own.
 *
 * DFCC ...7068 was not in Dayly, so every alert for it was skipped as "not one
 * of your accounts" — yet it was the hub of the month: the USD salary was
 * converted INTO it (LKR 594,000) and moved OUT of it to every other account
 * (158,347 and 158,350 to the loan account, 74,333 to savings). Money leaving
 * it and the same amount arriving in one of the user's accounts the same day
 * is a move between two of their accounts. Two such mirrors is proof enough to
 * ASK — adding the account replays every skipped alert, and they pair up.
 */

import type { ParsedSms } from '~/features/sms/logic/smsParser';

export interface MessageRow {
  raw: string;
}

export interface OwnLookingAccount {
  /** The account's tail as the bank prints it ("7068"). */
  tail: string;
  /** Moves mirrored in an account the user has. */
  mirrors: number;
  /** An owned account whose alerts read the same way — likely the same bank. */
  sameBankAs: string | null;
}

/** The message's wording up to the account number: one bank's template. */
const templateOf = (raw: string) => raw.replace(/[X*•x]{3,}.*$/s, '').replace(/\d.*$/s, '').trim().slice(0, 40);

export function ownLookingAccounts({
  foreign,
  owned,
  parse,
  ownerOf,
  tailOf,
}: {
  /** Alerts skipped as "not one of your accounts". */
  foreign: readonly MessageRow[];
  /** Alerts for the user's accounts (any status). */
  owned: readonly MessageRow[];
  parse: (raw: string) => ParsedSms | null;
  /** The owned account's id a message is for, or null. */
  ownerOf: (sms: ParsedSms) => string | null;
  /** The account tail a message names. */
  tailOf: (sms: ParsedSms) => string | null;
}): OwnLookingAccount[] {
  const mine = owned
    .map((row) => ({ row, sms: parse(row.raw) }))
    .filter((m): m is { row: MessageRow; sms: ParsedSms } => m.sms != null && ownerOf(m.sms) != null);
  const byTail = new Map<string, { mirrors: Set<string>; templates: Set<string> }>();
  for (const row of foreign) {
    const sms = parse(row.raw);
    if (!sms || sms.amountMinor <= 0 || !sms.date) continue;
    const tail = tailOf(sms);
    if (!tail) continue;
    const entry = byTail.get(tail) ?? { mirrors: new Set<string>(), templates: new Set<string>() };
    entry.templates.add(templateOf(row.raw));
    const mirror = mine.find(
      (m) => m.sms.amountMinor === sms.amountMinor && m.sms.date === sms.date && m.sms.direction !== sms.direction,
    );
    if (mirror) entry.mirrors.add(`${sms.date}|${sms.amountMinor}|${sms.direction}`);
    byTail.set(tail, entry);
  }
  const out: OwnLookingAccount[] = [];
  for (const [tail, entry] of byTail) {
    if (entry.mirrors.size < 2) continue;
    const twin = mine.find((m) => entry.templates.has(templateOf(m.row.raw)));
    out.push({ tail, mirrors: entry.mirrors.size, sameBankAs: twin ? ownerOf(twin.sms) : null });
  }
  return out.sort((a, b) => b.mirrors - a.mirrors);
}
