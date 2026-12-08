import { openBillNotices, type OpenNotice } from '~/features/bills/logic/billNotices';
import { billNumberOf } from '~/features/bills/logic/billAccounts';
import { isWallet } from '~/features/accounts/logic/wallets';
/**
 * Derived views over AppState.
 *
 * Pure functions of the store's data, kept apart from useAppStore.ts so the
 * store file is the state and the transitions, and this is everything computed
 * from them. The dependency runs one way — selectors import AppState, the store
 * never imports a selector — so there is no cycle to reason about.
 *
 * Read them through `useAppSelector(selectCardViews)` so a component
 * subscribes to the slice it renders rather than to the whole store.
 */

import { isIncomeCategory } from '~/features/budget/logic/incomeCategory';
import { foreignLineRate, isDeclaredTwin, isForeignLine } from '~/features/budget/logic/foreignPlan';
import type { IncomeRate } from '~/features/rates/logic/incomeRate';
import {
  buildSchedule,
  paymentsElapsed,
  remainingBalance,
} from '~/features/loans/logic/amortization';
import { dueBuddyLoans } from '~/features/buddyloans/logic/buddyLoans';
import {
  trackerReminders,
  type Refill as RefillLike,
  type TrackerReminder,
} from '~/features/refills/logic/refills';
import { parseEnabled } from '~/shared/lib/miniApps';
import { monthInsights, type InsightLine, type MonthInsights } from '~/features/budget/logic/monthInsights';
import { budgetFit, type BudgetFit } from '~/features/budget/logic/budgetFit';
import { rangeSpending, type DateSpan, type RangeSpending } from '~/features/budget/logic/rangeSpending';
import { exploreTransactions, type ExploreResult, type TxnFilter } from '~/features/transactions/logic/explore';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { fxCurrencies, fxHoldings, fxReport, type FxHolding, type FxReport } from '~/features/accounts/logic/conversions';
import { legCurrency } from '~/features/rates/logic/standardRate';
import type { BuddyLoan, BuddyRepayment as BuddyRepaymentRow } from '~/db/schema';
import {
  sumAsShown,
  sumMinor,
  type Minor,
} from '~/shared/lib/money';
import {
  appliesToPeriod,
  billActual,
  billStatus,
  calculateRatios,
  daysUntil,
  effectiveAmount,
  isFlexibleDueDay,
  isSpend,
  monthlyAmount,
  nextDueDate,
  savingPlanProgress,
  type SavingPlan,
  type SavingPlanProgress,
  periodKey,
  shiftPeriod,
  resolveCardId,
  isObligationMet,
  summariseBoard,
  summariseCategory,
  urgencyFor,
  type BoardTotals,
  type CategorySummary,
  type DueUrgency,
  type PlannedCategory,
  type Ratios,
  type SubcategoryStatus,
} from '~/features/budget/logic/planning';
import {
  accountCurrency,
  fromHomeMinor,
  isForeignAccount,
  toHomeMinor,
} from '~/features/accounts/logic/accountCurrency';
import {
  buildLedgers,
  foreignLegId,
  monthlyPlanOf,
  periodFlow,
  resolveSourceCardId,
  toLedgerLines,
  type AccountLedger,
  type PeriodFlow,
} from '~/features/accounts/logic/accountLedger';
import { rateBetween } from '~/features/rates/logic/rateTable';
import { stateRepo, transactionRepo, transactionSplitRepo } from '~/db/repositories';
import { isOngoing } from '~/db/schema';
import { accountFragmentOf, ownerOfAccount } from '~/features/sms/logic/accountMasks';
import { payeeAccountKey } from '~/features/sms/logic/merchantRules';
import { parseSms, type ParsedSms } from '~/features/sms/logic/smsParser';
import { alertMoment, withForeignAmount } from '~/features/accounts/logic/balanceCheckpoints';
import type {
  Subcategory,
  Transaction,
  TransactionSplit,
  Card,
  Category,
  Loan,
  SubcategoryState,
} from '~/db/schema';
import type { CategoryFundingStatus } from '~/db/schema';
import type { AppState } from '~/store/useAppStore';

/** A category with its subcategories, flattened and ready for status UI. */
export interface CategoryView {
  category: Category;
  card: Card | undefined;
  /**
   * The accounts this category's bills are ACTUALLY paid from, de-duplicated
   * and in board order.
   *
   * Derived, never stored. A category is a container: each bill inside it names
   * its own account, and the category's own `cardId` was a fourth answer to a
   * question its contents had already answered three times — a "Utilities"
   * category set to HNB whose three bills all pay from BOC still read "HNB".
   *
   * So the category now reports what its bills say. Usually that is one
   * account and reads exactly as before; when it is several, the card shows
   * them all ("HNB · BOC"), which is the honest answer and is also the signal
   * that a bill is pointed somewhere unexpected.
   *
   * A bill with no account of its own falls back to the category's `cardId`
   * (see `resolveCardId`), so this is empty only when nothing anywhere names
   * an account.
   */
  cards: Card[];
  subcategories: PlannedCategory[];
  rawSubcategories: Subcategory[];
  summary: CategorySummary;
  /** Whether the category's bulk money has been transferred this period. */
  transferStatus: CategoryFundingStatus;
  /**
   * True when every line in the category is income. Income lands directly in
   * the account, so there is nothing to "transfer" — the UI hides that action.
   */
  isIncomeOnly: boolean;
}

function toPlanned(
  subcategory: Subcategory,
  state: SubcategoryState | undefined,
  transactionTotal: Minor | undefined,
): PlannedCategory {
  /*
   * A spending-budget line (stored as `ongoing`) has no per-period paid flag:
   * its effective value is the SUM of its child transactions, always reported as
   * "actual" so the board and its entry list can never disagree.
   *
   * It DOES carry a planned amount — the monthly budget — which is what the
   * board should plan for. Reporting `plannedMinor: 0` (as this did before
   * budgets existed) made a grocery budget invisible in the month's plan until
   * money was actually spent, so the total to fund jumped around mid-month.
   * Planning the budget and recording the spend against it is what makes
   * "Rs 8,400 of Rs 20,000" true on both screens.
   *
   * It reads as paid whenever there is any spend, so it never sits in the
   * outstanding-bills list demanding to be ticked off.
   */
  if (subcategory.frequency === 'ongoing') {
    const total = transactionTotal ?? 0;
    return {
      id: subcategory.id,
      name: subcategory.name,
      plannedMinor: subcategory.plannedMinor,
      actualMinor: total,
      status: total > 0 ? 'paid' : 'pending',
      type: subcategory.type,
      paysCardId: subcategory.paysCardId ?? null,
      // Real money already spent this month — never spread across the year.
      frequency: 'ongoing',
      period: periodKey(subcategory.createdAt),
    };
  }

  /*
   * A DATED bill: one payment a month, on a date, which can be ticked off and
   * can fall overdue. That settle step is the whole reason the two kinds exist
   * — an ongoing line above never settles, it just accumulates.
   *
   * Its single entry doubles as the settle signal: money having moved IS the
   * bill being paid. See `billActual` / `billStatus` for both rules.
   */
  return {
    id: subcategory.id,
    name: subcategory.name,
    plannedMinor: subcategory.plannedMinor,
    actualMinor: billActual(transactionTotal, state?.actualMinor),
    status: billStatus(state?.status as SubcategoryStatus | undefined, transactionTotal),
    // Carried through so the summary can keep income out of planned spend.
    type: subcategory.type,
    paysCardId: subcategory.paysCardId ?? null,
    /*
     * A yearly line is reported as yearly so the summary can spread it over the
     * months it is saved for — EXCEPT when it carries a saving plan, where
     * `plannedMinor` is already the monthly set-aside (the annual total lives in
     * `planTargetMinor`). Dividing that again would understate the plan by 12x,
     * so such lines are declared monthly, which they effectively are.
     */
    frequency:
      subcategory.planTargetMinor != null && subcategory.frequency === 'yearly'
        ? 'monthly'
        : subcategory.frequency,
    /*
     * The month a one-time cost belongs to: the month the user says it was
     * paid, falling back to the month the line was created for rows written
     * before that field existed. The distinction matters — a cost paid in May
     * can be recorded in July, and anchoring to creation would then count it in
     * the wrong month.
     */
    period: subcategory.onceInPeriod ?? periodKey(subcategory.createdAt),
  };
}

/**
 * Cache for `selectCategoryViews`, keyed by the exact state slices it reads.
 *
 * This selector is the app's hot path: six other selectors call it internally,
 * and the dashboard runs seven of those in one render — so a single mount
 * rebuilt every category view roughly a dozen times. On a real device that
 * measured as a 400ms block on the JS thread during launch.
 *
 * A one-entry cache is enough because the store replaces these arrays wholesale
 * on every `refresh()`, so reference equality is an exact test for "the data
 * did not change" — no deep comparison and no staleness risk. Anything that
 * mutates the board goes through `refresh()`, which produces new references and
 * invalidates this automatically.
 */
let categoryViewsCache: { deps: unknown[]; value: CategoryView[] } | null = null;

/**
 * A Cash wallet's books start at its first movement, not when its row was made.
 *
 * Every user gets a wallet automatically (ensureCashWallet), often the day an
 * older ATM message is reviewed — a 30 Nov withdrawal filed on 1 Dec moved
 * cash into a wallet "opened" in December, and the ledger dropped it. A wallet
 * has no bank figure to anchor to, so nothing before its first move can clash.
 */
