/**
 * A buddy loan's story, as one timeline: the money going out, every repayment
 * with what was still owed after it, how it ended, and — while it is open — the
 * promised date still ahead.
 *
 * Derived, never stored: it reads the same rows `remainingMinor` does, so the
 * balance after each step can never disagree with the headline figure.
 */

import type { Minor } from '~/shared/lib/money';
import type { BuddyLoanDirection, BuddyLoanStatus } from './buddyLoans';

export interface HistoryLoan {
  amountMinor: Minor;
  direction: BuddyLoanDirection;
  lentOn: Date;
  dueOn: Date | null;
  status: BuddyLoanStatus;
  closedOn: Date | null;
  method: string;
  note: string | null;
  imageUri: string | null;
}

export interface HistoryRepayment {
  id: string;
  amountMinor: Minor;
  paidOn: Date;
  note: string | null;
  imageUri: string | null;
}

export type HistoryEvent =
  | { kind: 'start'; on: Date; amountMinor: Minor; balanceAfter: Minor; note: string | null; imageUri: string | null }
  | {
      kind: 'repayment';
      id: string;
      on: Date;
      amountMinor: Minor;
      /** Still owed once this one landed; 0 when it cleared the debt. */
      balanceAfter: Minor;
      /** 1-based, in the order they were paid. */
      number: number;
      /** Days from the money going out to this repayment. */
      daysIn: number;
      note: string | null;
      imageUri: string | null;
    }
  | {
      kind: 'closed';
      on: Date;
      status: 'paid' | 'written_off';
      /** What was still owed when it was closed — settled or lost, by status. */
      amountMinor: Minor;
      daysIn: number;
    }
  | { kind: 'due'; on: Date; balanceAfter: Minor };

const DAY = 86_400_000;

function dayIndex(date: Date): number {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
}

function daysBetween(from: Date, to: Date): number {
  return Math.max(0, dayIndex(to) - dayIndex(from));
}

/** Oldest first — read top to bottom it is the loan's life in order. */
export function loanHistory(loan: HistoryLoan, repayments: readonly HistoryRepayment[]): HistoryEvent[] {
  const events: HistoryEvent[] = [
    {
      kind: 'start',
      on: loan.lentOn,
      amountMinor: loan.amountMinor,
      balanceAfter: loan.amountMinor,
      note: loan.note,
      imageUri: loan.imageUri,
    },
  ];

  let balance = loan.amountMinor;
  const ordered = [...repayments].sort((a, b) => a.paidOn.getTime() - b.paidOn.getTime());
  ordered.forEach((r, i) => {
    balance = Math.max(0, balance - r.amountMinor);
    events.push({
      kind: 'repayment',
      id: r.id,
      on: r.paidOn,
      amountMinor: r.amountMinor,
      balanceAfter: balance,
      number: i + 1,
      daysIn: daysBetween(loan.lentOn, r.paidOn),
      note: r.note,
      imageUri: r.imageUri,
    });
  });

  if (loan.status !== 'outstanding') {
    const on = loan.closedOn ?? ordered[ordered.length - 1]?.paidOn ?? loan.lentOn;
    events.push({
      kind: 'closed',
      on,
      status: loan.status,
      amountMinor: balance,
      daysIn: daysBetween(loan.lentOn, on),
    });
  } else if (loan.dueOn) {
    events.push({ kind: 'due', on: loan.dueOn, balanceAfter: balance });
  }

  return events;
}

/** The same person, case- and space-insensitive — as `groupLoansByPerson`. */
function personKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface PersonLoanLine<L> {
  loan: L;
  backMinor: Minor;
  leftMinor: Minor;
}

export interface PersonLedger<L> {
  /** Newest first. */
  lines: PersonLoanLine<L>[];
  gaveMinor: Minor;
  tookMinor: Minor;
  /** Positive: they owe me. Negative: I owe them. Open loans only. */
  netMinor: Minor;
  openCount: number;
}

/**
 * Every loan with one person, newest first, and where the two of you stand.
 *
 * Net is open money only: what they still owe on loans I gave, less what I
 * still owe on loans I took. Written-off loans count as nothing left.
 */
export function personLedger<
  L extends { id: string; personName: string; amountMinor: Minor; direction: BuddyLoanDirection; status: BuddyLoanStatus; lentOn: Date },
>(
  loans: readonly L[],
  repayments: readonly { loanId: string; amountMinor: Minor }[],
  personName: string,
): PersonLedger<L> {
  const key = personKey(personName);
  const backByLoan = new Map<string, Minor>();
  for (const r of repayments) backByLoan.set(r.loanId, (backByLoan.get(r.loanId) ?? 0) + r.amountMinor);

  const lines = loans
    .filter((l) => personKey(l.personName) === key)
    .sort((a, b) => b.lentOn.getTime() - a.lentOn.getTime())
    .map((loan) => {
      const backMinor = backByLoan.get(loan.id) ?? 0;
      const leftMinor = loan.status === 'outstanding' ? Math.max(0, loan.amountMinor - backMinor) : 0;
      return { loan, backMinor, leftMinor };
    });

  let gaveMinor = 0;
  let tookMinor = 0;
  let netMinor = 0;
  let openCount = 0;
  for (const { loan, leftMinor } of lines) {
    if (loan.direction === 'lent') gaveMinor += loan.amountMinor;
    else tookMinor += loan.amountMinor;
    if (loan.status === 'outstanding') {
      openCount += 1;
      netMinor += loan.direction === 'lent' ? leftMinor : -leftMinor;
    }
  }
  return { lines, gaveMinor, tookMinor, netMinor, openCount };
}
