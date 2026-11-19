/**
 * Turning a detected bank message into a LOAN rather than an expense.
 *
 * ## Why this exists
 *
 * Money sent to a friend who asked for a loan is not spending — it is an asset
 * that is coming back. Every confirm path in the review screen writes a
 * `transactions` row, so the only choices were to log the transfer as an
 * expense (overstating the month by the whole amount) or dismiss the message
 * (losing the record entirely). Neither is what happened in the world.
 *
 * ## What the bank can and cannot tell us
 *
 * The amount and the date come from the message. The PERSON does not: a CEFTS
 * transfer parses to `merchant: "CEFTS Outward Transfer"` — the channel the
 * bank used — even when the raw text names the payee. So the person is always
 * asked for, and a loan cannot be saved without one.
 *
 * The FORM itself lives in `components/LoanFields`, shared with the add-on's own
 * "New loan" sheet. What remains here is the pair of rules the review screen
 * needs before that form is ever shown: whether to offer the action at all, and
 * which way the money went.
 */

/** The direction of the money, from the user's point of view. */
export type LoanDirection = 'lent' | 'borrowed';

/**
 * Whether to offer "this was a loan" for a given message.
 *
 * Transfers only. A card purchase at a supermarket is not a loan, and putting
 * the action on every message would make it noise on the ninety-nine that are
 * ordinary spending — the review sheet's job is to make the common case one
 * tap, not to list every possibility.
 *
 * `transfer_in` counts too: money arriving can be someone repaying, or the user
 * BORROWING, which the add-on tracks in the same book.
 */
export function offersLoanAction(kind: string, miniAppEnabled: boolean): boolean {
  if (!miniAppEnabled) return false;
  return kind === 'transfer_out' || kind === 'transfer_in';
}

/**
 * Which way the money went, judged from the message.
 *
 * Money leaving is lending; money arriving is borrowing. Only a default — the
 * user can flip it, because a credit can equally be a friend paying back a loan
 * the user already recorded.
 */
export function defaultDirection(kind: string): LoanDirection {
  return kind === 'transfer_in' ? 'borrowed' : 'lent';
}

/*
 * ─── Paying a loan BACK from a bank message ─────────────────────────────────
 *
 * A transfer can just as well SETTLE a loan as start one. Money leaving after
 * the user borrowed (a friend covered a shared dinner) is the user paying them
 * back; money arriving after the user lent is the friend paying back. Treating
 * either as a fresh loan in the other direction — what the review screen did —
 * left the original debt open AND invented a second one the other way.
 */

/** The minimum a loan row needs for matching — the store's rows satisfy it. */
export interface RepayableLoanLike {
  id: string;
  personName: string;
  amountMinor: number;
  direction: LoanDirection;
  status: 'outstanding' | 'paid' | 'written_off';
  lentOn: Date;
}

export interface RepaymentRowLike {
  loanId: string;
  amountMinor: number;
}

/** One open loan this message could pay down. */
export interface RepayableLoan {
  loanId: string;
  personName: string;
  direction: LoanDirection;
  remainingMinor: number;
  lentOn: Date;
}

/**
 * Which existing loans a message of this kind can settle.
 *
 * Money OUT settles what the user BORROWED; money IN settles what they LENT.
 * Anything that is not a transfer settles nothing — a card purchase is never
 * a friend being paid back.
 */
export function settlesDirection(kind: string): LoanDirection | null {
  if (kind === 'transfer_out') return 'borrowed';
  if (kind === 'transfer_in') return 'lent';
  return null;
}

const personKey = (name: string) => name.trim().toLowerCase();

/**
 * Every open loan this message could pay down, oldest first — the order a
 * repayment is applied in. Optionally narrowed to one person.
 */
export function repayableLoans(
  kind: string,
  loans: readonly RepayableLoanLike[],
  repayments: readonly RepaymentRowLike[],
  personName?: string,
): RepayableLoan[] {
  const direction = settlesDirection(kind);
  if (!direction) return [];
  const who = personName != null ? personKey(personName) : null;

  const repaidByLoan = new Map<string, number>();
  for (const r of repayments) {
    repaidByLoan.set(r.loanId, (repaidByLoan.get(r.loanId) ?? 0) + r.amountMinor);
  }

  return loans
    .filter((loan) => loan.status === 'outstanding' && loan.direction === direction)
    .filter((loan) => who === null || personKey(loan.personName) === who)
    .map((loan) => ({
      loanId: loan.id,
      personName: loan.personName.trim(),
      direction: loan.direction,
      remainingMinor: Math.max(0, loan.amountMinor - (repaidByLoan.get(loan.id) ?? 0)),
      lentOn: loan.lentOn,
    }))
    .filter((loan) => loan.remainingMinor > 0)
    .sort((a, b) => a.lentOn.getTime() - b.lentOn.getTime());
}

/**
 * The ONE loan repayment a message most likely is, or null.
 *
 * Only an EXACT match on what is still owed counts — on a single loan, or on a
 * person's whole open balance in that direction. A near amount is a guess the
 * user would have to second-guess, and the card offers it as a one-tap "yes".
 * Two different people owed the same figure is ambiguous, so nothing is
 * suggested; the review screen still lists both.
 */
export function suggestedRepayment(
  kind: string,
  amountMinor: number,
  loans: readonly RepayableLoanLike[],
  repayments: readonly RepaymentRowLike[],
): { personName: string; direction: LoanDirection; owedMinor: number } | null {
  if (amountMinor <= 0) return null;
  const open = repayableLoans(kind, loans, repayments);
  if (open.length === 0) return null;

  const totals = new Map<string, { personName: string; total: number; single: boolean }>();
  for (const loan of open) {
    const key = personKey(loan.personName);
    const entry = totals.get(key) ?? { personName: loan.personName, total: 0, single: false };
    entry.total += loan.remainingMinor;
    if (loan.remainingMinor === amountMinor) entry.single = true;
    totals.set(key, entry);
  }

  const hits = [...totals.values()].filter((p) => p.single || p.total === amountMinor);
  if (hits.length !== 1) return null;
  const hit = hits[0];
  return {
    personName: hit.personName,
    direction: open[0].direction,
    owedMinor: hit.total,
  };
}

/**
 * Split one repayment across a person's open loans, oldest first.
 *
 * Paying back 5,400 to someone who is owed 3,000 and 2,400 closes both. When a
 * single loan matches the figure exactly it takes the whole payment, so paying
 * back "the dinner" does not partly settle an older, unrelated loan instead.
 * Returns null when the payment is more than the person is owed — that is not
 * a repayment the book can hold, and the caller says so.
 */
export function allocateRepayment(
  amountMinor: number,
  open: readonly RepayableLoan[],
): { loanId: string; amountMinor: number }[] | null {
  if (amountMinor <= 0) return null;
  const total = open.reduce((sum, loan) => sum + loan.remainingMinor, 0);
  if (amountMinor > total) return null;

  const exact = open.find((loan) => loan.remainingMinor === amountMinor);
  if (exact) return [{ loanId: exact.loanId, amountMinor }];

  const parts: { loanId: string; amountMinor: number }[] = [];
  let left = amountMinor;
  for (const loan of open) {
    if (left <= 0) break;
    const take = Math.min(left, loan.remainingMinor);
    parts.push({ loanId: loan.loanId, amountMinor: take });
    left -= take;
  }
  return parts;
}