function walletStart(
  card: Pick<Card, 'id' | 'kind' | 'bankId' | 'isCard' | 'createdAt'>,
  history: { moves?: readonly { toCardId: string | null; fromCardId: string | null; period: string }[]; transactions: readonly { cardId?: string | null; period: string }[] },
): string | null {
  if (!isWallet(card)) return null;
  let first = periodKey(new Date(card.createdAt));
  for (const m of history.moves ?? []) {
    if ((m.toCardId === card.id || m.fromCardId === card.id) && m.period < first) first = m.period;
  }
  for (const t of history.transactions) if (t.cardId === card.id && t.period < first) first = t.period;
  return first;
}

export function selectCategoryViews(state: AppState): CategoryView[] {
  const deps = [
    state.categories,
    state.subcategories,
    state.states,
    state.categoryStates,
    state.fundingTotals,
    state.transactionTotals,
    state.cards,
    state.period,
  ];

  if (
    categoryViewsCache &&
    categoryViewsCache.deps.length === deps.length &&
    categoryViewsCache.deps.every((dep, i) => dep === deps[i])
  ) {
    return categoryViewsCache.value;
  }

  const value = buildCategoryViews(state);
  categoryViewsCache = { deps, value };
  return value;
}

function buildCategoryViews(state: AppState): CategoryView[] {
  return state.categories.map((category) => {
    const subs = state.subcategories.filter((s) => s.categoryId === category.id);
    const planned = subs.map((s) =>
      toPlanned(s, state.states.get(s.id), state.transactionTotals.get(s.id)),
    );
    const funded = state.fundingTotals.get(category.id) ?? 0;

    /*
     * Walked in SUBCATEGORY order, not `state.cards` order, so the account the
     * first bill uses is the one that leads the list — that is the account the
     * user thinks of as this category's, and re-sorting it behind another bank
     * because of the accounts screen's ordering would be arbitrary.
     */
    const cardIds: string[] = [];
    for (const sub of subs) {
      const id = sub.cardId ?? category.cardId;
      if (id && !cardIds.includes(id)) cardIds.push(id);
    }
    const cards = cardIds
      .map((id) => state.cards.find((c) => c.id === id))
      .filter((c): c is Card => c !== undefined);

    return {
      category,
      /*
       * Kept as the category's own default — it still seeds a new bill's
       * account picker and is what `resolveCardId` falls back to. The UI leads
       * with `cards` instead, which is what the bills actually say.
       */
      card: state.cards.find((c) => c.id === category.cardId),
      cards,
      subcategories: planned,
      rawSubcategories: subs,
      // Scoped to the viewed month so a one-time cost counts only in its own.
      summary: summariseCategory(planned, funded, state.period),
      transferStatus: state.categoryStates.get(category.id)?.status ?? 'pending',
      isIncomeOnly: isIncomeCategory(category, subs),
    };
  });
}

/** All transactions for an ongoing subcategory in the current period, newest
 * first — drives the entry list on the subcategory and list screens. Reads the
 * DB directly (not the totals map) since the UI needs each row, not just a sum. */
export function selectTransactions(state: AppState, subcategoryId: string): Transaction[] {
  return transactionRepo.bySubcategoryPeriod(subcategoryId, state.period);
}

/**
 * One row of a budget line's entry list, carrying what the LINE is charged
 * rather than what the payment cost.
 *
 * The two differ precisely when the payment was split. A 73,000 transfer split
 * 53,000 groceries / 20,000 to Samadhi is still one 73,000 payment — `txn` is
 * that payment, untouched, because the editor has to reopen the split against
 * the real total or the parts would no longer balance. But this line is only
 * charged its own part, and `shareMinor` is that part.
 *
 * They are kept as separate fields rather than overwriting `txn.amountMinor`
 * so nothing downstream can silently mistake a share for the payment.
 */
export interface TransactionEntry {
  /** The payment itself, exactly as stored. */
  txn: Transaction;
  /** What THIS line is charged: the line's split part, or the whole payment. */
  shareMinor: number;
  /** The payment's parts, when it was split — empty when it was not. */
  splits: TransactionSplit[];
}

/**
 * The entry list for an ongoing line, with each row charged to this line only.
 *
 * A split payment is stored whole against its ORIGINAL line, with its parts in
 * `transaction_splits` — so the raw rows overstate that line (it keeps the full
 * amount) and omit every other line the payment was split onto. Summing the raw
 * rows is what made a 73,000 transfer split 53,000/20,000 still read as 73,000
 * spent on groceries, disagreeing with the board, which has always counted
 * splits properly (see `transactionRepo.totalsByPeriod`).
 *
 * So this mirrors that same union, per row:
 *   - a payment split onto this line contributes its PART, and
 *   - a payment split away from this line entirely drops out, even though its
 *     `subcategory_id` still points here.
 */
export function selectTransactionEntries(
  state: AppState,
  subcategoryId: string,
): TransactionEntry[] {
  const owned = transactionRepo.bySubcategoryPeriod(subcategoryId, state.period);
  const foreign = transactionRepo.splitOntoSubcategoryPeriod(subcategoryId, state.period);
  const splitsBy = transactionSplitRepo.byTransactions(
    [...owned, ...foreign].map((txn) => txn.id),
  );

  const entries: TransactionEntry[] = [];
  for (const txn of [...owned, ...foreign]) {
    const splits = splitsBy.get(txn.id) ?? [];
    if (splits.length === 0) {
      // Not split: this line owns the payment whole.
      entries.push({ txn, shareMinor: txn.amountMinor, splits });
      continue;
    }
    // Split: charge only the parts allocated to this line. A payment split
    // entirely away contributes nothing and is left out of the list.
    const share = splits
      .filter((part) => part.subcategoryId === subcategoryId)
      .reduce((sum, part) => sum + part.amountMinor, 0);
    // `!== 0`, not `> 0`: a refunded split carries negative parts.
    if (share !== 0) entries.push({ txn, shareMinor: share, splits });
  }

  return entries.sort((a, b) => new Date(b.txn.date).getTime() - new Date(a.txn.date).getTime());
}

/**
 * A line's month-by-month spend, for the history chart on its detail screen.
 *
 * Reads the DB directly rather than the totals map, which only ever holds the
 * month being viewed. Capped at a year: enough to show a season (heating,
 * water in summer) without turning the chart into a wall of thin bars.
 */
export function selectMonthlyHistory(
  subcategoryId: string,
  months = 12,
): { period: string; totalMinor: Minor }[] {
  return transactionRepo.monthlyHistory(subcategoryId, months);
}

export function selectCategoryView(state: AppState, categoryId: string): CategoryView | undefined {
  return selectCategoryViews(state).find((view) => view.category.id === categoryId);
}

/**
 * Subcategories a draft can be logged against, restricted to the matching type
 * (a credit → income lines, a debit/bill → expense lines) so the picker never
 * offers a nonsensical target. Ordered as the reconciler ranked them.
 */
export function selectDraftTargets(state: AppState, draftId: string): Subcategory[] {
  const draft = state.smsDrafts.find((d) => d.id === draftId);
  if (!draft) return [];

  /*
   * Every line the user could sensibly log against, MATCHING FIRST.
   *
   * This used to hard-filter by direction — a debit saw only `expense` lines —
   * which meant most of the board simply vanished from the picker. Two ways
   * that goes wrong: the parser reads the direction from wording and can get it
   * backwards (a refund, an own-account transfer), and a user may legitimately
   * want a credit against a line typed as an expense. Hiding those left no
   * route to the right bill at all.
   *
   * So the likely type leads and the rest follow, rather than being removed.
   * Archived lines are excluded outright — they are deleted, not merely
   * unlikely, and offering one would resurrect a line the user removed.
   */
  const likelyType = draft.parsed.direction === 'credit' ? 'income' : 'expense';
  const live = state.subcategories.filter((s) => s.archivedAt == null);

  return [
    ...live.filter((s) => s.type === likelyType),
    ...live.filter((s) => s.type !== likelyType),
  ];
}

/** The category name a subcategory belongs to — for draft picker labels. */
export function categoryNameOf(state: AppState, subcategoryId: string): string {
  const sub = state.subcategories.find((s) => s.id === subcategoryId);
  const category = sub && state.categories.find((c) => c.id === sub.categoryId);
  return category?.name ?? '';
}

export interface BoardTotalsView extends BoardTotals {
  /**
   * Everything planned to LEAVE this month: the spending plan plus the lines
   * that pay a credit card off.
   *
   * `plannedMinor` is spending only — a card payment moves money to the card,
   * and the purchases are counted where they were made. But the month's money
   * still has to cover that payment, and `selectRatios` counts it as debt. A
   * screen showing INCOME, PLANNED and LEFT side by side needs this figure, or
   * they don't add up: 820.4K − 617.7K read beside "left 166K", because LEFT
   * had the 36,667 card payment in it and PLANNED did not.
   *
   * Always `income − selectRatios().disposableMinor`.
   */
  plannedOutMinor: Minor;
  /** `paidMinor` plus the card payments already made — pairs with `plannedOutMinor`. */
  paidOutMinor: Minor;
}

export function selectBoardTotals(state: AppState): BoardTotalsView {
  const views = selectCategoryViews(state);
  const totals = summariseBoard(views.map((view) => view.summary));

  // The same card-payoff lines `selectRatios` counts as debt, counted the same way.
  let payoffPlanned = 0;
  let payoffPaid = 0;
  for (const view of views) {
    for (const line of view.subcategories) {
      const raw = view.rawSubcategories.find((s) => s.id === line.id);
      if (!raw?.paysCardId || isSpend(line) || line.type === 'income') continue;
      const amount = monthlyAmount(line);
      payoffPlanned += amount;
      if (isObligationMet(line)) payoffPaid += amount;
    }
  }

  return {
    ...totals,
    plannedOutMinor: totals.plannedMinor + payoffPlanned,
    paidOutMinor: totals.paidMinor + payoffPaid,
  };
}

