/**
 * A bill's own account (electricity meter, water connection, phone line, the
 * card being paid) and what the user calls it — see `billAccounts` in schema.
 *
 * The message names a NUMBER; the user knows a PLACE. This module turns one
 * into the other: which saved account a message is about, the name to show for
 * it, and the house its payment belongs to.
 *
 * Pure: no database, no store.
 */

import { payeeAccountKey } from '~/features/sms/logic/merchantRules';

export interface BillAccountLike {
  accountKey: string;
  accountNumber: string;
  biller: string | null;
  nickname: string | null;
  houseId: string | null;
}

/** The key a bill account is stored under — the same one its `acct:` rule uses. */
export const billAccountKey = payeeAccountKey;

/** The bill account a message's number names, or null. */
export function findBillAccount<T extends BillAccountLike>(
  accounts: readonly T[],
  number: string | null | undefined,
): T | null {
  if (!number) return null;
  const key = billAccountKey(number);
  if (!key) return null;
  return accounts.find((account) => account.accountKey === key) ?? null;
}

/** "••7605" — the end of a number, the way the rest of the app shows one. */
export function accountTail(number: string): string {
  const digits = number.replace(/\D/g, '');
  return `••${(digits || number).slice(-4)}`;
}

/**
 * The name to show: the user's nickname, else "CEB ••7605".
 */
export function billAccountLabel(account: BillAccountLike): string {
  if (account.nickname?.trim()) return account.nickname.trim();
  return [account.biller, accountTail(account.accountNumber)].filter(Boolean).join(' ');
}

/**
 * A nickname to offer before the user types one: "<house> <what>" —
 * "Weligama home electricity". Null when there is nothing better than the
 * fallback label.
 */
export function suggestNickname(input: {
  houseName: string | null;
  lineName: string | null;
  biller: string | null;
}): string | null {
  const what = input.lineName ?? input.biller;
  if (!what) return null;
  if (!input.houseName) return null;
  // "My home" + "Electricity" → "My home · Electricity", readable as a list row.
  return `${input.houseName} · ${what}`;
}

/**
 * The bill's own account number a message names, or '' — a payee receipt names
 * it as the payee, a utility statement or reminder as its account.
 */
export function billNumberOf(sms: { kind: string; account: string; payeeAccount?: string | null }): string {
  if (sms.kind === 'bill_payment') return sms.payeeAccount ?? '';
  if (sms.kind === 'utility') return sms.account;
  return '';
}

/**
 * The bill account a message is about — by its bill number, else (for a
 * payment that only names the payee) by the payee account.
 */
export function billAccountForSms<T extends BillAccountLike>(
  accounts: readonly T[],
  sms: { kind: string; account: string; payeeAccount?: string | null },
): T | null {
  return findBillAccount(accounts, billNumberOf(sms)) ?? findBillAccount(accounts, sms.payeeAccount);
}
