/**
 * What each account HOLDS — a running balance built from every month on record.
 *
 * ## Why this exists
 *
 * The balance used to be `opening + funded − spent`, all three read from the
 * month on screen:
 *
 *   - `funded` came from the `fundings` table, which nothing in the UI writes,
 *     so it was always zero. The real "I moved the money" signal is the
 *     per-account tick in `account_transfers`, and the balance never read it;
 *   - `spent` was only the viewed month, so last month's spending vanished the
 *     moment the month rolled over, and paging between months changed what an
 *     account claimed to hold;
 *   - the opening balance had no field to set it, so every account opened at 0.
 *
 * Together that made every account read `0 − this month's spending`: negative,
 * and different on every month. A bank balance does not behave like that.
 *
 * ## The model
 *
 * A balance is a ledger: one signed movement per real money event, summed from
 * the month the account started being tracked up to today.
 *
 *   + opening balance          what was there before tracking began
 *   + income                   salary (Income screen) and income lines landing
 *   + transfer in              the dashboard's "money to move" tick
 *   − transfer out             the same move, leaving the funding account
 *   − bill                     a dated bill paid (its actual, else its plan)
 *   − spend                    each entry on an everyday-spending line
 *   + credit                   an entry logged against an income line
 *
 * Every figure is in the ACCOUNT's own currency: plans are in the home currency
 * and are converted through the supplied `toAccount`, while a stored transfer
 * amount is already what arrived in that account.
 *
 * Pure: no store, no database. The selector feeds it rows; tests feed it
 * fixtures; both get the same answer.
 */

import { EXTERNAL_SOURCE } from '~/db/schema';
import { appliesToPeriod, billActual, periodKey, shiftPeriod } from '~/features/budget/logic/planning';
import { isDeclaredTwin } from '~/features/budget/logic/foreignPlan';
import type { Minor } from '~/shared/lib/money';
import { chainOrder } from './balanceChain';

/**
 * The label of the correction "Always match the bank" books when the bank's
 * balance differs from the records. Checks that VERIFY the records
 * (`bankCheck`, `bankGapsFor`) look past it, or matching would hide every gap.
 */
export const UNRECORDED_PER_BANK = 'Unrecorded — per bank';

export type MovementKind =
  | 'opening'
  | 'income'
  | 'transfer_in'
  | 'transfer_out'
  | 'bill'
  | 'spend'
  | 'credit'
  /** The gap between what the app worked out and what the bank reported. */
  | 'adjustment';

export interface Movement {
  cardId: string;
  period: string;
  kind: MovementKind;
  /** Signed, in the account's own currency: + money arrived, − money left. */
  amountMinor: Minor;
  label: string;
  /** When it happened, if known — orders the movement list. */
  date: Date | null;
  /** The budget line it came from, for bills, spends and credits. */
  subcategoryId?: string;
  /** The logged payment behind it, when there is one — opens its detail. */
  transactionId?: string;
  /** The hand-recorded or bank-confirmed move this came from, so it can be undone. */
  moveId?: string;
  /** The buddy loan behind it (the loan itself, or a repayment on it). */
  buddyLoanId?: string;
}

export interface LedgerAccount {
  id: string;
  openingBalanceMinor: Minor;
  /** "YYYY-MM" tracking starts — movements before it are inside the opening. */
  startPeriod: string;
  /** ISO code the account holds. Optional for callers that predate it. */
  currency?: string | null;
  /**
   * The currency of the card's SECOND leg (DFCC USD ...7427 behind rupee
   * ...5584). When set, that leg gets a ledger of its own under
   * `foreignLegId(id)`, in that currency.
   */
  foreignCurrency?: string | null;
}

/**
 * The ledger key of a card's foreign-currency leg.
 *
 * One card, two balances: the rupee leg keeps the card's id, the USD leg is
 * this. Its movements are in the leg's own currency and anchored to the
 * "Your bal is USD…" the bank reports for that number.
 */
/** A move's note as a label. ATM moves filed before 2026-12-04 read "Cash · HNB ATM Withdrawal"; the bank's words alone say it. */
function moveLabel(note: string | null | undefined): string {
  return (note ?? '').replace(/^Cash · /, '');
}

export function foreignLegId(cardId: string): string {
  return `${cardId}::foreign`;
}

export interface LedgerLine {
  id: string;
  name: string;
  type: 'income' | 'expense';
  frequency: 'monthly' | 'one_time' | 'yearly' | 'ongoing';
  plannedMinor: Minor;
  planTargetMinor: Minor | null;
  onceInPeriod: string | null;
  createdAt: Date;
  /** Already resolved: the line's own account, else its category's. */
  cardId: string | null;
  /**
   * The credit card this line pays off. Every payment on the line also lands
   * on that card (its owed balance drops), so paying a card is a move from the
   * bank to the card — see `subcategories.paysCardId`.
   */
  paysCardId?: string | null;
}

export interface LedgerState {
  subcategoryId: string;
  period: string;
  status: string;
  actualMinor: Minor | null;
  /** What the tick cost, frozen at the time; null on older rows. */
  paidAmountMinor?: Minor | null;
  /**
   * The account that really paid, pinned when the line's account changed
   * later; null/absent = the line's account.
   */
  cardId?: string | null;
  /**
   * When the payment happened, when known — a bill confirmed from a bank SMS
   * happened at the message's time, not when the user tapped confirm (which
   * would put it AFTER the bank's balance that already includes it).
   */
  eventAt?: Date | null;
  updatedAt?: Date | null;
}