/**
 * Everything expected to come in this month.
 *
 * Income arrives two ways and both must count, or the dashboard compares spend
 * against only part of the money: the dedicated `incomes` table (salary and the
 * like), plus any board line explicitly typed as income. Without the second,
 * a plan whose income lives on the board reads as spending far beyond its means.
 */
/**
 * A "Bank transfers in" line (the SMS catalog's `income/transfers-in`, found by
 * name the same way hintCatalog does). It records money MOVING in — from the
 * user's other accounts, a cash deposit — not money earned, so it is not income.
 */
const TRANSFER_IN_LINE = /\btransfers?\b/i;

export function selectTotalIncome(state: AppState): Minor {
  return selectIncomeBreakdown(state).totalMinor;
}

/**
 * The month's income, figure by figure — what the Income tab lists under its
 * total, so the rows add up to it. `selectTotalIncome` is its `totalMinor`.
 */
export interface IncomeBreakdown {
  totalMinor: Minor;
  /** Per declared income: what it counts this month (the arrival when it beat the plan). */
  declared: Map<string, Minor>;
  /** Per board income line: received this month, after any arrival a declared income absorbed. */
  received: Map<string, Minor>;
}

export function selectIncomeBreakdown(state: AppState): IncomeBreakdown {
  const incomeLines = selectCategoryViews(state).flatMap((view) =>
    view.rawSubcategories
      .filter((line) => line.type === 'income' && !TRANSFER_IN_LINE.test(line.name))
      .map((line) => ({ line, actual: view.subcategories.find((p) => p.id === line.id)?.actualMinor ?? 0 })),
  );

  /*
   * A declared salary ARRIVING. The SMS for it is filed on some board income
   * line — there is no "Salary" line to receive it — so the same pay was
   * counted twice: once declared, once as that line's actual. The user's
   * $2,500 SWIFT credit landed on "Interest / dividends" and doubled the
   * month's income. An arrival matches a declared income by its foreign
   * amount (USD 2,500.00) or its exact home amount; the declared figure then
   * counts the larger of plan and arrival (the real rate beats the planned
   * one), and the arrival leaves its line's actual.
   */
  const lineIds = new Set(incomeLines.map((entry) => entry.line.id));
  // Older test fixtures and a store mid-load carry no history.
  const arrivals = (state.history?.transactions ?? []).filter(
    (t) => t.period === state.period && t.deletedAt == null && lineIds.has(t.subcategoryId),
  );
  const used = new Set<string>();
  const absorbed = new Map<string, Minor>();
  const perIncome = new Map<string, Minor>();
  const declared = sumMinor(
    state.incomes.map((income) => {
      const counted = countDeclared(income);
      perIncome.set(income.id, counted);
      return counted;
    }),
  );
  function countDeclared(income: AppState['incomes'][number]): Minor {
    const foreignMinor = income.foreignAmount != null ? Math.round(income.foreignAmount * 100) : null;
    const match = arrivals.find(
      (t) =>
        !used.has(t.id) &&
        ((foreignMinor != null && t.foreignAmountMinor === foreignMinor) || t.amountMinor === income.amountMinor),
    );
    if (!match) return income.amountMinor;
    used.add(match.id);
    const valued = valuedArrival(match);
    absorbed.set(match.subcategoryId, (absorbed.get(match.subcategoryId) ?? 0) + (valued ?? match.amountMinor));
    // A valued foreign arrival IS the income's worth (converted + held), above or below the plan.
    return valued ?? Math.max(income.amountMinor, match.amountMinor);
  }
  /** A foreign arrival's share of its line's valuation, when the line was valued. */
  function valuedArrival(t: (typeof arrivals)[number]): Minor | null {
    const value = t.subcategoryId ? state.foreignIncome?.get(t.subcategoryId) : undefined;
    if (!value || !t.foreignAmountMinor || (t.foreignCurrency ?? '').toUpperCase() !== value.currency) return null;
    return Math.round((value.totalHome * t.foreignAmountMinor) / value.receivedForeign);
  }

  /*
   * Board income lines, minus any that the `incomes` table already declares.
   *
   * Onboarding writes a salary BOTH ways — as a board line and as an income row
   * — so adding the two sources wholesale counted it twice, and the dashboard
   * reported double the real figure. Matching on name and amount is enough to
   * spot that pairing: they are created together from one entry, so they agree
   * exactly, while two genuinely separate sources that happen to share a name
   * would also share an amount and be a duplicate in substance anyway.
   */

  /*
   * Each income line counts what was PLANNED or what actually ARRIVED this
   * month, whichever is more. Planned alone left received money out: an
   * "Interest / dividends" line (planned 0, created from a bank's interest
   * SMS) held 306.54 that the month's income never showed. Taking the larger
   * keeps an expected salary counted before it lands, without adding it twice
   * once it has.
   */
  const receivedBy = new Map<string, Minor>();
  const onBoard = sumMinor(
    incomeLines
      .filter(({ line }) => !state.incomes.some((income) => isDeclaredTwin(line, income)))
      .map(({ line, actual }) => {
        const received = actual - (absorbed.get(line.id) ?? 0);
        receivedBy.set(line.id, received);
        /*
         * A foreign-currency line that has arrived IN FULL counts what landed.
         * Its plan is the foreign amount at TODAY's rate, so max(plan, arrival)
         * re-valued September's $2,500 (750K when it landed) at December's
         * rate — every past month's income drifted with the exchange rate.
         */
        if (isForeignLine(line)) {
          const foreignIn = arrivals
            .filter((t) => t.subcategoryId === line.id && t.foreignCurrency === line.foreignCurrency)
            .reduce((sum, t) => sum + (t.foreignAmountMinor ?? 0), 0);
          if (foreignIn >= line.foreignAmountMinor) return received;
        }
        return Math.max(line.plannedMinor, received);
      }),
  );

  return { totalMinor: declared + onBoard, declared: perIncome, received: receivedBy };
}

/**
 * The spreadsheet's ratio block. A category counts as debt when it contains
 * any loan-linked subcategory, so the split follows the data rather than a
 * name match.
 */
export function selectRatios(state: AppState): Ratios {
  const views = selectCategoryViews(state);

  let loan = 0;
  let living = 0;

  /*
   * Split per *line*, not per category. Every loan now lives under the one
   * shared Debt category, so a category-level test would count anything else
   * filed there as debt — and, before consolidation, would have counted a whole
   * mixed category as debt because of a single loan line in it. The loan link
   * is a property of the line, so that is what decides.
   */
  for (const view of views) {
    for (const line of view.subcategories) {
      // Income is not spend and belongs to neither bucket.
      const raw = view.rawSubcategories.find((s) => s.id === line.id);
      const cardPayoff = Boolean(raw?.paysCardId);
      if (!isSpend(line) && !cardPayoff) continue;
      const amount = monthlyAmount(line);
      /*
       * Debt is a loan-linked line, or one that pays off a credit card — by its
       * card link or its name ("NTB Credit card" in Debt, no link yet). Paying
       * a card's balance is repaying debt, not living cost.
       */
      if (raw?.loanId || raw?.paysCardId || (raw && /\bcredit\s*card\b/i.test(raw.name))) loan += amount;
      else living += amount;
    }
  }

  return calculateRatios({
    incomeMinor: selectTotalIncome(state),
    loanMinor: loan,
    livingMinor: living,
  });
}

/** One line still to pay from an account this month. */
export interface CommittedLine {
  subcategoryId: string;
  name: string;
  categoryName: string;
  amountMinor: Minor;
  /** A running budget: the amount is what is left of it, not a bill. */
  ongoing: boolean;
  /** Day of the month a dated bill is due. Null for a running budget. */
  dueDay: number | null;
}

/** Per-card view: what it holds and which categories draw from it. */
export interface CardView {
  card: Card;
  /**
   * What the account holds NOW, in its own currency — a running balance over
   * every month on record. Independent of the month on screen, as a bank
   * balance is. See `features/accounts/logic/accountLedger`.
   */
  balanceMinor: Minor;
  /** Arrived in the VIEWED month: income, credits and transfers in. */
  fundedInMinor: Minor;
  /** Left in the viewed month: bills, spending and transfers out. */
  spentMinor: Minor;
  /** Still to pay from this account in the viewed month. */
  committedMinor: Minor;
  /**
   * The lines that make up `committedMinor`, largest first, in the account's
   * own currency — so "To pay from here" can say what it is for.
   */
  committedLines: CommittedLine[];
  /**
   * How much MORE this account needs to cover what is still due from it this
   * month: committed − balance, never negative. The overspent account with
   * rent due today. Zero for a card (its limit is not money held).
   */
  shortMinor: Minor;
  /** The viewed month as a statement: opening, in, out, closing, movements. */
  flow: PeriodFlow;
  /**
   * True when no bank alert and no typed figure has ever stated this
   * account's balance — so what it shows is worked out from the plan alone.
   * The user's Household and Savings accounts were like this: their banks send
   * no SMS, and nothing on screen said the figure was a guess.
   */
  estimated: boolean;
  /**
   * The card's foreign-currency leg (DFCC USD ...7427), as its own balance in
   * its own currency. Null for a single-currency account.
   */
  foreignLeg: {
    currency: string;
    balanceMinor: Minor;
    flow: PeriodFlow;
    /** No USD balance has been reported or typed yet. */
    estimated: boolean;
  } | null;
  categoryNames: string[];
}

/**
 * Cache for `selectAccountLedgers` — a scan of every month on record, so it
 * is built once per data change rather than once per render. Same reference-
 * equality scheme as `categoryViewsCache`: the store replaces these on every
 * refresh, so an unchanged reference means unchanged data.
 */
