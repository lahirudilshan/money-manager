/**
 * An account's ledger laid out the way a bank statement reads: month by month,
 * newest first, every movement carrying the balance it left behind.
 *
 * Built on `periodFlow`, so each month's opening, in, out and closing are the
 * same figures the account screen shows, and one month's closing is always the
 * next month's opening.
 */

import { chainOrder } from './balanceChain';
import { UNRECORDED_PER_BANK, periodsBetween, periodFlow, type AccountLedger, type Movement } from './accountLedger';
import type { Minor } from '~/shared/lib/money';

export interface StatementLine {
  movement: Movement;
  /** What the account held straight after this movement. */
  balanceAfterMinor: Minor;
}

export interface StatementMonth {
  period: string;
  openingMinor: Minor;
  inMinor: Minor;
  outMinor: Minor;
  closingMinor: Minor;
  /** Newest first, matching the ledger's own order. */
  lines: StatementLine[];
}

/**
 * Every month from `currentPeriod` back to `startPeriod`, newest first.
 *
 * Quiet months are kept, not skipped: a month with nothing in it still has an
 * opening and a closing, and leaving it out would make the statement look as
 * though money jumped between two non-adjacent months.
 */
export function ledgerStatement(
  ledger: AccountLedger,
  startPeriod: string,
  currentPeriod: string,
): StatementMonth[] {
  if (startPeriod > currentPeriod) return [];
  return periodsBetween(startPeriod, currentPeriod)
    .reverse()
    .map((period) => {
      const flow = periodFlow(ledger, period);
      let balance = flow.closingMinor;
      const lines = flow.movements.map((movement) => {
        const line = { movement, balanceAfterMinor: balance };
        balance -= movement.amountMinor;
        return line;
      });
      return {
        period,
        openingMinor: flow.openingMinor,
        inMinor: flow.inMinor,
        outMinor: flow.outMinor,
        closingMinor: flow.closingMinor,
        lines,
      };
    });
}

/**
 * The movements of one month with the balance after each — the account
 * screen's month list.
 */
export function monthStatement(ledger: AccountLedger, period: string): StatementMonth {
  return ledgerStatement(ledger, period, period)[0];
}

/**
 * An account number broken into groups of four so it can be read aloud or
 * checked against a banking app: "138020174150" → "1380 2017 4150".
 *
 * Only an all-digit number is grouped. One the user typed with its own dashes
 * or letters is shown exactly as typed, since that IS how their bank prints it.
 */
export function formatAccountNumber(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const compact = trimmed.replace(/\s+/g, '');
  if (!/^\d+$/.test(compact)) return trimmed;
  return compact.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** When a movement happened; an undated one sits at the start of its month. */
function movementTime(m: Movement): number {
  if (m.date) return new Date(m.date).getTime();
  const [year, month] = m.period.split('-').map(Number);
  return new Date(year, month - 1, 1).getTime();
}

/** What the account held, by its own records, at a moment in the past. */
export function balanceAt(ledger: AccountLedger, at: Date): Minor {
  const t = at.getTime();
  let after = 0;
  for (const m of ledger.movements) if (movementTime(m) > t) after += m.amountMinor;
  return ledger.balanceMinor - after;
}

export interface BankCheck {
  /** The balance the bank stated in its latest message. */
  bankMinor: Minor;
  at: Date;
  /** What Dayly's own records say the account held at that same moment. */
  appMinor: Minor;
  /** bank − app: zero when they agree; the correction "use bank's balance" books. */
  gapMinor: Minor;
  /**
   * The bank's PREVIOUS alert, if any. With "Always match the bank" on, the
   * records were corrected to the bank there, so anything unrecorded up to it
   * is already inside `appMinor` — only what falls after it is open.
   */
  previousAt?: Date | null;
}

/**
 * Dayly's balance against the bank's most recent SMS balance, compared AT THE
 * MESSAGE'S TIME — so entries recorded after the message do not count as a
 * mismatch. Null when the bank has never stated this balance.
 *
 * Nothing here moves a balance: the bank's figure is only shown, and the user
 * decides whether to adopt it.
 */
export function bankCheck(
  ledger: AccountLedger,
  checkpoints: readonly { balanceMinor: Minor; at: Date; source?: string | null; amountMinor?: Minor | null }[],
): BankCheck | null {
  /*
   * The bank's LATEST figure: the latest moment, and within it the alert the
   * others chain into (balance − amount = the previous one's balance) — not
   * whichever SMS happened to arrive last. Without amounts, the last listed.
   */
  const sms = checkpoints.filter((cp) => cp.source === 'sms');
  if (sms.length === 0) return null;
  const lastAt = Math.max(...sms.map((cp) => new Date(cp.at).getTime()));
  const atLast = sms.filter((cp) => new Date(cp.at).getTime() === lastAt);
  const before = sms.filter((cp) => new Date(cp.at).getTime() < lastAt);
  const prev = before.length ? before.reduce((a, b) => (new Date(b.at).getTime() >= new Date(a.at).getTime() ? b : a)) : null;
  const chained = atLast.length > 1 ? chainOrder(atLast, prev?.balanceMinor ?? null) : null;
  const latest = chained ? chained[chained.length - 1]! : atLast[atLast.length - 1]!;
  const at = new Date(latest.at);
  /*
   * What the RECORDS say, not the matched figure: with "Always match the bank"
   * on, a correction at this very alert closes the gap, and counting it would
   * make every account look verified. Only this alert's correction is left
   * out — earlier ones are what the balance carried into it. The FIRST alert's
   * correction is the account's starting balance, not something missing.
   */
  const hasEarlier = checkpoints.some((cp) => cp.source === 'sms' && new Date(cp.at).getTime() < at.getTime());
  let correction = 0;
  for (const m of hasEarlier ? ledger.movements : []) {
    if (m.kind === 'adjustment' && m.label === UNRECORDED_PER_BANK && m.date && new Date(m.date).getTime() === at.getTime()) {
      correction += m.amountMinor;
    }
  }
  /*
   * A balance the user TYPED after this alert settles everything before it:
   * the ledger is set to it, and only what was recorded since moves it on.
   * Measuring at the alert's moment ignored that — Salary and Loan, both typed
   * on 1 Dec to exactly the bank's figure, still showed "+264.9K missing" and
   * "1K less at bank". Then the question is whether the typed balance agrees
   * with the bank: what it implies the account held at the alert.
   */
  const typedAfter = checkpoints.some(
    (cp) => cp.source === 'manual' && new Date(cp.at).getTime() > at.getTime(),
  );
  const appMinor = typedAfter
    ? ledger.balanceMinor -
      ledger.movements
        .filter((m) => m.kind !== 'adjustment' && movementTime(m) > at.getTime())
        .reduce((sum, m) => sum + m.amountMinor, 0)
    : balanceAt(ledger, at) - correction;
  return {
    bankMinor: latest.balanceMinor,
    at,
    appMinor,
    gapMinor: latest.balanceMinor - appMinor,
    previousAt: prev ? new Date(prev.at) : null,
  };
}