export interface LedgerTransaction {
  id: string;
  subcategoryId: string;
  period: string;
  name: string;
  /**
   * Signed as the LINE sees it: positive is a payment on an expense line (or
   * money received on an income line); negative is a refund of either.
   */
  amountMinor: Minor;
  date: Date;
  /** The account it moved through, when not the line's own. */
  cardId?: string | null;
  /** 'foreign' = the card's other-currency leg — see `foreignLegId`. */
  cardLeg?: string | null;
  /** What the bank moved, in the message's own currency, when not home. */
  foreignAmountMinor?: Minor | null;
  /** ISO code of `foreignAmountMinor`. */
  foreignCurrency?: string | null;
}

export interface LedgerTransfer {
  cardId: string;
  period: string;
  status: string;
  /** What was moved, in the RECEIVING account's currency. Null on old rows. */
  amountMinor: Minor | null;
  /** What a bank message confirmed, when the tick was automatic. */
  matchedAmountMinor: Minor | null;
  transferredAt: Date | null;
  /** Where the money came from — a card id, 'external', or null (legacy: the salary account). */
  fromCardId?: string | null;
}

/** What an account held at a moment — the bank's own figure. */
export interface LedgerCheckpoint {
  cardId: string;
  /** In the account's own currency. */
  balanceMinor: Minor;
  at: Date;
  source?: 'sms' | 'manual';
  /** What the bank's message was about, for the statement line. */
  note?: string | null;
  /** 'foreign' = the figure is for the card's foreign-currency leg. */
  leg?: string | null;
  /** The alert's own signed movement — orders same-moment alerts (`chainOrder`). */
  amountMinor?: Minor | null;
}

/** A move the bank confirmed between two of the user's accounts. */
export interface LedgerMove {
  fromCardId: string | null;
  toCardId: string;
  period: string;
  /** What arrived, in the receiving account's currency. */
  amountMinor: Minor;
  /** What left, in the sending account's currency, when known. */
  sentMinor: Minor | null;
  date: Date | null;
  /** 'foreign' when an end is the second-currency leg — see accountMoves. */
  fromLeg?: string | null;
  toLeg?: string | null;
  note?: string | null;
  id?: string;
}

export interface LedgerIncome {
  id: string;
  name: string;
  /** Home currency. */
  amountMinor: Minor;
  cardId: string | null;
  isActive: boolean;
}

export interface LedgerBuddyLoan {
  id: string;
  personName: string;
  amountMinor: Minor;
  direction: 'lent' | 'borrowed';
  lentOn: Date;
  cardId: string | null;
  cardLeg?: string | null;
  accountAmountMinor?: Minor | null;
}

export interface LedgerBuddyRepayment {
  loanId: string;
  amountMinor: Minor;
  paidOn: Date;
  cardId: string | null;
  cardLeg?: string | null;
  accountAmountMinor?: Minor | null;
}

export interface LedgerInput {
  accounts: readonly LedgerAccount[];
  lines: readonly LedgerLine[];
  states: readonly LedgerState[];
  transactions: readonly LedgerTransaction[];
  transfers: readonly LedgerTransfer[];
  /** Bank-confirmed moves between the user's own accounts. Optional for callers that predate them. */
  moves?: readonly LedgerMove[];
  /** Balances the bank reported (or the user typed), each true at a moment. */
  checkpoints?: readonly LedgerCheckpoint[];
  /**
   * Accounts (card ids, both legs) the user asked to ALWAYS match the bank:
   * every SMS balance anchors them, the difference booked as "Unrecorded —
   * per bank". For an account whose categories the user does not track.
   */
  alwaysMatchBank?: ReadonlySet<string>;
  incomes: readonly LedgerIncome[];
  /** Tracked account movements attached to buddy loans and repayments. */
  buddyLoans?: readonly LedgerBuddyLoan[];
  buddyRepayments?: readonly LedgerBuddyRepayment[];
  /** Where moved money comes FROM — usually the salary account. */
  sourceCardId: string | null;
  /** The month "now" falls in. Nothing after it has happened yet. */
  currentPeriod: string;
  /** Home-currency minor units into one account's currency. */
  toAccount: (homeMinor: Minor, cardId: string) => Minor;
  /** One account's currency back into home-currency minor units. */
  toHome: (accountMinor: Minor, cardId: string) => Minor;
}

export interface AccountLedger {
  cardId: string;
  /** What the account holds now, in its own currency. */
  balanceMinor: Minor;
  /** Every movement, newest first. */
  movements: Movement[];
  /**
   * Set when no balance was ever typed and the account starts from the bank's
   * own figure in one of its alerts (see buildLedgers). Null otherwise.
   */
  startedFromBank?: { at: Date; balanceMinor: Minor } | null;
}

/** The card a ledger id belongs to — the foreign leg's card too. */
export function cardOfLeg(legId: string): string {
  return legId.endsWith('::foreign') ? legId.slice(0, -'::foreign'.length) : legId;
}

/**
 * What one dated bill costs when paid with no figure typed.
 *
 * A yearly line with a saving plan stores the MONTHLY set-aside as its plan and
 * the real bill as `planTargetMinor` — paying it moves the whole premium, not
 * one month of saving towards it.
 */