let ledgerCache: { deps: unknown[]; value: Map<string, AccountLedger> } | null = null;

/**
 * When a bill confirmed from a bank SMS was really paid: the message's own
 * date and time, recovered from the "From SMS: <message>" note the confirm
 * wrote. Null for a bill ticked by hand.
 */
function smsMomentOf(note: string | null | undefined): Date | null {
  if (!note || !note.startsWith('From SMS: ')) return null;
  const parsed = parseSms(note.slice('From SMS: '.length));
  return parsed ? alertMoment(parsed.date, parsed.time) : null;
}

/** Every account's running ledger. */
/**
 * The account money is moved OUT of by default — the salary account, or the
 * one the user chose. What a "money moved" tick offers first; see the ledger.
 */
export function selectSourceCardId(state: AppState): string | null {
  const lines = toLedgerLines(
    state.history?.lines?.length ? state.history.lines : state.subcategories,
    state.history?.categories?.length ? state.history.categories : state.categories,
  );
  return resolveSourceCardId({
    accountIds: state.cards.filter((c) => !c.isCard).map((c) => c.id),
    incomes: state.incomes.map((income) => ({
      id: income.id,
      name: income.name,
      amountMinor: income.amountMinor,
      cardId: income.cardId,
      isActive: income.isActive,
    })),
    incomeLines: lines,
    chosenCardId: state.history?.chosenSourceCardId ?? null,
  });
}

export function selectAccountLedgers(state: AppState): Map<string, AccountLedger> {
  const history = state.history ?? {
    states: [],
    transactions: [],
    transfers: [],
    moves: [],
    lines: [],
    categories: [],
    checkpoints: [],
    chosenSourceCardId: null,
  };
  const today = periodKey(new Date());
  const deps = [
    state.cards,
    state.categories,
    state.subcategories,
    state.incomes,
    history,
    state.currency,
    state.rates,
    state.bankMatchOff,
    state.buddyLoans,
    state.buddyRepayments,
    today,
  ];
  if (
    ledgerCache &&
    ledgerCache.deps.length === deps.length &&
    ledgerCache.deps.every((dep, i) => dep === deps[i])
  ) {
    return ledgerCache.value;
  }

  // Archived lines too: a line removed from the plan still paid what it paid.
  const lines = toLedgerLines(
    history.lines?.length ? history.lines : state.subcategories,
    history.categories?.length ? history.categories : state.categories,
  );
  const cardById = new Map(state.cards.map((c) => [c.id, c]));
  const incomes = state.incomes.map((income) => ({
    id: income.id,
    name: income.name,
    amountMinor: income.amountMinor,
    cardId: income.cardId,
    isActive: income.isActive,
  }));

  const value = buildLedgers({
    accounts: state.cards.map((card) => ({
      id: card.id,
      openingBalanceMinor: card.openingBalanceMinor,
      startPeriod: walletStart(card, history) ?? periodKey(new Date(card.createdAt)),
      currency: accountCurrency(card, state.currency),
      foreignCurrency: card.foreignCurrency ?? null,
    })),
    lines,
    states: history.states.map((state) => ({
      ...state,
      /*
       * When the money moved. A tick paid BEFORE the month it is for — next
       * month's salary ticked on 25 Sep, rent paid early — moved the account
       * that day, not on the 1st of the month it funds; without this a salary
       * typed by hand was missing from the balance for a whole month while the
       * same salary from SMS was not. A tick on a PAST month keeps its month
       * (its completedAt is just when the user got round to ticking it).
       */
      eventAt:
        smsMomentOf(state.note) ??
        (state.completedAt && periodKey(new Date(state.completedAt)) < state.period ? new Date(state.completedAt) : null),
    })),
    transactions: history.transactions.map(withForeignAmount),
    transfers: history.transfers,
    buddyLoans: state.buddyLoans.map((loan) => ({
      id: loan.id,
      personName: loan.personName,
      amountMinor: loan.amountMinor,
      direction: loan.direction,
      lentOn: loan.lentOn,
      cardId: loan.cardId,
      cardLeg: loan.cardLeg,
      accountAmountMinor: loan.accountAmountMinor,
    })),
    buddyRepayments: state.buddyRepayments.map((repayment) => ({
      loanId: repayment.loanId,
      amountMinor: repayment.amountMinor,
      paidOn: repayment.paidOn,
      cardId: repayment.cardId,
      cardLeg: repayment.cardLeg,
      accountAmountMinor: repayment.accountAmountMinor,
    })),
    moves: (history.moves ?? []).map((move) => ({
      id: move.id,
      fromCardId: move.fromCardId,
      toCardId: move.toCardId,
      period: move.period,
      amountMinor: move.amountMinor,
      sentMinor: move.sentMinor,
      date: move.date,
      fromLeg: move.fromLeg ?? null,
      toLeg: move.toLeg ?? null,
      note: move.note ?? null,
    })),
    checkpoints: (history.checkpoints ?? []).map((cp) => ({
      cardId: cp.cardId,
      balanceMinor: cp.balanceMinor,
      at: cp.at,
      source: cp.source,
      note: cp.note,
      leg: cp.leg ?? null,
      amountMinor: cp.amountMinor ?? null,
    })),
    incomes,
    alwaysMatchBank: new Set(matchedBankIds(state)),
    sourceCardId: resolveSourceCardId({
      accountIds: state.cards.filter((c) => !c.isCard).map((c) => c.id),
      incomes,
      incomeLines: lines,
      chosenCardId: history.chosenSourceCardId,
    }),
    currentPeriod: today,
    toAccount: (minor, cardId) => {
      const card = cardById.get(cardId);
      return card ? fromHomeMinor(minor, card, state.currency, state.rates) : minor;
    },
    toHome: (minor, cardId) => {
      const card = cardById.get(cardId);
      return card ? toHomeMinor(minor, card, state.currency, state.rates) : minor;
    },
  });

  ledgerCache = { deps, value };
  return value;
}

/**
 * Bank accounts kept matched to the bank's balance — every one, unless the
 * user switched it off. Credit cards never: their alerts state available
 * credit, not what is owed.
 *
 * Matching is how the figure stays right when not every movement has an
 * alert with a balance: each balance the bank states becomes an anchor, and
 * everything between anchors — card payments, balance-less alerts, entries
 * logged by hand — moves the figure from the records. What the records miss
 * is booked as "Unrecorded — per bank" and still flagged (see `bankCheck`).
 */
export function matchedBankIds(state: Pick<AppState, 'cards' | 'bankMatchOff'>): string[] {
  const off = new Set(state.bankMatchOff ?? []);
  return state.cards.filter((card) => !card.isCard && !off.has(card.id)).map((card) => card.id);
}

export function selectCardViews(state: AppState): CardView[] {
  const views = selectCategoryViews(state);
  const ledgers = selectAccountLedgers(state);
  /*
   * Only a balance the USER set makes the figure exact — SMS balances no
   * longer move it (see buildLedgers). An account with bank alerts but no
   * typed balance is still counted from zero, and must say so.
   */
  const anchored = new Set([
    ...(state.history?.checkpoints ?? [])
      .filter((cp) => cp.source === 'manual')
      .map((cp) => (cp.leg === 'foreign' ? foreignLegId(cp.cardId) : cp.cardId)),
    // Started from the bank's own figure, or kept matched to it: exact too.
    ...[...ledgers.values()].filter((l) => l.startedFromBank).map((l) => l.cardId),
    ...matchedBankIds(state).flatMap((id) => [id, foreignLegId(id)]),
  ]);

  return state.cards.map((card) => {
    const categoryNames = new Set<string>();

    // Committed is resolved per-leaf, since a subcategory can override its
    // category's default funding card.
    const committedLines: CommittedLine[] = [];
    const pushLine = (amount: number, ongoing: boolean, dueDay: number | null, sub: { id: string; name: string }, categoryName: string) => {
      if (amount <= 0) return;
      committedLines.push({
        subcategoryId: sub.id,
        name: sub.name,
        categoryName,
        amountMinor: fromHomeMinor(amount, card, state.currency, state.rates),
        ongoing,
        dueDay,
      });
    };
    for (const view of views) {
      for (const sub of view.rawSubcategories) {
        const resolved = resolveCardId(sub.cardId, view.category.cardId);
        if (resolved !== card.id) continue;
        const planned = view.subcategories.find((p) => p.id === sub.id);
        if (!planned) continue;
        // Income arrives in the account; it is neither a bill to pay nor a
        // deduction from the balance, so it takes no part in either figure.
        if (sub.type === 'income') continue;
        // A one-time cost from another month is not owed this month.
        if (!appliesToPeriod(planned, state.period)) continue;
        categoryNames.add(view.category.name);

        /*
         * An ONGOING budget is never settled: what is still to pay is what is
         * left of it. A dated bill is owed in full until it is paid.
         */
        if (isOngoing(sub.frequency)) {
          pushLine(Math.max(0, planned.plannedMinor - (planned.actualMinor ?? 0)), true, null, sub, view.category.name);
          continue;
        }
        if (planned.status !== 'paid')
          pushLine(monthlyAmount(planned), false, sub.dueDay ?? view.category.dueDay ?? null, sub, view.category.name);
      }
    }
    committedLines.sort((a, b) => b.amountMinor - a.amountMinor);
    /*
     * Summed from the converted lines rather than converting the home total,
     * so the breakdown under "To pay from here" always adds up to the
     * figure itself — per-line rounding can't leave a stray cent.
     */
    const committedHeld = committedLines.reduce((sum, l) => sum + l.amountMinor, 0);

    const ledger = ledgers.get(card.id) ?? { cardId: card.id, balanceMinor: card.openingBalanceMinor, movements: [] };
    const flow = periodFlow(ledger, state.period);

    const foreignCurrency = card.foreignCurrency?.trim().toUpperCase();
    const legLedger = foreignCurrency ? ledgers.get(foreignLegId(card.id)) : undefined;
    const foreignLeg =
      foreignCurrency && legLedger
        ? {
            currency: foreignCurrency,
            balanceMinor: legLedger.balanceMinor,
            flow: periodFlow(legLedger, state.period),
            estimated: !anchored.has(foreignLegId(card.id)),
          }
        : null;

    return {
      card,
      foreignLeg,
      estimated: !anchored.has(card.id),
      balanceMinor: ledger.balanceMinor,
      fundedInMinor: flow.inMinor,
      spentMinor: flow.outMinor,
      committedMinor: committedHeld,
      committedLines,
      shortMinor: card.isCard ? 0 : Math.max(0, committedHeld - ledger.balanceMinor),
      flow,
      categoryNames: [...categoryNames],
    };
  });
}

