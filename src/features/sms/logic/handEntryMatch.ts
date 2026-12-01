/**
 * Is this bank message a payment the user ALREADY typed by hand?
 *
 * People type a payment at the till and the bank's SMS lands minutes later.
 * Without this, confirming it in Smart Detect recorded the same money twice —
 * every figure on the board and every balance doubled for anyone who used
 * both. A message is the same money as an unlinked hand entry when:
 *   - the amount is equal (home figure, or the foreign figure for a USD leg);
 *   - the direction is the same (money out of a spend line / into an income
 *     line; a refund is the reverse);
 *   - it moved through the same account (and the same currency leg);
 *   - it happened within `WINDOW_DAYS` (a day: typed at the till, SMS minutes
 *     later — wider paired genuinely different same-amount payments);
 *   - the entry is not already paired with a bank message.
 * A shop split by hand into several entries matches when they sum to the
 * message (same account, within a day).
 *
 * Pure: the store hands in its rows and two lookups.
 */

const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 1;

export interface HandEntryRow {
  id: string;
  subcategoryId: string;
  period: string;
  amountMinor: number;
  date: Date;
  note: string | null;
  cardId: string | null;
  cardLeg?: 'foreign' | null;
  foreignAmountMinor?: number | null;
  foreignCurrency?: string | null;
  deletedAt: Date | null;
}

export interface HandStateRow {
  subcategoryId: string;
  period: string;
  status: string;
  actualMinor: number | null;
  note: string | null;
  completedAt: Date | null;
}

export interface BankMessage {
  direction: 'debit' | 'credit';
  /** Home-currency figure. */
  amountMinor: number;
  /** What the bank stated in another currency (USD 2,500), if it did. */
  foreign: { minor: number; currency: string } | null;
  at: Date;
  /** The account the message names, when known. */
  accountId: string | null;
  foreignLeg: boolean;
}

export type HandMatch =
  | { kind: 'entries'; ids: string[]; subcategoryIds: string[]; period: string }
  | { kind: 'state'; subcategoryId: string; period: string };

export function findHandEntry(
  message: BankMessage,
  rows: { transactions: readonly HandEntryRow[]; states: readonly HandStateRow[] },
  lookups: {
    /** The account a line pays from / lands in. */
    lineAccount: (subcategoryId: string) => string | null;
    lineType: (subcategoryId: string) => 'income' | 'expense' | null;
    /** True when a note already carries a bank message (the entry is paired). */
    isLinked: (note: string | null) => boolean;
    /** Restrict to these lines (the user picked one on the confirm screen). */
    onlyLines?: readonly string[] | null;
  },
): HandMatch | null {
  const at = message.at.getTime();
  const near = (when: Date | null, days: number) => when != null && Math.abs(new Date(when).getTime() - at) <= days * DAY_MS;
  const moneyOut = message.direction === 'debit';
  const lineOk = (id: string) => !lookups.onlyLines || lookups.onlyLines.includes(id);

  const candidates = rows.transactions.filter((t) => {
    if (t.deletedAt != null || t.amountMinor === 0 || lookups.isLinked(t.note) || !lineOk(t.subcategoryId)) return false;
    const type = lookups.lineType(t.subcategoryId);
    if (!type) return false;
    if ((type === 'expense') === (t.amountMinor > 0) !== moneyOut) return false;
    const account = t.cardId ?? lookups.lineAccount(t.subcategoryId);
    if (message.accountId && account && account !== message.accountId) return false;
    if ((t.cardLeg === 'foreign') !== message.foreignLeg) return false;
    return near(t.date, WINDOW_DAYS);
  });
  const sameAmount = (t: HandEntryRow) =>
    Math.abs(t.amountMinor) === message.amountMinor ||
    (message.foreign != null && t.foreignAmountMinor === message.foreign.minor && t.foreignCurrency === message.foreign.currency);

  // One entry: the nearest in time wins.
  const single = candidates
    .filter(sameAmount)
    .sort((a, b) => Math.abs(new Date(a.date).getTime() - at) - Math.abs(new Date(b.date).getTime() - at))[0];
  if (single) return { kind: 'entries', ids: [single.id], subcategoryIds: [single.subcategoryId], period: single.period };

  // A month's figure ticked with the amount.
  const state = rows.states.find((st) => {
    if (st.status !== 'paid' || st.actualMinor == null || st.actualMinor !== message.amountMinor) return false;
    if (st.note?.startsWith('From SMS: ') || lookups.isLinked(st.note) || !lineOk(st.subcategoryId)) return false;
    const type = lookups.lineType(st.subcategoryId);
    if (!type || (type === 'expense') !== moneyOut) return false;
    const account = lookups.lineAccount(st.subcategoryId);
    if (message.accountId && account && account !== message.accountId) return false;
    return !message.foreignLeg && near(st.completedAt, WINDOW_DAYS);
  });
  if (state) return { kind: 'state', subcategoryId: state.subcategoryId, period: state.period };

  // A split typed as two or three entries on the same day.
  const sameDay = candidates.filter((t) => near(t.date, 1) && t.foreignAmountMinor == null);
  for (let i = 0; i < sameDay.length; i += 1) {
    for (let j = i + 1; j < sameDay.length; j += 1) {
      const pair = [sameDay[i], sameDay[j]];
      if (pair.reduce((s, t) => s + Math.abs(t.amountMinor), 0) === message.amountMinor) {
        return { kind: 'entries', ids: pair.map((t) => t.id), subcategoryIds: pair.map((t) => t.subcategoryId), period: pair[0].period };
      }
      for (let k = j + 1; k < sameDay.length; k += 1) {
        const three = [...pair, sameDay[k]];
        if (three.reduce((s, t) => s + Math.abs(t.amountMinor), 0) === message.amountMinor) {
          return { kind: 'entries', ids: three.map((t) => t.id), subcategoryIds: three.map((t) => t.subcategoryId), period: three[0].period };
        }
      }
    }
  }
  return null;
}