export function faceValue(
  line: Pick<LedgerLine, 'frequency' | 'plannedMinor' | 'planTargetMinor'>,
): Minor {
  if (isSavingPlan(line)) return line.planTargetMinor!;
  return line.plannedMinor;
}

/** A yearly bill saved for month by month — see `faceValue`. */
export function isSavingPlan(line: Pick<LedgerLine, 'frequency' | 'planTargetMinor'>): boolean {
  return line.frequency === 'yearly' && line.planTargetMinor != null;
}

/**
 * The plan for one account in one month, in the HOME currency — what the
 * dashboard asks the user to move there.
 *
 * Shared with `selectAccountTransfers` so "money to move" and the transfer a
 * tick records can never be two different numbers.
 *
 *   - a one-time line counts only in its own month;
 *   - a yearly line asks for a twelfth — the same monthly figure the board
 *     plans — unless it carries a saving plan, whose plan is already monthly;
 *   - income lines are money arriving, never money to move.
 */
export function plannedForAccount(
  lines: readonly LedgerLine[],
  cardId: string,
  period: string,
): Minor {
  let total = 0;
  for (const line of lines) {
    if (line.cardId !== cardId || line.type === 'income') continue;
    total += monthlyPlanOf(line, period);
  }
  return total;
}

/** One line's monthly plan in a given month — 0 when it does not apply. */
export function monthlyPlanOf(
  line: Pick<LedgerLine, 'frequency' | 'plannedMinor' | 'planTargetMinor' | 'onceInPeriod' | 'createdAt'>,
  period: string,
): Minor {
  const applies = appliesToPeriod(
    {
      id: '',
      name: '',
      plannedMinor: line.plannedMinor,
      status: 'pending',
      frequency: line.frequency,
      period: line.onceInPeriod ?? periodKey(line.createdAt),
    },
    period,
  );
  if (!applies) return 0;
  if (line.frequency === 'yearly' && line.planTargetMinor == null) {
    return Math.round(line.plannedMinor / 12);
  }
  return line.plannedMinor;
}

/** Every "YYYY-MM" from `from` to `to`, inclusive. Empty when from > to. */
export function periodsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let cursor = from;
  // Bounded: a corrupt period must not spin forever.
  for (let i = 0; i < 1200 && cursor <= to; i++) {
    out.push(cursor);
    cursor = shiftPeriod(cursor, 1);
  }
  return out;
}

/**
 * Where moved money comes from: the account income lands in.
 *
 * An explicit choice wins while it still names a live account. Otherwise the
 * account receiving the most active income — on a normal board, the salary
 * account. Null when no income names an account, in which case transfers are
 * treated as arriving from outside the app (nothing is debited).
 */
export function resolveSourceCardId(options: {
  accountIds: readonly string[];
  incomes: readonly LedgerIncome[];
  incomeLines: readonly LedgerLine[];
  chosenCardId?: string | null;
}): string | null {
  const { accountIds, incomes, incomeLines, chosenCardId } = options;
  const live = new Set(accountIds);
  if (chosenCardId && live.has(chosenCardId)) return chosenCardId;

  const byCard = new Map<string, Minor>();
  for (const income of incomes) {
    if (!income.isActive || !income.cardId || !live.has(income.cardId)) continue;
    byCard.set(income.cardId, (byCard.get(income.cardId) ?? 0) + income.amountMinor);
  }
  for (const line of incomeLines) {
    if (line.type !== 'income' || !line.cardId || !live.has(line.cardId)) continue;
    byCard.set(line.cardId, (byCard.get(line.cardId) ?? 0) + line.plannedMinor);
  }

  let best: string | null = null;
  let bestAmount = 0;
  for (const [cardId, amount] of byCard) {
    if (amount > bestAmount || (amount === bestAmount && best != null && cardId < best)) {
      best = cardId;
      bestAmount = amount;
    }
  }
  return best;
}

/**
 * Every money movement on record, per account.
 *
 * Movements outside an account's tracked window (before its start, after the
 * current month) are dropped: the first are already inside its opening
 * balance, the second have not happened.
 */