/**
 * What one account needs to receive this month: the sum of every planned line
 * that draws from it and has not yet been transferred.
 *
 * This is the dashboard's "move this much to each account" answer. It resolves
 * per leaf (a subcategory can override its category's card), and splits the
 * total by whether the line's CATEGORY has been marked transferred — the state
 * the dashboard's slider writes.
 *
 * Deliberately not keyed on whether the bills are paid. Paying a bill from an
 * account says nothing about whether the salary money was moved there, and
 * conflating the two made an account with settled bills read as "all moved"
 * before the user had transferred anything.
 */
export interface AccountTransferView {
  card: Card;
  /** Still to move onto this card, in the card's OWN currency. */
  toTransferMinor: Minor;
  /**
   * The same figure in the HOME currency, for sums across accounts.
   *
   * Both are needed and neither can serve twice. `toTransferMinor` is what to
   * type into a transfer for this one account, so it must be in that account's
   * unit — but adding those across accounts would add dollars to rupees and
   * produce a number that is not money at all. Totals use this one.
   */
  toTransferHomeMinor: Minor;
  /** Everything planned against this card this month, moved or not. */
  plannedMinor: Minor;
  /**
   * The same figure in the HOME currency, for sums across accounts.
   *
   * `plannedMinor` is in the account's own currency, which is right for its own
   * row and wrong to add up — dollars and rupees together are not money in any
   * unit. Totals use this one, exactly as they do for `toTransferHomeMinor`.
   */
  plannedHomeMinor: Minor;
  /** Already moved (transferred or completed). */
  movedMinor: Minor;
  /**
   * What the tick RECORDED as moved, in the account's own currency — the
   * bank's figure when a message confirmed it, else the plan frozen at the
   * tap. Null while pending or for an old tick that stored no figure.
   *
   * The ticked row shows this rather than `plannedMinor`: the plan can be
   * edited after the money moved, and the row then claimed a sum that never
   * left the bank.
   */
  recordedMinor: Minor | null;
  /** Number of lines still awaiting a transfer. */
  pendingCount: number;
  /** Category names drawing from this card, for the row's subtitle. */
  categoryNames: string[];
  /**
   * The currency the figures above are IN.
   *
   * Bills are planned in the home currency, so a foreign account's totals are
   * converted into the currency it actually holds — asking someone to move
   * "578,214" onto a USD account is a number 323× too large, and rendering it
   * without a unit is how that goes unnoticed. Every row now states its own
   * unit rather than the screen assuming one.
   */
  currency: string;
  /**
   * True when this account holds something other than the home currency AND
   * the app has no rate to convert by.
   *
   * The figures then pass through UNCONVERTED, which is wrong but visible: the
   * UI can say "no rate" rather than presenting a confidently mistaken number.
   * Only USD has a stored rate — see `toHomeMinor`.
   */
  needsRate: boolean;
  /**
   * True when nothing at all is planned against this account this month.
   *
   * Distinct from `toTransferMinor === 0`, which an account reaches by having
   * its money moved — that is a completed action and reads as one. This one has
   * no action to complete, so the dashboard renders it inert rather than ticked.
   */
  empty: boolean;
}

/**
 * The "Money to move" header: the account rows below it, added up.
 *
 * It used to be its own sum — every expense line's plan — and so disagreed
 * with the rows it sits over. A ticked row shows what the tick RECORDED (the
 * bank's figure, or the plan frozen at the tap), and a plan edited after the
 * money moved left the header at 621,880 over rows adding to 587,217. Summing
 * the rows makes the two one number by construction:
 *
 *   - a moved account counts what was recorded, a pending one its plan;
 *   - each row counts as printed (whole units, see `sumAsShown`), so cents on
 *     a loan instalment cannot leave the header a rupee off its rows;
 *   - a foreign account's row is converted back to the home currency.
 *
 * Still fixed for the month: neither a plan nor a recorded figure moves as
 * spending is logged. The caption carries progress.
 */
export function selectMonthlyConversion(state: AppState): Minor {
  return sumAsShown(
    selectAccountTransfers(state).map((account) =>
      account.recordedMinor != null
        ? toHomeMinor(account.recordedMinor, account.card, state.currency, state.rates)
        : account.plannedHomeMinor,
    ),
  );
}

export function selectAccountTransfers(state: AppState): AccountTransferView[] {
  const views = selectCategoryViews(state);

  return state.cards
    .filter((card) => !card.isCard && !card.archivedAt)
    .map((card) => {
      let toTransfer = 0;
      let planned = 0;
      let moved = 0;
      let pendingCount = 0;
      const categoryNames = new Set<string>();

      for (const view of views) {
        for (const sub of view.rawSubcategories) {
          if (resolveCardId(sub.cardId, view.category.cardId) !== card.id) continue;

          const line = view.subcategories.find((p) => p.id === sub.id);
          if (!line) continue;
          // Income lands *in* an account rather than being moved out to it.
          if (sub.type === 'income') continue;

          /*
           * What this line asks the account for: the PLAN, always.
           *
           * This figure is a transfer target, and a target has to hold still.
           * The user reads it once after the salary lands, converts it against
           * a USD balance, and moves that sum — so a number that changes as the
           * month is logged cannot be acted on: the amount you converted
           * yesterday is not the amount showing today.
           *
           * It used to take the larger of plan and actual (and, for a dated
           * bill, the actual outright). That made "money to move" GROW with
           * spending: a line named "Others" with no plan and LKR 154,460 logged
           * against it contributed the whole 154,460, pushing the total past
           * 700K when the real plan was 592K. Overspending is worth surfacing,
           * but it belongs on the board, which compares plan against actual per
           * line — not in the one figure whose job is to stay fixed.
           *
           * Note this reads `plannedMinor` rather than `effectiveAmount`, so an
           * ongoing budget contributes its plan even before its first receipt:
           * the money still has to be on the card to be spent.
           */
          /*
           * The line's plan for THIS month: a one-time cost only in its own
           * month, a yearly bill as its monthly twelfth. Taking `plannedMinor`
           * raw asked for every one-time cost on record every month, and for a
           * whole year's insurance each month. Shared with the ledger so the
           * figure moved and the figure recorded are the same.
           */
          if (!appliesToPeriod(line, state.period)) continue;
          const amount = monthlyPlanOf(sub, state.period);
          planned += amount;
          categoryNames.add(view.category.name);

          /*
           * Moved-ness comes from the CATEGORY's transfer state, not from
           * whether its bills are paid.
           *
           * These are two different real-world steps and were conflated here: a
           * bill being `paid` meant "this account needs no more money", so an
           * account whose bills happened to be settled showed as fully moved
           * even though the user had never transferred anything — and the
           * slider could not be reverted, because the state it reads was never
           * the state it writes.
           *
           * Paying a bill from an account says nothing about whether the salary
           * money was moved there; the user might have paid it from whatever
           * balance was already sitting on the card.
           */
          /*
           * Read from the ACCOUNT's own state, not its categories'.
           *
           * A category funded by three accounts has one flag between them, so
           * using it here meant money arriving at one account marked the other
           * two moved as well. `account_transfers` is per account, which is
           * what this figure has always been about.
           */
          // `?.` on the map itself: it is populated by a migration-backed
          // repo, and a partial state (a fixture, a store mid-hydration) must
          // not take the board down over a display flag.
          const transferred =
            (state.accountTransferStates?.get(card.id)?.status ?? 'pending') === 'transferred';

          if (transferred) {
            moved += amount;
          } else {
            toTransfer += amount;
            pendingCount += 1;
          }
        }
      }

      /*
       * Into the currency this account actually HOLDS.
       *
       * Everything summed above is in the home currency, because that is what
       * bills are planned in. For a local account that is already right and
       * `fromHomeMinor` is the identity. For a USD account it is not: telling
       * someone to move "578,214" onto an account denominated in dollars is a
       * figure 323× too large, and it was previously rendered with no unit at
       * all, so nothing on screen would have given it away.
       *
       * Converted at the very end rather than per line, so one rounding
       * happens to each total instead of one per bill.
       */
      const held = accountCurrency(card, state.currency);
      // Via the shared helper rather than comparing against `state.currency`
      // directly: it applies the same default for a home currency that is
      // absent (a partial state, a fixture), so the two cannot disagree about
      // what "foreign" means.
      const foreign = isForeignAccount(card, state.currency);
      const convert = (minor: Minor) => fromHomeMinor(minor, card, state.currency, state.rates);

      return {
        card,
        toTransferMinor: convert(toTransfer),
        toTransferHomeMinor: toTransfer,
        plannedMinor: convert(planned),
        plannedHomeMinor: planned,
        movedMinor: convert(moved),
        recordedMinor:
          state.accountTransferStates?.get(card.id)?.status === 'transferred'
            ? (state.accountTransferStates.get(card.id)?.amountMinor ?? null)
            : null,
        pendingCount,
        categoryNames: [...categoryNames],
        currency: held,
        // Foreign with NO STORED RATE — so there is nothing to convert by and
        // the figures above are still in home units. Once this meant "not USD",
        // because one scalar rate was all the app had; any pair converts now,
        // so the question is whether this particular rate has been fetched.
        needsRate: foreign && rateBetween(state.rates, held, state.currency) === null,
        // Emptiness is a fact about the PLAN, so it is judged before any
        // conversion: a rate of zero must not make a funded account look empty.
        empty: planned === 0,
      };
    })
    /*
     * Ordered by what the account is FOR, not by what is left to move.
     *
     * Sorting on `toTransferMinor` re-ordered the list mid-task: ticking an
     * account drops its outstanding figure to zero, so the row slid to the
     * bottom and the next one jumped up into the spot the user was already
     * reaching for — marking the wrong account transferred.
     *
     * `plannedMinor` is fixed for the month, so the list a user works down
     * stays put under their finger. Ticked rows are dimmed in place (see the
     * dashboard's `done`), which shows progress without moving anything.
     */
    .filter((account) => !account.empty)
    .sort((a, b) => b.plannedMinor - a.plannedMinor || a.card.id.localeCompare(b.card.id));
}

/**
 * An unpaid line surfaced on the dashboard, with how close its due date is.
 * Overdue first, then soonest — the order the user should act in.
 */
export interface ReminderView {
  subcategory: Subcategory;
  categoryName: string;
  categoryColor: string;
  card: Card | undefined;
  amountMinor: Minor;
  status: SubcategoryStatus;
  dueDate: Date;
  daysUntil: number;
  urgency: DueUrgency;
}

/** A bill with a saving plan, plus how far along it is. */
export interface SavingPlanView {
  subcategory: Subcategory;
  categoryName: string;
  categoryColor: string;
  plan: SavingPlan;
  progress: SavingPlanProgress;
}

/**
 * Every bill that carries a saving plan, with progress derived from how many
 * months have actually been marked paid since the plan started.
 *
 * Counting *paid months* rather than a stored running total means the figure
 * can never drift from the checklist the user actually ticks, and re-opening
 * an old month corrects it automatically.
 */
export function selectSavingPlans(state: AppState, today = new Date()): SavingPlanView[] {
  const plans: SavingPlanView[] = [];

  for (const category of state.categories) {
    for (const sub of state.subcategories) {
      if (sub.categoryId !== category.id) continue;
      if (sub.planTargetMinor == null || !sub.planDueDate) continue;

      const plan: SavingPlan = {
        targetMinor: sub.planTargetMinor,
        dueDate: sub.planDueDate,
        startDate: sub.planStartDate ?? sub.createdAt,
      };

      // Each paid month contributed that month's planned set-aside.
      const paidPeriods = stateRepo.paidPeriodCount(sub.id);
      const saved = paidPeriods * sub.plannedMinor;

      plans.push({
        subcategory: sub,
        categoryName: category.name,
        categoryColor: category.color,
        plan,
        progress: savingPlanProgress(plan, saved, today),
      });
    }
  }

  // Soonest due first — the ones needing attention lead.
  return plans.sort((a, b) => a.progress.daysUntilDue - b.progress.daysUntilDue);
}

export function selectReminders(state: AppState, today = new Date()): ReminderView[] {
  const reminders: ReminderView[] = [];

  for (const category of state.categories) {
    const subs = state.subcategories.filter((s) => s.categoryId === category.id);
    for (const sub of subs) {
      if (sub.type === 'income' || sub.paysCardId) continue;

      /*
       * A spending budget is never a reminder.
       *
       * It has no single payment to make and is never ticked "paid" as a whole
       * — its spend is the running sum of its entries — so it could never leave
       * this list once its due day passed. A grocery budget sat on the
       * dashboard reading "2 days overdue" permanently, which is both wrong and
       * the kind of false alarm that teaches people to ignore the section.
       *
       * That reasoning holds only for a budget with NO monthly figure. One that
       * has a figure — a LKR 15,000 transfer to Weligama every month — does
       * have a completion state now: it is done when its spending reaches the
       * budget (see `isObligationMet`). So it can leave this list, which is the
       * whole thing that made it unsafe to show, and excluding it meant a real
       * monthly obligation with a real due day never appeared in "Coming up"
       * at all.
       *
       * A budget-less ongoing line is still skipped, for exactly the original
       * reason: nothing it can reach makes it finished.
       */
      if (isOngoing(sub.frequency) && sub.plannedMinor <= 0) continue;

      // A flexible bill has no fixed date, so it can never be "overdue" and
      // must not appear in the due-date reminder list.
      const effectiveDueDay = sub.dueDay ?? category.dueDay;
      if (isFlexibleDueDay(effectiveDueDay)) continue;

      /*
       * The NEXT time this line falls due — not its date in the browsed month.
       *
       * `state.period` is whichever month the user is looking at, so anchoring
       * the reminder to it meant scrolling back to review March made every
       * unpaid March line report as weeks overdue, and scrolling forward made
       * next month's bills read as comfortably distant when one is due
       * tomorrow. "Coming up" is a statement about today, so it is computed
       * against today: this month's date while it is still ahead, otherwise the
       * same day next month.
       *
       * A line already ticked paid never reaches here (checked above), so a
       * settled bill cannot roll forward and reappear as upcoming.
       */
      const dueDate = nextDueDate(effectiveDueDay, today);
      /*
       * Paid or not is judged in the month the reminder is FOR — the month of
       * `dueDate` — not the month being browsed. "Coming up" is about today;
       * reading October's board while December's dates were shown listed every
       * December budget as untouched and due "Today" on a past month's screen.
       */
      const forPeriod = periodKey(dueDate);
      const onScreen = forPeriod === state.period;
      const monthState = onScreen
        ? state.states.get(sub.id)
        : (state.history?.states ?? []).find((st) => st.subcategoryId === sub.id && st.period === forPeriod);
      const monthActual = onScreen
        ? (state.transactionTotals.get(sub.id) ?? null)
        : (state.history?.transactions ?? [])
            .filter((t) => t.subcategoryId === sub.id && t.period === forPeriod && t.deletedAt == null)
            .reduce<number | null>((sum, t) => (sum ?? 0) + t.amountMinor, null);
      const status: SubcategoryStatus = (monthState?.status as SubcategoryStatus) ?? 'pending';
      /*
       * Done means done — by whichever rule this line's kind uses.
       *
       * A dated bill is done when ticked; a budgeted ongoing line is done when
       * its spending reaches the budget. Testing `status` alone would leave a
       * fully-spent Weligama transfer sitting in "Coming up" for the rest of
       * the month, which is the permanent-overdue problem the old exclusion
       * existed to prevent.
       */
      if (
        isObligationMet({
          frequency: sub.frequency,
          status,
          plannedMinor: sub.plannedMinor,
          actualMinor: monthActual,
        })
      ) {
        continue;
      }


      reminders.push({
        subcategory: sub,
        categoryName: category.name,
        categoryColor: category.color,
        card: state.cards.find(
          (c) => c.id === resolveCardId(sub.cardId, category.cardId),
        ),
        /*
         * `??` is wrong here and was the "LKR 0" on screen: a logged actual of
         * zero is not nullish, so it won any comparison against the plan. A
         * bill can legitimately be logged at 0 (a waived charge), and the
         * reminder should then show what is still PLANNED, not the zero.
         */
        // A part-spent budget is owed only what is LEFT of it.
        amountMinor: isOngoing(sub.frequency)
          ? Math.max(0, sub.plannedMinor - (monthActual ?? 0))
          : monthState?.actualMinor || sub.plannedMinor,
        status,
        dueDate,
        daysUntil: daysUntil(dueDate, today),
        urgency: urgencyFor(dueDate, today),
      });
    }
  }

  return reminders.sort((a, b) => a.daysUntil - b.daysUntil);
}

export interface LoanView {
  loan: Loan;
  installmentMinor: Minor;
  totalInterestMinor: Minor;
  paidCount: number;
  remainingMinor: Minor;
  progressPct: number;
}

/**
 * Installments paid on the loan's board line since the loan was added, beyond
 * what the typed "installments paid" already covered. See `selectLoanViews`.
 */
function paidSinceAdded(state: AppState, loan: Loan): number {
  const lineIds = new Set(
    (state.history?.lines?.length ? state.history.lines : state.subcategories)
      .filter((line) => line.loanId === loan.id)
      .map((line) => line.id),
  );
  if (lineIds.size === 0) return 0;
  /*
   * The month the typed count was true AS OF. Saving the loan form back-dates
   * `startDate` by the count ("8 paid" saved in August → December), so start
   * + count is the month it was typed; the typed figure covers every month
   * before it, and payments from that month on are new.
   */
  const from = shiftPeriod(periodKey(new Date(loan.startDate)), loan.paidInstallments);

  const paid = new Set<string>();
  for (const t of state.history?.transactions ?? []) {
    if (lineIds.has(t.subcategoryId) && t.deletedAt == null && t.amountMinor > 0 && t.period >= from) paid.add(t.period);
  }
  for (const st of state.history?.states ?? []) {
    if (lineIds.has(st.subcategoryId) && st.status === 'paid' && st.period >= from) paid.add(st.period);
  }
  return paid.size;
}