export function buildLedgers(input: LedgerInput): Map<string, AccountLedger> {
  const { lines, states, transactions, transfers, incomes, currentPeriod } = input;
  // Each foreign-currency leg is an account of its own, in its own currency.
  const accounts: LedgerAccount[] = [];
  for (const account of input.accounts) {
    accounts.push(account);
    const foreign = account.foreignCurrency?.trim().toUpperCase();
    if (!foreign || foreign === account.currency?.trim().toUpperCase()) continue;
    accounts.push({
      id: foreignLegId(account.id),
      openingBalanceMinor: 0,
      startPeriod: account.startPeriod,
      currency: foreign,
    });
  }
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const movements: Movement[] = [];

  const inWindow = (cardId: string | null, period: string): cardId is string => {
    if (!cardId) return false;
    const account = accountById.get(cardId);
    if (!account) return false;
    return period >= account.startPeriod && period <= currentPeriod;
  };

  const push = (m: Movement) => {
    if (m.amountMinor === 0) return;
    if (!inWindow(m.cardId, m.period)) return;
    movements.push(m);
  };

  const accountMovement = (
    cardId: string | null,
    cardLeg: string | null | undefined,
    exactMinor: Minor | null | undefined,
    homeMinor: Minor,
  ): { cardId: string; amountMinor: Minor } | null => {
    if (!cardId) return null;
    const ledgerCardId = cardLeg === 'foreign' ? foreignLegId(cardId) : cardId;
    const amountMinor =
      exactMinor ?? (cardLeg === 'foreign' ? null : input.toAccount(homeMinor, ledgerCardId));
    return amountMinor == null ? null : { cardId: ledgerCardId, amountMinor: Math.abs(amountMinor) };
  };

  const loanById = new Map((input.buddyLoans ?? []).map((loan) => [loan.id, loan]));
  for (const loan of input.buddyLoans ?? []) {
    const movement = accountMovement(
      loan.cardId,
      loan.cardLeg,
      loan.accountAmountMinor,
      loan.amountMinor,
    );
    if (!movement) continue;
    const amountMinor = (loan.direction === 'lent' ? -1 : 1) * movement.amountMinor;
    push({
      cardId: movement.cardId,
      period: calendarPeriod(loan.lentOn),
      kind: amountMinor > 0 ? 'transfer_in' : 'transfer_out',
      amountMinor,
      label: loan.direction === 'lent' ? `Loan to ${loan.personName}` : `Loan from ${loan.personName}`,
      date: loan.lentOn,
      buddyLoanId: loan.id,
    });
  }

  for (const repayment of input.buddyRepayments ?? []) {
    const loan = loanById.get(repayment.loanId);
    if (!loan) continue;
    const movement = accountMovement(
      repayment.cardId,
      repayment.cardLeg,
      repayment.accountAmountMinor,
      repayment.amountMinor,
    );
    if (!movement) continue;
    const amountMinor = (loan.direction === 'lent' ? 1 : -1) * movement.amountMinor;
    push({
      cardId: movement.cardId,
      period: calendarPeriod(repayment.paidOn),
      kind: amountMinor > 0 ? 'transfer_in' : 'transfer_out',
      amountMinor,
      label: loan.direction === 'lent' ? `Repayment from ${loan.personName}` : `Repayment to ${loan.personName}`,
      date: repayment.paidOn,
      buddyLoanId: loan.id,
    });
  }

  // ── Entries: each logged payment moves money on the day it happened ──────
  const entriesByLinePeriod = new Map<string, LedgerTransaction[]>();
  for (const txn of transactions) {
    const key = `${txn.subcategoryId}|${txn.period}`;
    const list = entriesByLinePeriod.get(key);
    if (list) list.push(txn);
    else entriesByLinePeriod.set(key, [txn]);
  }
  /*
   * Income that LANDED in a calendar month, whatever budget month it is for.
   * The 26 Nov salary is December's (`paymentMonth`), so November's "received"
   * tick found no November entry and booked the plan (820,625) on the rupee
   * leg — on top of the USD 2,500 the SWIFT entry had already put on the
   * dollar leg. The salary was counted twice in the account's money in.
   */
  const incomeLandedIn = new Set<string>();
  for (const txn of transactions) {
    if (!txn.date || txn.amountMinor <= 0) continue;
    if (lineById.get(txn.subcategoryId)?.type !== 'income') continue;
    incomeLandedIn.add(`${txn.subcategoryId}|${calendarPeriod(txn.date)}`);
  }

  for (const txn of transactions) {
    const line = lineById.get(txn.subcategoryId);
    if (!line) continue;
    const ownCardId = txn.cardId ?? line.cardId;
    if (!ownCardId) continue;
    /*
     * Moved on the other-currency leg: that leg's balance, never the rupee one
     * — a USD 1,800 debit once took Rs 589,950 out of Salary.
     */
    const cardId = txn.cardLeg === 'foreign' ? foreignLegId(ownCardId) : ownCardId;
    const held = accountById.get(cardId)?.currency?.toUpperCase() ?? null;
    /*
     * What the bank moved, when the message said it in this account's own
     * currency: USD 5.51 interest is +5.51 on the USD leg, exactly, not the
     * rupee figure converted back at today's rate.
     */
    const exact =
      txn.foreignAmountMinor != null && held != null && txn.foreignCurrency?.toUpperCase() === held
        ? Math.sign(txn.amountMinor || 1) * Math.abs(txn.foreignAmountMinor)
        : null;
    // A foreign-leg entry with no figure in the leg's currency cannot be placed.
    if (exact == null && txn.cardLeg === 'foreign') continue;
    const income = line.type === 'income';
    // A refund on a spending line is money coming back, whatever the line.
    const arriving = income ? txn.amountMinor > 0 : txn.amountMinor < 0;
    /*
     * The WHOLE payment, from the account of the line it was logged against.
     *
     * A split only re-allocates a payment across budget lines; the bank took
     * the full amount from one account. Charging each part to its own line's
     * account would move money between accounts that never moved.
     */
    /*
     * An account moves on the day the money moved. `txn.period` is the BUDGET
     * month the payment is for (a salary landing on 2 Nov can be October's —
     * see `paymentMonth`), which is not the month the balance changed in.
     */
    const movedIn = txn.date ? calendarPeriod(txn.date) : txn.period;
    push({
      cardId,
      period: movedIn,
      kind: arriving ? 'credit' : line.frequency === 'ongoing' ? 'spend' : 'bill',
      amountMinor: (income ? 1 : -1) * (exact ?? input.toAccount(txn.amountMinor, cardId)),
      label: txn.name,
      date: txn.date,
      subcategoryId: line.id,
      transactionId: txn.id,
    });
    pushCardPayment(line, txn.amountMinor, movedIn, txn.date);
  }

  /*
   * The other half of paying a credit card: what left the bank arrives on the
   * card, so its owed balance falls by exactly the payment. A refund of the
   * payment (negative) puts it back. Never on the card paying itself.
   */
  function pushCardPayment(line: LedgerLine, homeMinor: Minor, period: string, date: Date | null) {
    const target = line.paysCardId;
    if (!target || line.type === 'income' || target === line.cardId) return;
    push({
      cardId: target,
      period,
      kind: homeMinor >= 0 ? 'transfer_in' : 'transfer_out',
      amountMinor: input.toAccount(homeMinor, target),
      label: 'Card payment received',
      date,
      subcategoryId: line.id,
    });
  }

  // ── Dated bills ticked off without an entry: the month's single figure ────
  for (const state of states) {
    const line = lineById.get(state.subcategoryId);
    if (!line || line.frequency === 'ongoing') continue;
    // Where it was really paid from: pinned when the line later changed account.
    const paidFrom = state.cardId ?? line.cardId;
    if (!paidFrom) continue;
    // Entries already moved this month's money for the line — see `billActual`.
    const entries = entriesByLinePeriod.get(`${line.id}|${state.period}`) ?? [];
    const entryTotal = entries.reduce((sum, t) => sum + t.amountMinor, 0);
    if (entryTotal > 0) continue;
    if (line.type === 'income' && incomeLandedIn.has(`${line.id}|${state.period}`)) continue;

    const paid = state.status !== 'pending';
    if (!paid) continue;
    const typed = billActual(0, state.actualMinor);
    /*
     * A SAVING-PLAN line ticked without a figure is a month's set-aside, not a
     * payment: the money is put by in the same account until the bill falls
     * due, which is what `paidPeriodCount` counts towards the plan's progress.
     * Charging the premium on every tick took 144,000 out of a savings account
     * for a month that had only saved 16,000 towards it. The real payment is
     * recorded with its figure (typed, or confirmed from the bank's SMS).
     */
    if (typed == null && isSavingPlan(line)) continue;
    const amount = typed ?? state.paidAmountMinor ?? faceValue(line);
    const income = line.type === 'income';
    // The day it was paid, when known — a late payment for October made on
    // 2 Nov moved the account in November. Same rule as entries above.
    const paidIn = state.eventAt ? calendarPeriod(state.eventAt) : state.period;
    push({
      cardId: paidFrom,
      period: paidIn,
      kind: income ? 'income' : 'bill',
      amountMinor: (income ? 1 : -1) * input.toAccount(amount, paidFrom),
      label: line.name,
      date: state.eventAt ?? state.updatedAt ?? null,
      subcategoryId: line.id,
    });
    pushCardPayment(line, amount, paidIn, state.eventAt ?? state.updatedAt ?? null);
  }

  /*
   * Accounts the bank REPORTS on: at least one alert stated their balance.
   * For these the ledger counts facts only — what the bank confirmed, what
   * the user recorded — and none of the inferences that fill the gaps for an
   * account the app never hears about (salary assumed to land, a tick valued
   * at the plan). Those inferences are what put the user's salary account
   * 1.6 million out: the salary never lands there.
   */
  const checkpoints = (input.checkpoints ?? []).map((cp) =>
    cp.leg === 'foreign' ? { ...cp, cardId: foreignLegId(cp.cardId) } : cp,
  );
  const bankReported = new Set(
    checkpoints.filter((cp) => cp.source !== 'manual').map((cp) => cp.cardId),
  );

  // ── Moves the bank confirmed between the user's own accounts ─────────────
  const movedThisMonth = new Set<string>();
  for (const move of input.moves ?? []) {
    movedThisMonth.add(move.period);
    // Each end on its own currency leg: a USD→LKR conversion leaves the USD leg.
    const toId = move.toLeg === 'foreign' ? foreignLegId(move.toCardId) : move.toCardId;
    const fromId = move.fromCardId
      ? move.fromLeg === 'foreign'
        ? foreignLegId(move.fromCardId)
        : move.fromCardId
      : null;
    push({
      cardId: toId,
      period: move.period,
      kind: 'transfer_in',
      amountMinor: move.amountMinor,
      label: moveLabel(move.note) || 'Money moved in',
      date: move.date,
      moveId: move.id,
    });
    if (fromId && fromId !== toId) {
      const sent =
        move.sentMinor ??
        input.toAccount(input.toHome(move.amountMinor, move.toCardId), move.fromCardId!);
      push({
        cardId: fromId,
        period: move.period,
        kind: 'transfer_out',
        amountMinor: -sent,
        label: moveLabel(move.note) || 'Money moved out',
        date: move.date,
        moveId: move.id,
      });
    }
  }

  /*
   * Which ticks a bank move already accounts for. Same month first; then the
   * month before, because money for a month is moved once the salary lands —
   * late in the PREVIOUS month (Savings' LKR 74,333 moved on 30 Nov was
   * December's). Each move confirms one tick only, so a move that funded its
   * own month's tick is never reused for the next.
   */
  const unusedMoves = new Map<string, number>();
  for (const move of input.moves ?? []) {
    const key = `${move.toCardId}|${move.period}|${move.amountMinor}`;
    unusedMoves.set(key, (unusedMoves.get(key) ?? 0) + 1);
  }
  const confirmedTicks = new Set<LedgerTransfer>();
  const claim = (key: string) => {
    const left = unusedMoves.get(key) ?? 0;
    if (left <= 0) return false;
    unusedMoves.set(key, left - 1);
    return true;
  };
  const matchable = transfers.filter((t) => t.status === 'transferred' && t.matchedAmountMinor != null);
  for (const t of matchable) {
    if (claim(`${t.cardId}|${t.period}|${t.matchedAmountMinor}`)) confirmedTicks.add(t);
  }
  for (const t of matchable) {
    if (confirmedTicks.has(t)) continue;
    if (claim(`${t.cardId}|${shiftPeriod(t.period, -1)}|${t.matchedAmountMinor}`)) confirmedTicks.add(t);
  }

  // ── Transfers: the dashboard tick, in to the account and out of the source ─
  for (const transfer of transfers) {
    if (transfer.status !== 'transferred') continue;
    movedThisMonth.add(transfer.period);
    /*
     * Where it came from, as the user said when ticking. A tick from before
     * the question existed (null) comes out of the salary account, as it
     * always did; 'external' — an account not in Dayly — debits nothing here.
     */
    const source =
      transfer.fromCardId === EXTERNAL_SOURCE
        ? null
        : (transfer.fromCardId ?? input.sourceCardId);
    if (transfer.cardId === source) continue; // money already there
    /*
     * The bank's record wins over the plan. A tick is valued at the plan; when
     * a confirmed move IS that month's funding — the tick carries its amount
     * as `matchedAmountMinor` — the move already moved the money, and counting
     * the tick too would move it twice. A smaller top-up later in the month
     * confirms nothing and is counted beside the tick, not instead of it.
     */
    if (confirmedTicks.has(transfer)) continue;
    const arrived =
      transfer.amountMinor ??
      transfer.matchedAmountMinor ??
      input.toAccount(plannedForAccount(lines, transfer.cardId, transfer.period), transfer.cardId);
    /*
     * A tick is something the USER recorded, so it moves money on both sides,
     * bank-reported or not. It used to be skipped on an account whose alerts
     * carry a balance, because that balance was booked and the tick would
     * double it; balances from SMS no longer move an account (2026-11-30), so
     * skipping it left Savings credited and Salary never debited. A move the
     * bank confirms still replaces the tick — see `matchedAmountMinor` above.
     */
    {
      push({
        cardId: transfer.cardId,
        period: transfer.period,
        kind: 'transfer_in',
        amountMinor: arrived,
        label: 'Money moved in',
        date: transfer.transferredAt,
      });
    }
    if (source) {
      const home = input.toHome(arrived, transfer.cardId);
      push({
        cardId: source,
        period: transfer.period,
        kind: 'transfer_out',
        amountMinor: -input.toAccount(home, source),
        label: 'Money moved out',
        date: transfer.transferredAt,
      });
    }
  }

  // ── Declared income (Income screen): lands once a month ───────────────────
  /*
   * There is no per-month "received" tick for these, so arrival is inferred:
   * a finished month's salary has landed; the current month's has landed once
   * the user starts moving it (they cannot move money that is not there yet).
   * A salary that also exists as a board income line is counted there instead,
   * matching `selectTotalIncome`'s de-duplication.
   */
  const boardIncomeLines = lines.filter((l) => l.type === 'income');
  for (const income of incomes) {
    if (!income.isActive || !income.cardId) continue;
    // Inferred arrival, never for an account the bank reports on — see ticks.
    if (bankReported.has(income.cardId)) continue;
    if (boardIncomeLines.some((line) => isDeclaredTwin(line, income))) continue;
    const account = accountById.get(income.cardId);
    if (!account) continue;
    for (const period of periodsBetween(account.startPeriod, currentPeriod)) {
      if (period === currentPeriod && !movedThisMonth.has(period)) continue;
      push({
        cardId: income.cardId,
        period,
        kind: 'income',
        amountMinor: input.toAccount(income.amountMinor, income.cardId),
        label: income.name,
        date: null,
      });
    }
  }

  // ── Anchor to the bank's own balances ─────────────────────────────────────
  /*
   * Everything above is inferred: a salary assumed to land, a tick valued at
   * its plan, a payment attributed to the line's account. The bank's reported
   * balance is the fact. At each checkpoint the gap between the two is booked
   * as an adjustment, so the account holds exactly what the bank said at that
   * moment and only what happened AFTER it is added on top. Booking a movement
   * rather than replacing the figure keeps every month a statement that adds
   * up, with the correction visible as its own line.
   */
  const byCard = new Map<string, Movement[]>();
  for (const m of movements) {
    const list = byCard.get(m.cardId);
    if (list) list.push(m);
    else byCard.set(m.cardId, [m]);
  }
  /*
   * Only balances the USER set anchor an account (2026-11-30).
   *
   * An SMS's "Avl Bal" used to be booked as a "(per bank)" adjustment, so the
   * figure followed the bank and quietly absorbed anything not recorded — the
   * books could never show they were incomplete. The user enters every
   * transaction and sets each opening balance; the balance is that plus what
   * was recorded, and must tally on its own. SMS balances are still stored
   * (and still mark an account as bank-reported, above) — they just never
   * move the figure.
   */
  const checkpointsByCard = new Map<string, LedgerCheckpoint[]>();
  for (const cp of checkpoints) {
    if (cp.source !== 'manual') continue;
    if (!accountById.has(cp.cardId)) continue;
    const list = checkpointsByCard.get(cp.cardId);
    if (list) list.push(cp);
    else checkpointsByCard.set(cp.cardId, [cp]);
  }

  /*
   * Where an account STARTS, when the user never said.
   *
   * Counting from zero put real accounts a million out — a fixed offset no
   * message explains, which buried every real gap under it. The bank stated
   * the balance in its alerts, so the account starts from the first alert
   * after the user began recording it: everything before is inside that
   * figure, everything after is added from records. Only the START comes from
   * the bank — later alerts still never move the balance, so anything missing
   * after it shows as a difference, never absorbed. Typing a balance replaces it.
   */
  const smsByCard = new Map<string, LedgerCheckpoint[]>();
  for (const cp of checkpoints) {
    if (cp.source === 'manual' || !accountById.has(cp.cardId)) continue;
    const list = smsByCard.get(cp.cardId);
    if (list) list.push(cp);
    else smsByCard.set(cp.cardId, [cp]);
  }
  const startedFromBank = new Map<string, { at: Date; balanceMinor: Minor }>();
  /** Alerts copied in as anchors by "Always match the bank" — not the user's own figure. */
  const fromAlert = new WeakSet<LedgerCheckpoint>();
  for (const account of accounts) {
    const alerts = (smsByCard.get(account.id) ?? [])
      .slice()
      .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    if (alerts.length === 0) continue;
    if (input.alwaysMatchBank?.has(cardOfLeg(account.id))) {
      // Every alert anchors; what the records miss is booked, labelled.
      const list = checkpointsByCard.get(account.id) ?? [];
      for (const cp of alerts) {
        const copy: LedgerCheckpoint = { ...cp, source: 'manual', note: UNRECORDED_PER_BANK };
        fromAlert.add(copy);
        list.push(copy);
      }
      checkpointsByCard.set(account.id, list);
      continue;
    }
    if (checkpointsByCard.has(account.id) || account.openingBalanceMinor !== 0) continue;
    const firstRecorded = Math.min(...(byCard.get(account.id) ?? []).map(timeOf).filter((t) => t > 0), Infinity);
    const start = alerts.find((cp) => new Date(cp.at).getTime() >= firstRecorded) ?? alerts[0]!;
    startedFromBank.set(account.id, { at: new Date(start.at), balanceMinor: start.balanceMinor });
    checkpointsByCard.set(account.id, [
      {
        ...start,
        source: 'manual',
        // Short: the statement's day header already says when.
        note: "Starting balance (bank's)",
      },
    ]);
  }

  // ── Fold into per-account ledgers ─────────────────────────────────────────
  const result = new Map<string, AccountLedger>();
  for (const account of accounts) {
    const own = (byCard.get(account.id) ?? []).slice().sort((a, b) => timeOf(a) - timeOf(b));
    const anchors = (checkpointsByCard.get(account.id) ?? [])
      .slice()
      .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    const ledger: AccountLedger = {
      cardId: account.id,
      balanceMinor: account.openingBalanceMinor,
      movements: [],
      startedFromBank: startedFromBank.get(account.id) ?? null,
    };

    /*
     * Alerts that share a moment are read together. NDB sends a CEFTS transfer
     * and its 25-rupee fee in the same minute, each with its own balance, and
     * DFCC prints no time at all, so two same-day alerts both sit at 23:59:59.
     * Checked one by one, everything in that minute was already inside the
     * first alert's figure, and the account history gained a "+25 per bank"
     * and a "−25 per bank" that cancel out. Together, the moment is checked
     * once, against the balance the bank ended it on.
     */
    let i = 0;
    let prevAnchor: Minor | null = null;
    for (let a = 0; a < anchors.length; ) {
      const at = new Date(anchors[a].at).getTime();
      const group = [anchors[a]];
      for (a += 1; a < anchors.length && new Date(anchors[a].at).getTime() === at; a += 1) group.push(anchors[a]);
      // Everything up to and including the anchor's moment is inside its figure.
      let debits = 0;
      let credits = 0;
      while (i < own.length && timeOf(own[i]) <= at) {
        ledger.movements.push(own[i]);
        ledger.balanceMinor += own[i].amountMinor;
        if (own[i].amountMinor < 0) debits += 1;
        else if (own[i].amountMinor > 0) credits += 1;
        i += 1;
      }
      // The bank's figure after the whole moment. First by arithmetic: the
      // alerts chain (each one's balance − amount is the one before's
      // balance), and the chain's end is where the bank finished — whatever
      // order the SMS arrived in. Without amounts: after debits the lowest of
      // its alerts, after credits the highest, otherwise the last to arrive.
      // A payment the user dismissed (the fee) still leaves a gap to adjust.
      /*
       * A balance the USER set at this moment wins over the alert copied in
       * beside it. "Use bank's balance" dates its checkpoint at the alert's
       * own time; when the alert's copy took the anchor instead, the
       * correction was labelled "per bank" — which the bank check leaves out —
       * so the button changed nothing.
       */
      const userSet = group.filter((cp) => !fromAlert.has(cp));
      const chained: LedgerCheckpoint[] | null =
        group.length > 1 && userSet.length === 0 ? chainOrder(group, prevAnchor) : null;
      const byBalance = [...group].sort((x, y) => x.balanceMinor - y.balanceMinor);
      const anchor: LedgerCheckpoint =
        userSet.length > 0 && userSet.length < group.length
          ? userSet[userSet.length - 1]!
          : group.length === 1
          ? group[0]
          : chained
            ? chained[chained.length - 1]!
            : debits > 0 && credits === 0
            ? byBalance[0]
            : credits > 0 && debits === 0
              ? byBalance[byBalance.length - 1]
              : group[group.length - 1];
      prevAnchor = anchor.balanceMinor;
      const gap = anchor.balanceMinor - ledger.balanceMinor;
      if (gap !== 0) {
        const period = periodKey(new Date(anchor.at));
        ledger.movements.push({
          cardId: account.id,
          period,
          kind: 'adjustment',
          amountMinor: gap,
          label:
            anchor.source === 'manual'
              ? anchor.note || 'Set to your balance'
              : anchor.note
                ? `${anchor.note} (per bank)`
                : 'Matched to bank balance',
          date: new Date(anchor.at),
        });
        ledger.balanceMinor = anchor.balanceMinor;
      }
    }
    for (; i < own.length; i += 1) {
      ledger.movements.push(own[i]);
      ledger.balanceMinor += own[i].amountMinor;
    }
    result.set(account.id, ledger);
  }
  for (const ledger of result.values()) {
    ledger.movements.sort(compareMovements);
  }
  return result;
}