export function selectLoanViews(state: AppState): LoanView[] {
  return state.loans.map((loan) => {
    const terms = {
      principalMinor: loan.principalMinor,
      annualRatePct: loan.annualRatePct,
      termMonths: loan.termMonths,
      // Reducing-balance vs flat — a lease quoted flat costs materially more
      // per month than the same headline rate reducing. See core/amortization.
      interestMethod: loan.interestMethod,
    };
    const schedule = buildSchedule(terms);
    // Prefer the explicit "installments paid" the user entered; fall back to
    // deriving it from the start date for loans created before that field
    // existed (where it defaults to 0).
    /*
     * The typed count is where the loan STOOD when it was added — not forever.
     *
     * "8 paid" typed in August stayed 8 while the board recorded the
     * installments of August, September and October, so the loan read three
     * months behind and its remaining balance three installments too high.
     * Every month since that the loan's own line was paid adds one; a month the
     * typed figure already covered is not counted twice.
     */
    const paidCount =
      loan.paidInstallments > 0
        ? Math.min(loan.termMonths, loan.paidInstallments + paidSinceAdded(state, loan))
        : paymentsElapsed(loan.startDate, loan.termMonths);

    return {
      loan,
      installmentMinor: schedule.installmentMinor,
      totalInterestMinor: schedule.totalInterestMinor,
      paidCount,
      remainingMinor: remainingBalance(terms, paidCount),
      progressPct: loan.termMonths > 0 ? (paidCount / loan.termMonths) * 100 : 0,
    };
  });
}

/** One buddy loan falling due, as the dashboard's "Coming up" renders it. */
export interface BuddyReminderView {
  loan: BuddyLoan;
  /** What is still owed — never the original amount once part paid. */
  remainingMinor: Minor;
  dueDate: Date;
  daysUntil: number;
  urgency: DueUrgency;
}

/**
 * Buddy loans that belong beside the bills in "Coming up".
 *
 * Kept as its own selector rather than folded into `selectReminders`, because
 * that one returns `ReminderView`, whose every field is a `Subcategory` — a
 * board line with a category, a card and a monthly period. A friend's loan has
 * none of those, and widening the shared type with a pile of nullable fields
 * would push the difference into every consumer. Two small selectors and one
 * merge at the call site keeps each honest about what it describes.
 *
 * Returns nothing at all when the add-on is switched off, so a user who never
 * enables it cannot see one of these on their dashboard.
 */
export function selectBuddyReminders(
  state: AppState,
  today = new Date(),
): BuddyReminderView[] {
  if (!parseEnabled(state.miniApps).has('buddyloans')) return [];

  const byLoan = new Map<string, BuddyRepaymentRow[]>();
  for (const repayment of state.buddyRepayments) {
    const bucket = byLoan.get(repayment.loanId) ?? [];
    bucket.push(repayment);
    byLoan.set(repayment.loanId, bucket);
  }

  return dueBuddyLoans(state.buddyLoans, byLoan, today).map((entry) => ({
    loan: entry.loan,
    remainingMinor: entry.remainingMinor,
    // Non-null by construction: `dueBuddyLoans` drops every dateless record.
    dueDate: entry.loan.dueOn!,
    daysUntil: entry.daysUntil,
    urgency: entry.urgency,
  }));
}

/**
 * Tracked items due for replacement, for the dashboard's "Coming up".
 *
 * ## Why the refills are a PARAMETER
 *
 * This module is imported by pure selector tests that stub `~/db/repositories`
 * and run in plain node. Reading refills here — from any repository path —
 * pulls `expo-sqlite` and therefore React Native's Flow-typed entry point into
 * that graph, which vitest cannot parse: it took out three unrelated suites.
 *
 * So the caller supplies them. The dashboard already knows how to read a
 * repository; this selector only has to decide what is due.
 */
export function selectTrackerReminders(
  state: AppState,
  refillsByItem: ReadonlyMap<string, readonly RefillLike[]>,
  today = new Date(),
): TrackerReminder[] {
  if (!parseEnabled(state.miniApps).has('trackers')) return [];
  if (state.trackedItems.length === 0) return [];

  return trackerReminders(state.trackedItems, refillsByItem, today);
}

/** An account the bank keeps texting about that the app does not know. */
export interface UnknownAccount {
  /** The last four digits, as the messages show them. */
  tail: string;
  /** How many recent messages name it. */
  count: number;
  /** Those messages, newest first — what the detail sheet shows. */
  messages: ParsedSms[];
  /**
   * Set when the messages are a BILL's — a card issuer's payment receipt, a
   * utility statement or receipt. The number is then the card being paid or
   * the electricity account, so the useful action is "link it to that bill",
   * not "add it as one of your accounts".
   */
  bill: { card: boolean; biller: string | null; accounts: string[] } | null;
}

/** The bill's own account a message names, or '' — see `UnknownAccount.bill`. */
export function billAccountOf(sms: ParsedSms): string {
  return billNumberOf(sms);
}

/**
 * Accounts named by recent bank messages (60 days) that are not the user's.
 *
 * On the user's phone four real accounts were missing — the one the salary
 * lands in among them — so every move through them sat in the queue as an
 * unexplained debit or credit, and an own-account transfer could never be
 * recognised. Naming them is the fix the user can make in one tap.
 * Only fragments that identify an account (four digits or a bank mask) count.
 */
export function selectUnknownAccounts(state: AppState): UnknownAccount[] {
  const byTail = new Map<string, ParsedSms[]>();
  const counts = new Map<string, number>();
  const parsed: (ParsedSms | null)[] = state.recentAccountMessages?.length
    ? state.recentAccountMessages
    : (state.smsDrafts ?? []).map((draft) => draft.parsed as ParsedSms);
  const fragments = state.recentAccountFragments?.length
    ? state.recentAccountFragments
    : (state.smsDrafts ?? []).map((draft) => accountFragmentOf(draft.parsed));
  fragments.forEach((fragment, index) => {
    const digits = fragment.replace(/\D/g, '');
    if (digits.length < 4 && !/[X*•x]/.test(fragment)) return;
    if (ownerOfAccount(state.cards, fragment)) return;
    // A bank mask keeps only its suffix as the recognisable end: "13802XXXXX40" → "…40".
    const masked = fragment.match(/[X*•x]+(\d+)$/);
    const tail = masked ? `…${masked[1]}` : digits.slice(-4);
    counts.set(tail, (counts.get(tail) ?? 0) + 1);
    const sms = parsed[index];
    if (sms) byTail.set(tail, [...(byTail.get(tail) ?? []), sms]);
  });
  const ignored = new Set(state.ignoredAccountTails ?? []);
  const linked = new Set(
    (state.merchantRules ?? []).filter((rule) => rule.subcategoryId).map((rule) => rule.pattern),
  );
  return [...counts.entries()]
    .filter(([tail]) => !ignored.has(tail))
    .map(([tail, count]): UnknownAccount => {
      const messages = byTail.get(tail) ?? [];
      const billMessages = messages.filter((sms) => billAccountOf(sms));
      const accounts = [...new Set(billMessages.map(billAccountOf))];
      return {
        tail,
        count,
        messages,
        bill: accounts.length
          ? {
              // A card receipt names no biller ("Card Payment" is the type).
              card: billMessages.every((sms) => sms.kind === 'bill_payment' && !sms.account && /card/i.test(sms.merchant)),
              biller:
                billMessages.find((sms) => sms.merchant && !/^card payment$/i.test(sms.merchant))?.merchant ?? null,
              accounts,
            }
          : null,
      };
    })
    // A bill account already linked to a line is handled — nothing to ask.
    .filter((account) => !account.bill || !account.bill.accounts.every((a) => linked.has(payeeAccountKey(a))))
    .sort((a, b) => b.count - a.count);
}

/**
 * The month in plain answers — what is still to pay (per line, so an
 * overspend never hides a bill), budget pace, where money went, and last
 * month's spending for comparison. Feeds Home's "This month" and the month
 * detail screen.
 */
export function selectMonthInsights(
  state: AppState,
): MonthInsights & {
  /** Budget (ongoing-line) spending logged this month up to today. */
  budgetSpentToDateMinor: Minor;
  /** Last month's budget spending, in full. */
  lastMonthSpentMinor: Minor | null;
  /** Last month's budget spending up to the same day of the month. */
  lastMonthToDateMinor: Minor | null;
} {
  const views = selectCategoryViews(state);
  const lines: InsightLine[] = views.flatMap((view) =>
    view.subcategories.map((planned) => {
      const raw = view.rawSubcategories.find((s) => s.id === planned.id);
      return {
        ...planned,
        categoryName: view.category.name,
        isDebt: Boolean(raw?.loanId || raw?.paysCardId),
        dueDay: raw?.dueDay ?? null,
      };
    }),
  );
  const insights = monthInsights(lines, state.period, new Date());

  /*
   * Against last month — BUDGET spending only, both sides from the same
   * logged entries, cut at the same day of the month.
   *
   * Bills are left out on purpose: rent on the 1st or a card paid on the 28th
   * swings a to-date total by more than all the groceries put together, so a
   * "28% more" early in the month only meant the rent was paid. And a bill
   * ticked by hand has no entry, so mixing ticked actuals (this month) with
   * entries (last month) compared two different things.
   *
   * Archived lines count too (history.lines): last month's fuel budget still
   * spent money even if it was renamed or removed since.
   */
  const prev = shiftPeriod(state.period, -1);
  const allLines = state.history?.lines?.length
    ? state.history.lines
    : views.flatMap((v) => v.rawSubcategories);
  const budgetIds = new Set(
    allLines.filter((s) => s.type !== 'income' && !s.paysCardId && isOngoing(s.frequency)).map((s) => s.id),
  );
  const txs = (state.history?.transactions ?? []).filter(
    (t) => t.deletedAt == null && budgetIds.has(t.subcategoryId),
  );
  /** Spent in `period` up to (and including) day `day`, counted from the period's first day. */
  const upTo = (period: string, day: number) => {
    const [y, m] = period.split('-').map(Number);
    const cutoff = new Date(y, m - 1, day + 1).getTime();
    return txs
      .filter((t) => t.period === period && new Date(t.date).getTime() < cutoff)
      .reduce((sum, t) => sum + t.amountMinor, 0);
  };
  const prevTx = txs.filter((t) => t.period === prev);
  const day = insights.dayOfMonth;
  return {
    ...insights,
    budgetSpentToDateMinor: day > 0 ? upTo(state.period, day) : 0,
    lastMonthSpentMinor: prevTx.length ? prevTx.reduce((sum, t) => sum + t.amountMinor, 0) : null,
    lastMonthToDateMinor: prevTx.length ? upTo(prev, day) : null,
  };
}

/**
 * Budgets the last few finished months say are the wrong size — "raise
 * Groceries to 43K, you went over in 3 of 3 months". Running budgets only:
 * bills, loan installments and card payments are fixed by someone else.
 * Reads the DB (split-aware `monthlyHistory`), so call it from a memo keyed
 * to the period and the lines, not on every render.
 */
export function selectBudgetFit(state: AppState): BudgetFit[] {
  const lines = selectCategoryViews(state).flatMap((view) =>
    view.rawSubcategories
      .filter(
        (s) =>
          s.type !== 'income' &&
          !s.archivedAt &&
          !s.paysCardId &&
          !s.loanId &&
          isOngoing(s.frequency),
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        categoryName: view.category.name,
        plannedMinor: s.plannedMinor,
        createdPeriod: s.createdAt ? periodKey(new Date(s.createdAt)) : null,
        months: transactionRepo.monthlyHistory(s.id, 6),
      })),
  );
  return budgetFit(lines, state.period);
}

/**
 * Money in and out over any date range, optionally one category — the list
 * tab's filterable top card. Reads every month on record (`history`), so
 * "last year" works as well as "today". See `rangeSpending`.
 */
export function selectRangeSpending(
  state: AppState,
  span: DateSpan,
  categoryIds: readonly string[],
  today: Date = new Date(),
): RangeSpending {
  const from = span.from.getTime();
  const to = span.to.getTime();
  const transactions = state.history.transactions.filter((t) => {
    const at = new Date(t.date).getTime();
    return at >= from && at < to;
  });
  const splitsBy = transactionSplitRepo.byTransactions(transactions.map((t) => t.id));
  return rangeSpending({
    transactions,
    splits: [...splitsBy.values()].flat(),
    lines: state.history.lines.map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type,
      categoryId: l.categoryId,
      paysCardId: l.paysCardId,
      transferIn: l.type === 'income' && TRANSFER_IN_LINE.test(l.name),
    })),
    categories: state.history.categories,
    span,
    categoryIds,
    today,
  });
}

/**
 * The transaction explorer's figures and rows for one filter — see
 * features/transactions/logic/explore. Reads the whole history (archived lines
 * and categories too: their payments still happened).
 */
export function selectExplore(state: AppState, filter: TxnFilter, today: Date = new Date()): ExploreResult {
  const from = filter.span.from.getTime();
  const to = filter.span.to.getTime();
  const transactions = state.history.transactions.filter((t) => {
    const at = new Date(t.date).getTime();
    return at >= from && at < to;
  });
  const splitsBy = transactionSplitRepo.byTransactions(transactions.map((t) => t.id));
  return exploreTransactions({
    transactions,
    splits: [...splitsBy.values()].flat(),
    lines: state.history.lines.map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type,
      categoryId: l.categoryId,
      cardId: l.cardId,
      paysCardId: l.paysCardId,
      transferIn: l.type === 'income' && TRANSFER_IN_LINE.test(l.name),
    })),
    moves: (state.history.moves ?? []).map((m) => ({
      id: m.id,
      fromCardId: m.fromCardId ?? null,
      toCardId: m.toCardId,
      amountMinor: m.amountMinor,
      sentMinor: m.sentMinor ?? null,
      fromLeg: m.fromLeg ?? null,
      toLeg: m.toLeg ?? null,
      date: m.date,
      note: m.note ?? null,
    })),
    categories: state.history.categories,
    accountNames: new Map(state.cards.map((c) => [c.id, accountName(c)])),
    filter,
    today,
  });
}

/** How each end of a move is denominated: the account's currency, or its foreign leg's. */
function fxLegCurrency(state: AppState) {
  const home = (state.currency || 'LKR').toUpperCase();
  const byId = new Map(state.cards.map((c) => [c.id, c]));
  return (cardId: string | null, leg: string | null | undefined) =>
    legCurrency(cardId ? byId.get(cardId) : undefined, leg ?? null, home);
}

function fxLineKind(state: AppState) {
  const byId = new Map(state.history.lines.map((l) => [l.id, l]));
  return (id: string) => {
    const l = byId.get(id);
    return l ? { type: l.type, transferIn: l.type === 'income' && TRANSFER_IN_LINE.test(l.name) } : null;
  };
}

/** Foreign currencies with income or conversions — empty when the user is single-currency. */
export function selectFxCurrencies(state: AppState): string[] {
  return fxCurrencies({
    transactions: state.history.transactions,
    moves: state.history.moves ?? [],
    currencyOfLeg: fxLegCurrency(state),
    home: (state.currency || 'LKR').toUpperCase(),
  });
}

/** Salary in a foreign currency and every conversion of it, over a date range. */
export function selectFxReport(state: AppState, currency: string, from: Date, to: Date): FxReport {
  return fxReport({
    currency,
    home: state.currency || 'LKR',
    transactions: state.history.transactions,
    moves: state.history.moves ?? [],
    lineKind: fxLineKind(state),
    currencyOfLeg: fxLegCurrency(state),
    from,
    to,
  });
}

/**
 * What is saved in a foreign currency right now — every account's balance in
 * it — and its home-currency worth at today's rate (the TT buying rate of the
 * bank holding the most, else the banks' average, else market).
 */
export function selectFxHoldings(
  state: AppState,
  currency: string,
): { totalMinor: number; holdings: FxHolding[]; rate: IncomeRate | null; homeMinor: number | null } {
  const home = (state.currency || 'LKR').toUpperCase();
  const ledgers = selectAccountLedgers(state);
  const { totalMinor, holdings } = fxHoldings({
    currency,
    home,
    accounts: state.cards.map((c) => ({
      id: c.id,
      currency: accountCurrency(c, home),
      foreignCurrency: c.foreignCurrency ?? null,
      archived: c.archivedAt != null,
    })),
    balanceOf: (legId) => ledgers.get(legId)?.balanceMinor,
  });
  const top = holdings[0] ? state.cards.find((c) => c.id === holdings[0].cardId) : undefined;
  const brand = top ? resolveBrand({ bankId: top.bankId, bankName: top.bankName }) : null;
  const rate = foreignLineRate(currency, brand && brand.id !== 'other' ? brand.id : null, {
    homeCurrency: home,
    bankRatesByCurrency: state.bankRatesByCurrency,
    rates: state.rates,
    savedUsdRate: state.usdRate,
  });
  return { totalMinor, holdings, rate, homeMinor: rate && rate.rate > 0 ? Math.round(totalMinor * rate.rate) : null };
}

/**
 * The same filter, month by month — the bars under Stats. `months` whole
 * calendar months ending with the one `end` falls in, oldest first.
 */
export function selectExploreTrend(
  state: AppState,
  filter: Omit<TxnFilter, 'span'>,
  end: Date,
  months = 6,
): { from: Date; expenseMinor: number; incomeMinor: number }[] {
  const out: { from: Date; expenseMinor: number; incomeMinor: number }[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const from = new Date(end.getFullYear(), end.getMonth() - i, 1);
    const to = new Date(end.getFullYear(), end.getMonth() - i + 1, 1);
    const r = selectExplore(state, { ...filter, span: { from, to } });
    out.push({ from, expenseMinor: r.expenseMinor, incomeMinor: r.incomeMinor });
  }
  return out;
}

/**
 * Bills still owed per a reminder or statement, soonest due first — see
 * features/bills/logic/billNotices. Cached on the inputs it reads, like the
 * other whole-history selectors.
 */
let billNoticeCache: { deps: unknown[]; value: OpenNotice[] } | null = null;
export function selectOpenBillNotices(state: AppState): OpenNotice[] {
  const today = periodDay(new Date());
  const deps = [state.billNotices, state.subcategories, state.categories, state.merchantRules, state.history, today];
  if (billNoticeCache && billNoticeCache.deps.every((d, i) => d === deps[i])) return billNoticeCache.value;
  const categoryName = new Map(state.categories.map((c) => [c.id, c.name]));
  const paid = new Set(
    (state.history?.states ?? []).filter((s) => s.status === 'paid').map((s) => `${s.subcategoryId}|${s.period}`),
  );
  const value = openBillNotices({
    notices: state.billNotices ?? [],
    lines: state.subcategories.map((s) => ({
      id: s.id,
      name: s.name,
      categoryName: categoryName.get(s.categoryId) ?? '',
      type: s.type,
    })),
    rules: state.merchantRules,
    payments: (state.history?.transactions ?? []).map((t) => ({ subcategoryId: t.subcategoryId, date: t.date })),
    paidIn: (lineId, period) => paid.has(`${lineId}|${period}`),
    today: new Date(),
  });
  billNoticeCache = { deps, value };
  return value;
}

function periodDay(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}