/**
 * When a movement happened, for ordering against a checkpoint. An undated one
 * (an inferred salary, a tick from before ticks were dated) sits at the start
 * of its month — the earliest it can have happened.
 */
function timeOf(m: Movement): number {
  if (m.date) return new Date(m.date).getTime();
  const [year, month] = m.period.split('-').map(Number);
  return new Date(year, month - 1, 1).getTime();
}

/** Newest first: by month, then by date, undated last within a month. */
function compareMovements(a: Movement, b: Movement): number {
  if (a.period !== b.period) return a.period < b.period ? 1 : -1;
  const at = a.date ? new Date(a.date).getTime() : -Infinity;
  const bt = b.date ? new Date(b.date).getTime() : -Infinity;
  return bt - at;
}

export interface PeriodFlow {
  /** Balance at the start of the month. */
  openingMinor: Minor;
  /** Everything that arrived: income, credits, transfers in. */
  inMinor: Minor;
  /** Everything that left, as a positive figure. */
  outMinor: Minor;
  /** Balance at the end of the month (or now, for the current one). */
  closingMinor: Minor;
  movements: Movement[];
}

/**
 * One month of one account: where it started, what came in, what went out.
 *
 * `closing = opening + in − out` holds by construction, and the closing of one
 * month is the opening of the next — the property a statement has to have.
 */
export function periodFlow(ledger: AccountLedger, period: string): PeriodFlow {
  let after = 0;
  let inMinor = 0;
  let outMinor = 0;
  const inMonth: Movement[] = [];
  for (const m of ledger.movements) {
    if (m.period > period) after += m.amountMinor;
    else if (m.period === period) {
      inMonth.push(m);
      if (m.amountMinor > 0) inMinor += m.amountMinor;
      else outMinor -= m.amountMinor;
    }
  }
  const closingMinor = ledger.balanceMinor - after;
  return {
    openingMinor: closingMinor - inMinor + outMinor,
    inMinor,
    outMinor,
    closingMinor,
    movements: inMonth,
  };
}

/**
 * The opening balance that makes an account read `target` today.
 *
 * Used when the user types what their banking app says: rather than asking for
 * a historical figure nobody knows ("what was in this account in August?"), the
 * app takes today's and works backwards through everything already recorded.
 */
export function openingForTarget(ledger: AccountLedger, currentOpening: Minor, target: Minor): Minor {
  return currentOpening + (target - ledger.balanceMinor);
}

/**
 * Board rows into ledger lines, with each line's account resolved.
 *
 * Structural rather than typed against the schema, so this module stays free
 * of database imports; the store and the selectors both pass their rows in.
 */
export function toLedgerLines(
  subcategories: readonly {
    id: string;
    name: string;
    type: 'income' | 'expense';
    frequency: LedgerLine['frequency'];
    plannedMinor: Minor;
    planTargetMinor: Minor | null;
    onceInPeriod: string | null;
    createdAt: Date;
    cardId: string | null;
    categoryId: string;
    paysCardId?: string | null;
  }[],
  categories: readonly { id: string; cardId: string | null }[],
): LedgerLine[] {
  const categoryCard = new Map(categories.map((c) => [c.id, c.cardId]));
  return subcategories.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.type,
    frequency: s.frequency,
    plannedMinor: s.plannedMinor,
    planTargetMinor: s.planTargetMinor,
    onceInPeriod: s.onceInPeriod,
    createdAt: s.createdAt,
    cardId: s.cardId ?? categoryCard.get(s.categoryId) ?? null,
    paysCardId: s.paysCardId ?? null,
  }));
}

/** "YYYY-MM" of the local day a movement happened. */
function calendarPeriod(date: Date | string | number): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
