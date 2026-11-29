/**
 * The SMS intake half of the store.
 *
 * Parsing, the review queue, the inbox drain and draft resolution — the largest
 * single subsystem, and the one with its own module-level state (the drain
 * re-entrancy guard below), which is why it is worth separating from the board
 * actions rather than leaving both in one 2500-line file.
 *
 * A zustand slice, not an independent store: it receives the same `set`/`get`
 * as every other action, so `get().refreshBoard()` and `get().cards` work here
 * exactly as they did inline. The slice is typed against the whole AppState for
 * that reason — it reads board state it does not own.
 */

import { aiHintFeedback, aiRuleBehind, teachSmartDetect, templateFeedback } from '~/features/sms/services/smartLearn';
import type { StateCreator } from 'zustand';
import {
  extractStatementBill,
  isRejectedAsNoise,
  looksTruncated,
  parseSms,
  splitItemisedFee,
  type ParsedSms,
} from '~/features/sms/logic/smsParser';
import { declaredIncomeFor, orderDraftsWithFees, reconcileSms } from '~/features/sms/logic/smsReconcile';
import { buildCategoryHistory, type CategoryHistory } from '~/features/sms/logic/categoryHistory';
import {
  isGenericTypeLabel,
  payeeAccountKey,
  planRuleUpsert,
  transferAmountKey,
} from '~/features/sms/logic/merchantRules';
import { logSmsIntake } from '~/features/sms/logic/smsIntakeLog';
import { FOREIGN_SKIP_REASON } from '~/features/sms/logic/accountMasks';
import { matchTransferToAccount } from '~/features/budget/logic/autoTransfer';
import { periodKey } from '~/features/budget/logic/planning';
import {
  accountFragmentOf,
  isForeignAccountMessage,
  ownerOfAccount,
  matchAccountLeg,
} from '~/features/sms/logic/accountMasks';
import { alertMoment, checkpointFromSms, legOf } from '~/features/accounts/logic/balanceCheckpoints';

/** "YYYY-MM-DD" of a local date, for same-day comparisons. */
function periodDay(date: Date): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
import { selectAccountTransfers } from '~/store/selectors';
import {
  pairInternalTransfers,
  cardPaymentTwins,
  bankTwinOfCardPayment,
  notAMovementReason,
  cancelReversals,
  reversalHasLoggedCharge,
  inferOwnAccounts,
  splitMergedMessages,
  EMPTY_SUMMARY,
  fingerprintMessage,
} from '~/features/sms/logic/smsInbox';
import {
  countWaiting,
  drainInbox,
  ensureInboxExists,
  watchInbox,
} from '~/features/sms/logic/smsInboxFile';
import { onForeground } from '~/shared/lib/network';
import { notifyDraftsImported } from '~/shared/lib/notifications';
import {
  accountMoveRepo,
  balanceCheckpointRepo,
  accountTransferRepo,
  merchantRuleRepo,
  meterReadingRepo,
  settingsRepo,
  smsInboxRepo,
  smsLogRepo,
  stateRepo,
  transactionRepo,
  subcategoryRepo,
  transactionSplitRepo,
  SETTINGS_KEYS,
} from '~/db/repositories';
import type { AppState } from '~/store/useAppStore';
import { isFuelLine } from '~/features/fuel/logic/fuelCharge';
import { applyFuelChoice } from '~/features/fuel/services/fuelCharges';
import { parseEnabled } from '~/shared/lib/miniApps';
import {
  billAccumulatesPerHouse,
  fileUnderHouseLine,
  houseForLine,
} from '~/features/budget/logic/houses';

/**
 * Whether a drain is in flight.
 *
 * Module-level rather than store state on purpose: it must be readable and
 * writable synchronously within one drain, and putting it in the store would
 * publish a meaningless flag to every subscriber and re-render the board twice
 * per import. See the guard in `drainSmsInbox`.
 */
let draining = false;

/**
 * What the most recent drain actually did, for the diagnostics alert.
 *
 * The drain has several branches that all end with "file cleared, nothing on
 * screen", and from the outside they are indistinguishable — which is why this
 * feature has been so hard to pin down. Recording the counts plus the pending
 * row total makes the branch that fired obvious: a message that was `queued` but
 * left zero pending rows is a UI/publish problem, one that came back
 * `duplicate` is a fingerprint already in the table, and one counted `ignored`
 * is a parser gap.
 *
 * Module-level and overwritten each drain: it is a live debugging aid, not
 * history.
 */
export let lastDrainReport: {
  at: number;
  messages: number;
  queued: number;
  duplicates: number;
  ignored: number;
  pendingRows: number;
  draftsInStore: number;
} | null = null;

/**
 * Fingerprints of messages already reported as unreadable this session.
 *
 * A message the parser cannot read is now LEFT IN THE FILE rather than
 * destroyed, so it is re-encountered on every poll tick. This keeps the
 * diagnostics panel showing it once instead of ten identical rows.
 *
 * Module-level and never pruned: it holds at most a handful of short strings
 * for the life of the process, and clearing it on drain would defeat the point.
 */
const loggedUnreadable = new Set<string>();

/** The actions this slice contributes. Derived from AppState so it cannot drift. */
export type SmsSlice = Pick<
  AppState,
  | 'ingestSmsText'
  | 'pruneSmsQueue'
  | 'loadSmsDrafts'
  | 'smsInboxWaiting'
  | 'refreshInboxCount'
  | 'drainSmsInbox'
  | 'watchSmsInbox'
  | 'syncSmsNow'
  | 'confirmDraft'
  | 'dismissDraft'
  | 'linkAccountToBill'
  | 'ignoreUnknownAccount'
>;

/**
 * Anchor each message's account to the balance it reports — see
 * `balance_checkpoints` in schema.ts. Returns how many were new.
 */
export function recordBalanceCheckpoints(
  get: () => AppState,
  entries: readonly { raw: string; sms: ParsedSms }[],
): number {
  const { cards, currency } = get();
  let added = 0;
  for (const entry of entries) {
    const checkpoint = checkpointFromSms(entry.sms, cards, currency);
    if (!checkpoint) continue;
    const isNew = balanceCheckpointRepo.create({
      cardId: checkpoint.cardId,
      balanceMinor: checkpoint.balanceMinor,
      at: checkpoint.at,
      source: 'sms',
      note: checkpoint.note,
      leg: checkpoint.leg,
      fingerprint: fingerprintMessage(entry.raw),
    });
    if (isNew) added += 1;
  }
  return added;
}

/**
 * Record each own-account transfer pair as a move between the two accounts.
 *
 * Both halves are dropped from review — moving money is not spending — but the
 * money did change accounts, and the balances must say so. Returns the
 * destination card of each pair's credit half, for the dashboard tick.
 *
 * Shared by the drain (pairs in one batch) and the queue clean-up (halves that
 * arrived in separate drains). A re-delivered message adds nothing: moves are
 * keyed by the credit message's fingerprint.
 */
function recordOwnAccountMoves(
  get: () => AppState,
  pairs: readonly { debit: ParsedSms; credit: ParsedSms }[],
  rawOf: (sms: ParsedSms) => string,
): Map<ParsedSms, string> {
  const ownedCards = get().cards.map((card) => ({
    id: card.id,
    accountNumber: card.accountNumber,
    last4: card.last4,
    foreignAccountNumber: card.foreignAccountNumber,
    foreignLast4: card.foreignLast4,
  }));
  const destinations = new Map<ParsedSms, string>();
  for (const pair of pairs) {
    const to = ownerOfAccount(ownedCards, accountFragmentOf(pair.credit));
    if (!to) continue;
    const from = ownerOfAccount(ownedCards, accountFragmentOf(pair.debit));
    const when = alertMoment(pair.credit.date, pair.credit.time) ?? new Date();
    accountMoveRepo.create({
      fromCardId: from && from.id !== to.id ? from.id : null,
      toCardId: to.id,
      period: periodKey(when),
      amountMinor: pair.credit.amountMinor,
      sentMinor: pair.debit.amountMinor,
      date: when,
      fingerprint: fingerprintMessage(rawOf(pair.credit)),
    });
    destinations.set(pair.credit, to.id);
  }
  // A move changes two balances and imports nothing, so callers that refresh
  // only "when something was queued" would leave both stale.
  if (destinations.size > 0) get().refreshBoard();
  return destinations;
}

/**
 * Decide whether a confirmed move into an account IS its monthly funding.
 *
 * It is when it covers what was asked — moving MORE than the plan is the
 * funding done; a small top-up is not. Then:
 *   - a month still pending is ticked, at the bank's figure;
 *   - a month the user already ticked by hand is CONFIRMED: the tick takes the
 *     bank's figure, and the ledger counts the move instead of the plan.
 * Anything smaller is an extra top-up, counted on its own beside the tick.
 */
function markFundedByMove(
  get: () => AppState,
  cardId: string,
  amountMinor: number,
  period: string,
  pending: readonly { cardId: string; toTransferMinor: number }[],
): boolean {
  const tick = accountTransferRepo.byPeriod(period).get(cardId);
  if (tick?.status === 'transferred') {
    // Already confirmed by an earlier move: this one is extra.
    if (tick.matchedAmountMinor != null) return false;
    if (amountMinor < (tick.amountMinor ?? 0)) return false;
    accountTransferRepo.confirm(cardId, period, amountMinor);
    get().refreshBoard();
    return true;
  }
  if (period !== get().period) return false;
  const row = pending.find((account) => account.cardId === cardId);
  if (!row || row.toTransferMinor <= 0 || amountMinor < row.toTransferMinor) return false;
  return get().markAccountTransferred(cardId, amountMinor);
}


/**
 * The confirmed-history model, rebuilt only when what it reads changed.
 *
 * `loadSmsDrafts` runs on every foreground and drain tick; re-parsing every
 * confirmed message each time would be the slowest thing it does. The query is
 * cheap, the parsing is not, so the parse is cached on a fingerprint of the
 * rows (message + chosen line) and the live line set.
 */
let historyCache: { key: string; history: CategoryHistory } | null = null;

function confirmedHistory(lineIds: readonly string[]): CategoryHistory {
  const rows = smsInboxRepo.confirmedWithLine();
  let hash = 0;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  };
  for (const row of rows) {
    mix(row.raw);
    mix(row.subcategoryId ?? '-');
  }
  for (const id of lineIds) mix(id);
  const key = `${rows.length}:${lineIds.length}:${hash}`;
  if (historyCache?.key === key) return historyCache.history;

  const history = buildCategoryHistory(rows, parseSms, new Set(lineIds));
  historyCache = { key, history };
  return history;
}

export const createSmsSlice: StateCreator<AppState, [], [], SmsSlice> = (set, get) => ({
  ingestSmsText(text) {
    const parsed = parseSms(text);
    if (!parsed) return null;
    // A pasted message anchors its account exactly as a drained one does.
    recordBalanceCheckpoints(get, [{ raw: parsed.raw, sms: parsed }]);

    /*
     * Persist BEFORE building the draft.
     *
     * The queue is a table now, so the duplicate check is the unique index on
     * `fingerprint` rather than a scan of what happens to be in memory. That
     * closes the hole the in-memory check left open: the same alert arriving
     * after a restart used to sail through, because the previous draft had
     * evaporated with the process.
     */
    const fingerprint = fingerprintMessage(parsed.raw);

    const inserted = smsInboxRepo.add({
      raw: parsed.raw,
      fingerprint,
      direction: parsed.direction,
      kind: parsed.kind,
      amountMinor: parsed.amountMinor,
      currency: parsed.currency,
      merchant: parsed.merchant,
      account: parsed.account,
      occurredOn: parsed.date,
      occurredAt: parsed.time,
    });

    /*
     * A repeat of a message the user already RESOLVED comes back for review.
     *
     * `add` returns false for two very different situations, and collapsing
     * them is what made a re-sent message disappear for good: the row may still
     * be pending (already on screen — nothing to do), or it may have been
     * confirmed/dismissed earlier, in which case the fingerprint blocks the
     * insert forever and the message is consumed from the file with nothing to
     * show for it. Reopening the resolved row puts it back in the queue.
     *
     * This is also what makes testing possible at all: sending yourself the same
     * alert twice used to work exactly once per install.
     */
    if (!inserted && !smsInboxRepo.isPending(fingerprint)) {
      smsInboxRepo.reopen(fingerprint);
      get().loadSmsDrafts();
      return get().smsDrafts.find((draft) => draft.parsed.raw === parsed.raw)?.id ?? null;
    }

    // 'duplicate' rather than null: the caller logs the outcome, and reporting
    // this as a parse failure made a successful deep link show an error beside
    // its own success (both the layout listener and the sms/index route ingest
    // a cold-start link, so the second delivery always lands here).
    if (!inserted) return 'duplicate';

    /*
     * A receipt that itemises a fee produces a SECOND row for it.
     *
     * An ATM e-receipt states two movements — "Amt(Approx.): 85000.00" and
     * "Txn Fee: 30.00" — and only the first used to survive. The fee was read
     * by `extractAmount`, recognised as not-the-transaction, and discarded, so
     * the account fell by 85,030 while the board recorded 85,000 and nothing
     * explained the gap.
     *
     * Queued, never auto-filed, exactly like the CEFTS charge: `reconcileSms`
     * sorts it onto the Bank charges line and the user confirms it. Inserted
     * directly rather than through a recursive `ingestSmsText` call, because
     * the synthetic text is not something `parseSms` should have to accept as
     * input — it is a movement this function already holds.
     *
     * Failure here is deliberately non-fatal: the withdrawal is the important
     * row, and losing the fee is far better than losing both.
     */
    const fee = splitItemisedFee(parsed);
    if (fee) {
      smsInboxRepo.add({
        raw: fee.raw,
        fingerprint: fingerprintMessage(fee.raw),
        direction: fee.direction,
        kind: fee.kind,
        amountMinor: fee.amountMinor,
        currency: fee.currency,
        merchant: fee.merchant,
        account: fee.account,
        occurredOn: fee.date,
        occurredAt: fee.time,
      });
    }

    /*
     * A utility statement leaves its METER READING behind.
     *
     * Recorded here — on arrival — rather than when the user confirms the bill,
     * because the reading is a fact the utility stated and is true whether or
     * not the bill is ever logged against a budget line. Tying it to
     * confirmation would punch a hole in the usage chart for every statement
     * dismissed as a duplicate, and those are the months the user is most
     * likely to want to compare against.
     *
     * Wrapped because a chart is not worth losing a bill over: if the reading
     * cannot be stored, the draft above still stands.
     */
    const statement = extractStatementBill(parsed.raw);
    if (statement?.accountNumber && statement.readingDate) {
      try {
        meterReadingRepo.record({
          accountNumber: statement.accountNumber,
          biller: parsed.merchant,
          // "YYYY-MM" from the reading date — the month the usage belongs to.
          period: statement.readingDate.slice(0, 7),
          readingDate: statement.readingDate,
          units: statement.units,
          readingCurrent: statement.readingCurrent,
          readingPrevious: statement.readingPrevious,
          totalDueMinor: statement.totalDueMinor,
          monthlyBillMinor: statement.monthlyBillMinor,
        });
      } catch {
        // Non-fatal by design — see above.
      }
    }

    // Rebuild from the table so the rows the user sees are exactly the rows
    // that are stored — no path where the two can drift apart.
    get().loadSmsDrafts();

    return get().smsDrafts.find((draft) => draft.parsed.raw === parsed.raw)?.id ?? null;
  },

  /**
   * Re-apply the intake rules to rows ALREADY sitting in the queue.
   *
   * The drain applies noise rejection and pair-cancellation to one batch, at
   * the moment messages leave the file. That leaves a gap the user hit
   * directly: rows queued by an earlier build stay exactly as that build
   * classified them, so improving the parser or adding a cancellation rule does
   * nothing for the eight messages already on their dashboard. Their Smart
   * Detect showed both halves of two internal transfers plus a row whose
   * merchant was their own bank balance, none of which any later drain would
   * ever revisit.
   *
   * So this is the retroactive pass. It re-parses each pending row from `raw`
   * (the fixed parser, not the snapshot that was stored) and dismisses:
   *
   *   - rows the current parser now recognises as noise — an OTP or promo that
   *     an older, more permissive parser let through;
   *   - both halves of every own-account transfer pair.
   *
   * Dismissed rather than deleted, exactly as `dismissDraft` does, so each
   * fingerprint still blocks a re-import. Idempotent: a second run finds
   * nothing left to dismiss, which is what makes it safe to call on every
   * launch.
   *
   * Returns how many rows it retired, for the caller to report or log.
   */
  pruneSmsQueue() {
    const rows = smsInboxRepo.pending();
    if (rows.length === 0) return 0;

    /*
     * Repair rows holding MORE THAN ONE message before anything else.
     *
     * A Shortcut that appended without a separator stored two alerts as one
     * row, and the amount was read out of the wrong one — the user's device had
     * LKR 10,000.00 recorded for a LKR 50.00 Dialog purchase, 200x too high.
     * Re-parsing alone cannot fix that: the row's `raw` genuinely contains both
     * messages, so any parser reading it will keep picking one message's amount
     * and another's merchant.
     *
     * So the row is split into its constituent messages, each re-ingested as
     * its own row (the fingerprint index makes an already-present piece a
     * no-op), and the merged original dismissed. Done first so the pruning
     * below sees the recovered pieces — one of them may be half of a transfer
     * pair, which it could never be while buried in a blob.
     */
    let splitRows = 0;
    for (const row of rows) {
      const pieces = splitMergedMessages(row.raw);
      if (pieces.length < 2) continue;

      // Only act when the split genuinely yields readable transactions;
      // otherwise leave the row alone rather than shredding it on a guess.
      const readable = pieces.filter((piece) => parseSms(piece) !== null);
      if (readable.length === 0) continue;

      for (const piece of readable) get().ingestSmsText(piece);
      smsInboxRepo.resolve(row.id, 'dismissed');
      splitRows += 1;
    }

    /*
     * Refresh the STORED parse of every pending row.
     *
     * The columns are a snapshot taken by whichever parser was current when the
     * message was drained, and nothing ever rewrote them. So a row queued
     * before `bank_charge` existed still reads `kind = 'transfer_out'`, and any
     * code reading the column — rather than re-parsing `raw` — keeps acting on
     * the old verdict. That is why the user's 25.00 CEFTS charge was filed by
     * name-matching rather than recognised as a fee.
     *
     * Confirmed and dismissed rows are deliberately NOT touched: reopening a
     * row whose money is already on the board would double-count it, and
     * rewriting history to match a newer parser buys nothing.
     */
    for (const row of smsInboxRepo.pending()) {
      const fresh = parseSms(row.raw);
      if (!fresh) continue;
      if (fresh.kind === row.kind && fresh.merchant === row.merchant) continue;

      smsInboxRepo.updateParse(row.id, {
        direction: fresh.direction,
        kind: fresh.kind,
        amountMinor: fresh.amountMinor,
        currency: fresh.currency,
        merchant: fresh.merchant,
        account: fresh.account,
        occurredOn: fresh.date,
        occurredAt: fresh.time,
      });
    }

    /*
     * Recover fees from receipts ALREADY sitting in the queue.
     *
     * The split runs during ingest, so without this it only ever helps messages
     * that arrive from now on — the user's existing ATM withdrawal would keep
     * showing 85,000 with its 30-rupee charge missing, and nothing would ever
     * revisit it. Same reasoning as the re-parse above: improving the parser
     * has to reach the rows already on the dashboard.
     *
     * Idempotent by construction. The fee row's own fingerprint blocks a second
     * insert, and `splitItemisedFee` refuses to split a row that is already a
     * fee, so repeated launches add nothing.
     */
    for (const row of smsInboxRepo.pending()) {
      const parsedRow = parseSms(row.raw);
      if (!parsedRow) continue;

      const fee = splitItemisedFee(parsedRow);
      if (!fee) continue;

      smsInboxRepo.add({
        raw: fee.raw,
        fingerprint: fingerprintMessage(fee.raw),
        direction: fee.direction,
        kind: fee.kind,
        amountMinor: fee.amountMinor,
        currency: fee.currency,
        merchant: fee.merchant,
        account: fee.account,
        occurredOn: fee.date,
        occurredAt: fee.time,
      });
    }

    // Re-read: the split above may have added rows and retired others.
    const current = smsInboxRepo.pending();
    const parsed = current.map((row) => ({ row, sms: parseSms(row.raw) }));

    /*
     * A row the CURRENT parser rejects as noise.
     *
     * Deliberately not "anything that fails to parse": a row the parser simply
     * cannot read is a parser gap, and dismissing it would destroy the evidence
     * — the same distinction the drain draws. See `isRejectedAsNoise`.
     */
    const doomed = new Set(
      parsed.filter((entry) => isRejectedAsNoise(entry.row.raw)).map((entry) => entry.row.id),
    );

    // Pair-cancellation over everything still standing, in time order, so the
    // two halves of a transfer find each other even when they were drained in
    // separate batches — which is exactly how they arrived.
    const movements = parsed.filter(
      (entry): entry is { row: (typeof current)[number]; sms: ParsedSms } =>
        entry.sms !== null && !doomed.has(entry.row.id),
    );

    /*
     * Own accounts, learned from the messages as well as from the cards.
     *
     * Cards usually carry no `last4` — onboarding picks banks from brand tiles
     * and never asks for account numbers — so relying on them alone left
     * `ownAccounts` empty and pairing did nothing at all. See
     * `inferOwnAccounts`.
     */
    const ownAccounts = inferOwnAccounts(
      parsed.map((entry) => entry.sms?.account ?? ''),
      /*
         Both tails AND both full numbers, exactly as the drain does.
         A stored tail can be stale (see the drain's note), and this pass is
         the one that re-evaluates an already-queued message after the user
         corrects an account number — so it must be at least as capable.
       */
      get().cards.flatMap((card) => [
        card.last4 ?? '',
        card.foreignLast4 ?? '',
        card.accountNumber ?? '',
        card.foreignAccountNumber ?? '',
      ]),
    );

    /*
     * Oldest first, so pairing sees the queue in the order the money moved.
     *
     * `receivedAt` breaks ties rather than leaving equal timestamps to the
     * sort's discretion: several of these alerts share a minute (the user has
     * two at 12:02), and an unstable order there would make which half of a
     * pair gets consumed vary between launches — so the same queue could prune
     * differently each time the app opened.
     */
    const ordered = [...movements].sort((a, b) => {
      const byWhen = `${a.sms.date ?? ''}${a.sms.time ?? ''}`.localeCompare(
        `${b.sms.date ?? ''}${b.sms.time ?? ''}`,
      );
      return byWhen !== 0 ? byWhen : a.row.receivedAt.getTime() - b.row.receivedAt.getTime();
    });

    const allSms = ordered.map((entry) => entry.sms);
    /*
     * Reversals first, exactly as the drain does.
     *
     * The drain only ever cancels within one batch, and a charge and its
     * reversal routinely arrive in SEPARATE batches — on the device a 9,000 ATM
     * debit and its reversal were drained 39 seconds apart, and both then sat
     * in Smart Detect for the user to log as a spend AND an income. This pass
     * sees the whole queue, so it is where such a pair finally meets.
     */
    const orderedSms = cancelReversals(allSms);
    const internalPairs = pairInternalTransfers(orderedSms, ownAccounts);
    const paired = new Set(internalPairs.flatMap((pair) => [pair.debit, pair.credit]));
    // A card bill paid twice over in the queue — the bank's transfer and the
    // card's own confirmation of it. See `cardPaymentTwins`.
    const twins = cardPaymentTwins(orderedSms);
    const survivors = new Set(orderedSms.filter((sms) => !paired.has(sms) && !twins.has(sms)));
    for (const entry of ordered) {
      if (!survivors.has(entry.sms)) doomed.add(entry.row.id);
    }
    // The halves met only now, in the queue: record the move they describe.
    const moveDestination = recordOwnAccountMoves(
      get,
      internalPairs,
      (sms) => ordered.find((entry) => entry.sms === sms)?.row.raw ?? sms.raw,
    );

    /*
     * Auto-mark before retiring, exactly as the drain does.
     *
     * This pass runs after the user edits an account number, so it is where a
     * transfer that was ALREADY queued — invisible to pairing because the
     * number was wrong at the time — finally gets recognised. Doing the
     * matching only on arrival would mean a correction never reached the
     * messages it was meant to fix.
     */
    const pendingAccounts = selectAccountTransfers(get()).map((view) => ({
      cardId: view.card.id,
      toTransferMinor: view.toTransferHomeMinor,
      last4: view.card.last4,
      foreignLast4: view.card.foreignLast4,
      accountNumber: view.card.accountNumber,
      foreignAccountNumber: view.card.foreignAccountNumber,
    }));

    // Cancelled as a reversal pair: money that never moved funds nothing.
    const reversed = new Set(allSms.filter((sms) => !orderedSms.includes(sms)));
    for (const entry of ordered) {
      if (survivors.has(entry.sms) || reversed.has(entry.sms)) continue;
      if (entry.sms.direction !== 'credit') continue;

      const destination = moveDestination.get(entry.sms);
      if (destination) {
        markFundedByMove(
          get,
          destination,
          entry.sms.amountMinor,
          entry.sms.date ? entry.sms.date.slice(0, 7) : get().period,
          pendingAccounts,
        );
        continue;
      }

      const match = matchTransferToAccount(
        {
          account: entry.sms.account,
          amountMinor: entry.sms.amountMinor,
          isCredit: true,
        },
        pendingAccounts,
      );
      if (match) get().markAccountTransferred(match.cardId, entry.sms.amountMinor);
    }

    /*
     * Messages about accounts the user does not hold — applied HERE too.
     *
     * The drain filters these on arrival, but a message already in the queue
     * was let through before the setting was turned on, or before the account
     * numbers that prove it foreign were entered. Re-checking here is what
     * makes turning the toggle on clear the backlog rather than only affecting
     * the future.
     */
    if (settingsRepo.get(SETTINGS_KEYS.hideForeignAccounts) === 'true') {
      const ownedAccounts = get().cards.map((card) => ({
        id: card.id,
        accountNumber: card.accountNumber,
        last4: card.last4,
        foreignAccountNumber: card.foreignAccountNumber,
        foreignLast4: card.foreignLast4,
      }));

      for (const entry of ordered) {
        if (doomed.has(entry.row.id)) continue;
        if (!isForeignAccountMessage({ accounts: ownedAccounts, fragment: entry.sms.account })) {
          continue;
        }

        doomed.add(entry.row.id);
        smsLogRepo.record({
          raw: entry.row.raw,
          fingerprint: fingerprintMessage(entry.row.raw),
          outcome: 'skipped',
          reason: FOREIGN_SKIP_REASON,
          amountMinor: entry.sms.amountMinor,
          merchant: entry.sms.merchant,
          kind: entry.sms.kind,
          occurredOn: entry.sms.date,
        });
      }
    }

    /*
     * Not money moving: a bill notice, or a biller's receipt the bank's own
     * debit already covers — see `notAMovementReason`. Every stored message
     * is compared, so a receipt arriving after its debit was confirmed still
     * finds it.
     */
    const everyMessage = smsInboxRepo
      .everyRawMessage()
      .map((raw) => parseSms(raw))
      .filter((sms): sms is ParsedSms => sms !== null);
    for (const entry of ordered) {
      if (doomed.has(entry.row.id)) continue;
      const reason = notAMovementReason(entry.sms, everyMessage);
      if (!reason) continue;
      doomed.add(entry.row.id);
      smsLogRepo.record({
        raw: entry.row.raw,
        fingerprint: fingerprintMessage(entry.row.raw),
        outcome: 'skipped',
        reason,
        amountMinor: entry.sms.amountMinor,
        merchant: entry.sms.merchant,
        kind: entry.sms.kind,
        occurredOn: entry.sms.date,
      });
    }

    for (const id of doomed) smsInboxRepo.resolve(id, 'dismissed');

    /*
     * Rows retired by the split are counted too, so the caller's number matches
     * what the user sees disappear. A split row is genuinely gone from the
     * queue even though its pieces took its place.
     */
    const retired = doomed.size + splitRows;

    if (retired > 0) get().loadSmsDrafts();
    return retired;
  },

  /**
   * Rebuild `smsDrafts` from the `sms_inbox` table.
   *
   * Matching runs here rather than at insert time because it depends on the
   * board — cards, bills, learned merchant rules — all of which change while a
   * message sits in the queue. Re-reconciling on load means a draft queued
   * yesterday is matched against the board as it is NOW, so a bill created in
   * between is picked up instead of the draft being stuck with a stale guess.
   */
  loadSmsDrafts() {
    const history = confirmedHistory(get().subcategories.map((sub) => sub.id));
    const recentParsed = smsInboxRepo
      .recentRawMessages(60)
      .map((raw) => parseSms(raw))
      .filter((sms): sms is ParsedSms => sms !== null);
    set({
      recentAccountFragments: recentParsed.map((sms) => accountFragmentOf(sms)),
      // The messages themselves, so an unknown account can show what named it.
      recentAccountMessages: recentParsed,
      ignoredAccountTails: readIgnoredTails(),
    });
    const { subcategories, categories, cards, merchantRules, currency, usdRate } = get();

    /*
     * RE-PARSE from `raw`, falling back to the stored columns.
     *
     * The stored fields are a snapshot taken by whichever parser was current
     * when the message was drained, and reading them back meant a parser fix
     * never reached a row already in the queue. Observed directly on the user's
     * device: rows sat there with `kind:'other'` and `merchant:'Bal:LKR
     * 395,732'` — the old extractor's output — while the fixed parser read the
     * same `raw` text correctly. They would have stayed wrong forever, because
     * nothing re-visits a pending row.
     *
     * This is what `raw` was kept for (see `smsInbox` in db/schema.ts: "for a
     * future parser to re-read"). The fallback matters for a row whose text the
     * CURRENT parser rejects outright — better to show the stale snapshot than
     * to blank the row — and `pruneQueue` below is what clears those out when
     * they are genuinely noise.
     */
    const loggedDebits = smsInboxRepo
      .confirmedDebits()
      .map((row) => ({ ...row, kind: 'charge', direction: 'debit' }));
    const drafts = smsInboxRepo.pending().map((row) => {
      const reparsed = parseSms(row.raw);

      const draft = reconcileSms(
        reparsed ?? {
          direction: (row.direction ?? 'debit') as ParsedSms['direction'],
          kind: (row.kind ?? 'other') as ParsedSms['kind'],
          amountMinor: row.amountMinor ?? 0,
          currency: row.currency,
          merchant: row.merchant ?? '',
          account: row.account ?? '',
          date: row.occurredOn,
          time: row.occurredAt,
          raw: row.raw,
        },
        { subcategories, categories, cards },
        // The ROW's id, so confirming a draft can resolve the row it came from.
        row.id,
        merchantRules,
        // A foreign-currency alert (an inward USD salary, say) is converted to
        // the user's currency before it is matched or logged — the board is
        // entirely in one currency, so an unconverted figure would match nothing
        // and record a salary as pocket change.
        { currency, usdRate },
        history,
      );

      /*
       * A reversal is offered as a refund only when its charge was LOGGED —
       * otherwise one tap would take money off a line that never had it. The
       * user still chooses; it just is not pre-filled.
       */
      if (
        draft.parsed.kind === 'reversal' &&
        draft.subcategoryId &&
        !reversalHasLoggedCharge(draft.parsed, loggedDebits)
      ) {
        return { ...draft, subcategoryId: '', hint: null, confidence: 'unknown' as const };
      }
      // A credit that is exactly a declared income (a USD salary by SWIFT).
      // `transfer` is only the default reading of a credit, so a declared income outranks it.
      if (
        !draft.subcategoryId &&
        (!draft.hint || draft.hint === 'transfer') &&
        declaredIncomeFor(draft.parsed, get().incomes, currency)
      ) {
        return { ...draft, hint: 'income' as const };
      }
      return draft;
    });

    /*
     * Already newest-transaction-first — see `smsInboxRepo.pending`.
     *
     * This used to `.reverse()`, because the query returned arrival order. It
     * now sorts by when the money moved, so reversing here would put the OLDEST
     * transaction on top.
     */
    /*
     * ...except a fee, which follows the transaction it was charged for.
     *
     * A fee split out of an ATM receipt carries its parent's date and time, so
     * the query's date/time keys tie and arrival order decides — putting the
     * LKR 30.00 charge above the LKR 85,000.00 withdrawal that caused it. The
     * user recognises the withdrawal; the fee only makes sense beneath it.
     */
    const next = orderDraftsWithFees(drafts);

    /*
     * Publish only when the QUEUE changed, not on every call.
     *
     * This runs on every foreground and after every drain tick, and each call
     * builds a fresh array — so an unconditional `set` hands every subscriber a
     * new reference and re-renders the board even when nothing moved. Comparing
     * the row ids is enough: they are the `sms_inbox` primary keys, so a
     * different set of pending rows always yields a different list.
     */
    const current = get().smsDrafts;
    const unchanged =
      current.length === next.length &&
      current.every((draft, i) => {
        const fresh = next[i];
        // Ids alone are not enough: a draft is re-matched against the board on
        // every load, so creating a bill changes what an UNCHANGED row resolves
        // to. Comparing the match as well means a new bill shows up on a
        // waiting draft immediately, rather than after the queue next changes.
        return (
          draft.id === fresh.id &&
          draft.subcategoryId === fresh.subcategoryId &&
          draft.confidence === fresh.confidence
        );
      });

    /*
     * Publishes `smsDrafts` ONLY.
     *
     * `smsInboxWaiting` counts what is still sitting in the FILE, which is the
     * drain's business, not this function's. Zeroing it here used to be
     * harmless because nothing called this after a drain had set it — now the
     * drain does, and clearing it would erase the "left for next time" count of
     * a capped import the instant it was recorded, so the user would be told
     * nothing is waiting while 30 messages still were.
     */
    if (unchanged) return;

    set({ smsDrafts: next });
  },

  smsInboxWaiting: 0,

  refreshInboxCount() {
    set({ smsInboxWaiting: countWaiting() });
  },

  /**
   * Drain the Shortcuts inbox file into the `sms_inbox` table.
   *
   * Rows are written BEFORE the file is cleared (see `drainInbox`), so an
   * interrupted import replays rather than losing messages — the unique
   * fingerprint index makes the replay a no-op.
   *
   * Each message goes through the same `ingestSmsText` a deep link uses, so a
   * file-imported transaction is indistinguishable from a tapped one — same
   * parser, same detection, same duplicate guard.
   */
  drainSmsInbox() {
    let queued = 0;
    let duplicates = 0;
    let ignored = 0;
    /** Halves of own-account transfers dropped as not-income-and-not-spend. */
    let internalTransfers = 0;
    /** Bank fees logged straight to the charges line without review. */
    let autoFiled = 0;

    /*
     * Re-entrancy guard.
     *
     * The drain writes to the very folder the watcher is watching (it clears the
     * file, then recreates it), so every drain schedules another watcher event.
     * Without this the second drain finds an empty file and stops, but it still
     * costs a wasted read and a redundant re-render on every single import.
     */
    if (draining) return { ...EMPTY_SUMMARY };
    draining = true;

    try {
      const drained = drainInbox((messages) => {
        /*
         * Cancel reversal pairs across the WHOLE batch before anything is
         * stored.
         *
         * Pairing has to happen here rather than inside `ingestSmsText`, which
         * only ever sees one message: a reversal and the charge it undoes are
         * two separate SMS, and recognising the pair needs both in hand. Doing
         * it before the insert also means neither row is ever written, so the
         * user never sees a spend and a refund flicker into the queue and then
         * have to be tidied away.
         */
        const parsed = messages.map((raw) => ({ raw, sms: parseSms(raw) }));
        const movements = parsed.filter(
          (entry): entry is { raw: string; sms: ParsedSms } => entry.sms !== null,
        );

        /*
         * Every alert that reports the account's balance anchors it — whatever
         * happens to the message next. A reversal pair, an own-account
         * transfer, an auto-filed fee: all are dropped from review, and all
         * still state what the account holds.
         */
        if (recordBalanceCheckpoints(get, movements)) get().refreshBoard();

        /*
         * Messages the parser did not understand are counted here, since they
         * never reach `ingestSmsText` below.
         *
         * Each one is also LOGGED. This path used to be completely silent: a
         * message the parser rejected was counted, the file was cleared, and the
         * text was gone with no record of it anywhere — which is precisely the
         * "the file emptied but nothing showed up" report, and it was impossible
         * to diagnose because the evidence destroyed itself. The deep-link path
         * has always logged this; the file path never did.
         */
        /*
         * Split the rejects into NOISE and genuinely-unreadable text.
         *
         * Both fail to parse, but they must be treated oppositely. Noise (an
         * OTP, a promo blast, a message with no money wording at all) is
         * recognised and thrown away — retaining it is what let the user's
         * handoff file silently fill with marketing SMS quoting LKR amounts.
         * Text the parser simply does not understand is kept in the file, so a
         * parser gap stays visible and is fixed retroactively rather than
         * destroying a real transaction. See `isRejectedAsNoise`.
         */
        const rejected = parsed.filter((entry) => entry.sms === null).map((entry) => entry.raw);
        const noise = rejected.filter((raw) => isRejectedAsNoise(raw));
        const unreadable = rejected.filter((raw) => !isRejectedAsNoise(raw));

        /*
         * Log each unreadable message ONCE, not on every tick.
         *
         * These now stay in the file (see the return below), and the watcher
         * re-drains every couple of seconds — so an unlogged guard here would
         * refill the ten-entry diagnostics panel with the same message and push
         * out the very history the user needs to debug it.
         */
        for (const raw of unreadable) {
          const key = fingerprintMessage(raw);
          // Persisted every time (the repo upserts by fingerprint); the
          // in-memory panel is the thing that must not be spammed.
          /*
           * A message cut short is reported as SUCH, not as unreadable.
           *
           * The two need opposite responses from the user: a truncated message
           * means the Shortcut is missing its URL Encode action (a setup fix),
           * while an unreadable one is a parser gap they can do nothing about.
           * Collapsing them sent people looking in the wrong place.
           */
          const truncated = looksTruncated(raw);

          smsLogRepo.record({
            raw,
            fingerprint: key,
            outcome: truncated ? 'truncated' : 'unreadable',
            reason: truncated
              ? 'Arrived cut short — add a URL Encode step to your Shortcut'
              : 'Looks like a transaction, but could not be read',
          });

          if (loggedUnreadable.has(key)) continue;
          loggedUnreadable.add(key);
          logSmsIntake('parser-rejected', raw);
        }

        /*
         * Noise is logged too, but it is consumed rather than retained.
         *
         * Recorded so "why did my promo SMS vanish" has an answer in the
         * diagnostics panel, and so a message wrongly classified as noise —
         * the one dangerous failure mode of the self-cleaning rule — leaves a
         * trace instead of disappearing without evidence.
         */
        for (const raw of noise) {
          const key = fingerprintMessage(raw);
          smsLogRepo.record({
            raw,
            fingerprint: key,
            outcome: 'ignored',
            reason: 'Not a transaction — OTP, promo, or no money movement',
          });

          if (loggedUnreadable.has(key)) continue;
          loggedUnreadable.add(key);
          logSmsIntake('noise-discarded', raw);
        }

        ignored += rejected.length;

        /*
         * Cancel reversal pairs, then own-account transfer pairs.
         *
         * Order matters only in that both run over the whole batch before
         * anything is stored, so neither a refunded charge nor an internal
         * transfer ever flickers into the queue for the user to tidy away.
         *
         * The transfer pass needs to know which accounts are the USER'S — that
         * is the entire safety mechanism (see `cancelInternalTransfers`). A
         * batch containing a genuine 10,000 payment to a third party and an
         * internal 10,000 top-up is separable only by whether a matching credit
         * landed on another account of theirs.
         */
        /*
         * Own accounts, learned from this batch as well as from the cards —
         * see `inferOwnAccounts`. Without the inference this list is empty on
         * a normal setup and no transfer is ever cancelled.
         */
        const ownAccounts = inferOwnAccounts(
          movements.map((entry) => entry.sms.account),
          /*
             BOTH legs of every card, not just the primary number.

             A bank that issues a separate number per currency puts the USD
             side on a tail no card's `last4` carries, so the conversion's two
             halves never paired and both surfaced as spending. Feeding the
             foreign tail in as well is what lets that pair form.
           */
          /*
             Every fragment that could identify one of the user's accounts:
             both stored tails AND both full numbers.

             The tails alone were not enough. A card saved before `last4` was
             derived from the visible field carries a stale tail — a real NDB
             account numbered ...6796 still held "3824" — so its messages
             matched nothing and a DFCC-to-NDB transfer of LKR 282,534 surfaced
             as two separate spends instead of one internal move.

             `inferOwnAccounts` compares fragments in both directions, so
             handing it the full number lets a masked "...6796" match it.
           */
          get().cards.flatMap((card) => [
            card.last4 ?? '',
            card.foreignLast4 ?? '',
            card.accountNumber ?? '',
            card.foreignAccountNumber ?? '',
          ]),
        );

        const afterReversals = cancelReversals(movements.map((entry) => entry.sms));
        const internalPairs = pairInternalTransfers(afterReversals, ownAccounts);
        const pairedHalves = new Set(internalPairs.flatMap((pair) => [pair.debit, pair.credit]));
        const twins = cardPaymentTwins(afterReversals);
        const surviving = afterReversals.filter((sms) => !pairedHalves.has(sms) && !twins.has(sms));
        const keep = new Set(surviving);

        /*
         * Record each own-account move: money left one account and arrived in
         * another. Both halves are dropped from review (it is not spending),
         * but the balances still have to move — without this, a 120,000 move
         * to the household account changed neither account in the app.
         */
        const moveDestination = recordOwnAccountMoves(
          get,
          internalPairs,
          (sms) => movements.find((entry) => entry.sms === sms)?.raw ?? sms.raw,
        );

        // Both halves of an internal transfer are dropped silently — no row, no
        // draft. They are not income and not spend, so there is nothing for the
        // user to decide, and surfacing them would re-create the noise the
        // feature exists to remove.
        internalTransfers += afterReversals.length - surviving.length;

        /*
         * An internal transfer that matches what an account was WAITING for is
         * the funding move itself — so mark it moved.
         *
         * This is the step that closes the loop. The dashboard asks for a
         * figure, the user transfers it, the bank confirms it, and the row
         * ticks itself. Only the CREDIT half is considered: the debit leaves an
         * account and would otherwise match the account it left.
         *
         * `matchTransferToAccount` requires the destination account AND the
         * exact outstanding amount to agree, and refuses to choose when two
         * accounts match equally — this writes board state nobody confirmed, so
         * every uncertain case must resolve to doing nothing.
         */
        const pendingAccounts = selectAccountTransfers(get()).map((view) => ({
          cardId: view.card.id,
          toTransferMinor: view.toTransferHomeMinor,
          last4: view.card.last4,
          foreignLast4: view.card.foreignLast4,
          // The full numbers too: a card saved before `last4` was derived from
          // the visible field carries a stale tail, and the number is then the
          // only thing that still matches its own messages.
          accountNumber: view.card.accountNumber,
          foreignAccountNumber: view.card.foreignAccountNumber,
        }));

        const autoMarked = new Map<ParsedSms, string>();
        for (const entry of movements) {
          if (keep.has(entry.sms)) continue;
          if (entry.sms.direction !== 'credit') continue;

          /*
           * A confirmed move into an account still waiting for its funding
           * ticks that account — when it covers what was asked. Moving MORE
           * than the plan (120,000 against 115,000) is the funding done; a
           * small top-up is not, and leaves the row pending. The destination
           * is known from the account digits, so there is no guessing here.
           */
          const destination = moveDestination.get(entry.sms);
          if (destination) {
            if (
              markFundedByMove(
                get,
                destination,
                entry.sms.amountMinor,
                entry.sms.date ? entry.sms.date.slice(0, 7) : get().period,
                pendingAccounts,
              )
            ) {
              autoMarked.set(entry.sms, destination);
            }
            continue;
          }

          const match = matchTransferToAccount(
            {
              account: entry.sms.account,
              amountMinor: entry.sms.amountMinor,
              isCredit: true,
            },
            pendingAccounts,
          );
          if (match && get().markAccountTransferred(match.cardId, entry.sms.amountMinor)) {
            autoMarked.set(entry.sms, match.cardId);
          }
        }

        // Both halves of a cancelled pair are logged, so "where did my transfer
        // go?" has an answer. They are dropped deliberately, not lost.
        for (const entry of movements) {
          if (keep.has(entry.sms)) continue;
          const marked = autoMarked.get(entry.sms);
          smsLogRepo.record({
            raw: entry.raw,
            fingerprint: fingerprintMessage(entry.raw),
            outcome: 'skipped',
            /*
              An auto-marked transfer says so, because it is the one skip that
              CHANGED the board. "Own-account transfer" alone would leave the
              user unable to explain why a row ticked itself.
            */
            reason: twins.has(entry.sms)
              ? "Card payment — kept the card's own message for it"
              : marked
                ? 'Own-account transfer — matched money to move, marked as moved'
                : 'Own-account transfer — not income or spend',
            amountMinor: entry.sms.amountMinor,
            merchant: entry.sms.merchant,
            kind: entry.sms.kind,
            occurredOn: entry.sms.date,
          });
        }

        /*
         * Messages about accounts the user does not hold.
         *
         * A phone number the carrier reassigned leaves the new owner on some
         * bank's alert list, so a stranger's credits arrive forever. Opt-in
         * (see `hideForeignAccounts`) because this DISCARDS messages, and
         * defaulting to discard would hide a real transaction from anyone whose
         * accounts are not all entered yet.
         */
        const hideForeign = settingsRepo.get(SETTINGS_KEYS.hideForeignAccounts) === 'true';
        const ownedAccounts = get().cards.map((card) => ({
          id: card.id,
          accountNumber: card.accountNumber,
          last4: card.last4,
          foreignAccountNumber: card.foreignAccountNumber,
          foreignLast4: card.foreignLast4,
        }));

        for (const entry of movements) {
          // A charge cancelled by its reversal — and the reversal itself — are
          // both dropped: no row, no draft, nothing for the user to dismiss.
          if (!keep.has(entry.sms)) continue;

          if (
            hideForeign &&
            isForeignAccountMessage({ accounts: ownedAccounts, fragment: entry.sms.account })
          ) {
            // Logged, never silently vanished: "why did this not appear?" has
            // an answer, and the log is where a wrong call gets noticed.
            smsLogRepo.record({
              raw: entry.raw,
              fingerprint: fingerprintMessage(entry.raw),
              outcome: 'skipped',
              reason: FOREIGN_SKIP_REASON,
              amountMinor: entry.sms.amountMinor,
              merchant: entry.sms.merchant,
              kind: entry.sms.kind,
              occurredOn: entry.sms.date,
            });
            continue;
          }

          const result = get().ingestSmsText(entry.raw);

          smsLogRepo.record({
            raw: entry.raw,
            fingerprint: fingerprintMessage(entry.raw),
            outcome: result === 'duplicate' ? 'duplicate' : result === null ? 'ignored' : 'queued',
            reason:
              result === 'duplicate'
                ? 'Already imported earlier'
                : result === null
                  ? 'Not recognised as a transaction'
                  : null,
            amountMinor: entry.sms.amountMinor,
            merchant: entry.sms.merchant,
            kind: entry.sms.kind,
            occurredOn: entry.sms.date,
          });

          if (result === 'duplicate') duplicates++;
          else if (result === null) ignored++;
          else {
            /*
             * Bank fees queue like everything else. NOTHING is created here.
             *
             * Two earlier versions both wrote to the board before the user had
             * agreed to anything: the first confirmed the fee outright (so it
             * vanished from Smart Detect and the user went hunting for a
             * transaction the app had decided not to mention), the second still
             * created the "Bank & fees" category and its line during the drain.
             * Both meant an incoming SMS could add a category to someone's
             * board unprompted.
             *
             * The draft is simply queued. `reconcileSms` proposes the charges
             * line when one already exists, and `confirmDraft` creates it on
             * demand if it does not — so the category appears at the moment the
             * user confirms, and never before.
             */
            queued++;
          }
        }

        /*
         * Hand back only what could not be UNDERSTOOD, so the file keeps it.
         *
         * Everything else is genuinely consumed: a duplicate is already in the
         * table, a cancelled pair was dropped deliberately, and recognised noise
         * is meant to disappear. Returning any of those would make the file
         * never empty — which is both alarming to a user browsing Files and the
         * reason the inbox previously accumulated junk indefinitely.
         */
        return unreadable;
      });

      if (!drained.ok || drained.messages.length === 0) {
        /*
         * Write only on a real change.
         *
         * This path runs on every poll tick (see `watchInbox`), and the file is
         * empty almost every time. An unconditional `set` would publish a new
         * state object every couple of seconds forever, waking every subscriber
         * to re-render an unchanged board.
         */
        if (get().smsInboxWaiting !== 0) set({ smsInboxWaiting: 0 });
        return { ...EMPTY_SUMMARY, deferred: drained.deferred };
      }

      /*
       * Put the empty file back.
       *
       * `drainInbox` deletes it when it takes everything, and Shortcuts' "Append
       * to File" needs an existing target — without this, a working setup would
       * break silently after its very first import, with the automation
       * reporting success and nothing ever arriving.
       *
       * Only when the user has actually set this up, so a device that has never
       * enabled it does not grow a stray file in its Documents folder.
       */
      if (settingsRepo.get(SETTINGS_KEYS.smsInboxEnabled) === 'true') {
        ensureInboxExists();
      }

      set({ smsInboxWaiting: drained.deferred });

      // Recorded BEFORE the reload below, then updated after, so the two views
      // of the queue can be compared — see `lastDrainReport`.
      lastDrainReport = {
        at: Date.now(),
        messages: drained.messages.length,
        queued,
        duplicates,
        ignored,
        pendingRows: smsInboxRepo.pendingCount(),
        draftsInStore: 0,
      };

      /*
       * Republish the queue from the table before returning.
       *
       * `ingestSmsText` calls `loadSmsDrafts` per message, so the common path is
       * already on screen — but only when something was INSERTED. A batch that
       * is entirely duplicates, or whose messages all cancelled as reversal
       * pairs, inserts nothing and would leave the dashboard showing a stale
       * list while the file it came from has just been cleared. Loading here
       * makes "the file emptied" and "the UI updated" the same event on every
       * path, which is the guarantee this feature actually needs.
       *
       * Cheap to repeat: `loadSmsDrafts` publishes only when the queue really
       * changed, so the usual case is a no-op comparison.
       */
      get().loadSmsDrafts();

      // How many drafts the UI actually ended up with. A non-zero `queued` with
      // zero here is the publish bug; matching numbers point at the renderer.
      if (lastDrainReport) lastDrainReport.draftsInStore = get().smsDrafts.length;

      /*
       * Announce the import.
       *
       * Un-awaited: the drafts are already stored and on screen, and a
       * notification must never delay that or fail the import if permission was
       * declined. Only fires when rows were genuinely queued — see
       * `notifyDraftsImported`.
       */
      void notifyDraftsImported(queued);

      /*
       * Let AI teach Smart Detect from what this batch could not handle — an
       * unreadable format, a shop nothing recognised. Un-awaited and
       * self-limiting (switch, AI readiness, at most once a minute); the
       * drafts above are already final without it.
       */
      if (queued > 0 || ignored > 0) void teachSmartDetect(() => get());

      return {
        queued,
        duplicates,
        ignored,
        deferred: drained.deferred,
        internalTransfers,
        autoFiled,
      };
    } finally {
      draining = false;
    }
  },

  /**
   * Start reacting to messages that arrive while the app is open.
   *
   * Complements, and cannot replace, the launch/foreground drains: iOS suspends
   * the app in the background, so a message appended while it is closed fires no
   * event and is picked up on the next foreground instead.
   *
   * Returns an unsubscribe function.
   */
  watchSmsInbox() {
    const stopWatching = watchInbox(() => {
      // The guard inside `drainSmsInbox` absorbs the events caused by the
      // drain's own writes to this folder.
      const summary = get().drainSmsInbox();
      if (summary.queued > 0) {
        get().refreshBoard();
        get().refreshMerchantRules();
      }
    });

    /*
     * Drain on every return to the foreground.
     *
     * This is the path that actually matters, and it is separate from the
     * watcher on purpose. Messages arrive while the app is suspended — no timer
     * runs, no filesystem event is delivered — so foregrounding is the first
     * instant anything can see them. Without this, a message that landed while
     * the app sat in the switcher would wait for a full relaunch.
     *
     * `loadSmsDrafts` runs even when the drain imports nothing, so rows left
     * pending from an earlier session are on screen rather than waiting for the
     * queue to change.
     */
    const stopForeground = onForeground(() => get().syncSmsNow());

    return () => {
      stopWatching();
      stopForeground();
    };
  },

  /**
   * One full detection cycle: import, re-pair, re-render.
   *
   * The ordering is the point, and it is why this is one action rather than
   * three calls at each site. `pruneSmsQueue` has to see the whole queue, not
   * just this batch — the two halves of a transfer routinely arrive from the
   * sending and receiving banks in separate imports — and `loadSmsDrafts` runs
   * unconditionally so rows left pending from an earlier session appear even
   * when this drain imported nothing.
   */
  syncSmsNow() {
    const summary = get().drainSmsInbox();
    get().pruneSmsQueue();
    get().loadSmsDrafts();
    // Only a real import changes the board's figures; the queue itself is
    // already re-rendered by `loadSmsDrafts` above.
    if (summary.queued > 0) {
      get().refreshBoard();
      get().refreshMerchantRules();
    }
  },

  confirmDraft(draftId, overrides) {
    const { smsDrafts, period } = get();
    const draft = smsDrafts.find((d) => d.id === draftId);
    if (!draft) return;

    // Narrowed here rather than via a boolean, so every use below is typed.
    const splits =
      overrides?.splits && overrides.splits.length > 0 ? overrides.splits : null;

    /*
     * A SPLIT carries its own destinations, so the single line is not required.
     *
     * This guard used to demand `subcategoryId` unconditionally and return
     * silently when it was missing. The review screen already knew better —
     * `canLog` stops requiring a line once a split is open, because the parts
     * ARE the destination — so the two disagreed, and the disagreement was
     * invisible: the button enabled, `logIt` ran, the sheet closed, and this
     * returned without writing anything. The draft then reappeared in Smart
     * detect, which is precisely what the user saw.
     *
     * It only bit a merchant with no learned rule (so no suggested line), which
     * is why splitting a recognised shop looked fine.
     */
    let subcategoryId = overrides?.subcategoryId ?? draft.subcategoryId ?? '';
    if (!subcategoryId && splits) {
      // The parent transaction is filed against the first part; see below.
      subcategoryId = splits[0].subcategoryId;
    }

    // Without a target bill and without parts there is nothing to mark paid.
    if (!subcategoryId) return;

    const amountMinor = overrides?.amountMinor ?? draft.amountMinor;

    /*
     * The date the user confirmed, falling back to the message's own.
     *
     * The confirm screen now shows this in a picker (see `draftDate`), so an
     * override is the user having looked at it. Both the transaction's date
     * and the PERIOD it counts toward are derived from the one value — they
     * disagreed before only because each branch re-derived them separately.
     */
    /*
     * The message's own moment — its date AND time, local. `new Date(date)`
     * read a bare ISO date as UTC midnight, which loses the time (so a payment
     * could not be placed before or after the balance its own alert reports)
     * and lands on the previous day anywhere west of Greenwich. A date the user
     * picked keeps the message's time when it is the same day.
     */
    /*
     * A card issuer's receipt is booked when, and from where, the BANK moved
     * the money — its twin debit. See `bankTwinOfCardPayment`.
     */
    const bankTwin =
      draft.parsed.payeeAccount && !draft.parsed.time
        ? bankTwinOfCardPayment(
            draft.parsed,
            smsInboxRepo
              .everyRawMessage()
              .map((raw) => parseSms(raw))
              .filter((sms): sms is ParsedSms => sms !== null),
          )
        : null;
    const messageMoment = bankTwin
      ? alertMoment(bankTwin.date, bankTwin.time)
      : alertMoment(draft.parsed.date, draft.parsed.time);
    const occurredAt =
      overrides?.date && !(messageMoment && periodDay(overrides.date) === periodDay(messageMoment))
        ? overrides.date
        : (messageMoment ?? overrides?.date ?? new Date());
    const occurredPeriod = periodKey(occurredAt);

    /*
     * Naming another household's house FILES the payment under that house.
     *
     * A bill paid for a parents' house is not this household's electricity —
     * it is support sent to that property. Leaving it on the Electricity line
     * charged the user's own budget for money that was never theirs: 9,100 of
     * own usage against an 8,000 budget read as "11,900, 3,900 over" once a
     * 2,800 Weligama bill joined it.
     *
     * Only a non-primary house redirects; the user's own home stays on the bill
     * line, which is exactly what that line is for. See `fileUnderHouseLine`.
     */
    const houseLines = get()
      .subcategories.map((line) => ({
        subcategoryId: line.id,
        houseId: houseForLine(line.name, get().houses),
      }))
      .filter((entry): entry is { subcategoryId: string; houseId: string } =>
        entry.houseId !== null,
      );
    const filedUnder = fileUnderHouseLine(
      overrides?.houseId ?? null,
      get().houses,
      houseLines,
    );
    if (filedUnder) subcategoryId = filedUnder;

    const target = get().subcategories.find((s) => s.id === subcategoryId);

    /*
     * "Thank you for your payment … made to Card # …3055" filed on a line
     * teaches that line which credit card it pays: from now on every payment
     * on it also lands on the card, so the card's owed balance drops by it.
     */
    const paidCard = draft.parsed.payeeAccount
      ? matchAccountLeg(
          get().cards.filter((c) => c.isCard),
          draft.parsed.payeeAccount,
        )?.account
      : undefined;
    if (target && paidCard && target.type === 'expense' && !target.paysCardId) {
      subcategoryRepo.update(target.id, { paysCardId: paidCard.id });
    }

    /*
     * Which way the money went, as the LINE sees it.
     *
     * A credit confirmed against a spending line is a REFUND: it comes off the
     * line's total and goes back into the account. Stored as it arrived — a
     * positive figure — it was counted as more spending, so a 2,000 Keells
     * refund read as 2,000 more groceries. Likewise a debit on an income line
     * is that income reversing. Either way the amount is stored negative.
     */
    const lineIsIncome = target?.type === 'income';
    const reversed = lineIsIncome
      ? draft.parsed.direction === 'debit'
      : draft.parsed.direction === 'credit';
    const signedAmount = reversed ? -amountMinor : amountMinor;

    /*
     * The account the bank says the money moved through, recorded on the
     * payment when it is not the line's own — so the right balance moves.
     * Null (the line's account) when the message names no account we know.
     */
    const category = target && get().categories.find((c) => c.id === target.categoryId);
    const lineCardId = target?.cardId ?? category?.cardId ?? null;
    // Matched on full numbers (and masks), not the stored tail — a stale tail
    // sent the user's Salary (…5584) and Online (…6796) messages nowhere.
    const messageLeg = matchAccountLeg(get().cards, accountFragmentOf(bankTwin ?? draft.parsed));
    const messageCardId = messageLeg?.account.id ?? null;
    const paymentCardId = messageCardId && messageCardId !== lineCardId ? messageCardId : null;
    /*
     * The card's OTHER-currency leg (DFCC USD ...7427 behind rupee ...5584).
     * Recorded so the ledger leaves the rupee balance alone — see `cardLeg` in
     * schema.ts — and always as an entry, since only an entry can carry it.
     */
    const cardLeg =
      messageLeg &&
      legOf(messageLeg.account, messageLeg.leg, draft.parsed.currency, get().currency) === 'foreign'
        ? ('foreign' as const)
        : null;
    /*
     * What the bank moved, in the currency it said: "USD5.51" stays 5.51 USD
     * on the account it landed in, so that balance matches the bank exactly.
     * `amountMinor` is the home-currency figure the board sums. Dropped when
     * the user typed a different amount — the message's figure no longer
     * describes the entry.
     */
    const statedCurrency = draft.parsed.currency?.toUpperCase() ?? null;
    const keepsForeign =
      statedCurrency !== null &&
      statedCurrency !== (get().currency || 'LKR').toUpperCase() &&
      (overrides?.amountMinor == null || overrides.amountMinor === draft.amountMinor);
    const foreignAmountMinor = keepsForeign ? draft.parsed.amountMinor : null;
    const foreignCurrency = keepsForeign ? statedCurrency : null;

    /*
     * A SPLIT is always recorded as a transaction, whatever its lines are.
     *
     * The other branch below writes a month-level "actual" onto a dated bill,
     * and that shape simply cannot carry an allocation: there is one status row
     * per line per month, so a payment divided across three lines would have to
     * be written as three unrelated actuals and the single real payment would
     * no longer exist anywhere. One transaction plus its parts keeps the app
     * agreeing with the bank statement, which is the whole point of the split
     * table.
     *
     * The parent transaction is filed against the FIRST part's line so it has a
     * home in the ordinary queries; the parts are what the totals actually read
     * (see `transactionRepo.totalsByPeriod`), so its own line is not
     * double-counted.
     */
    /*
     * A SECOND payment on a dated bill whose month already holds one figure.
     *
     * The first SMS payment on a monthly bill is stored as the month's single
     * `actual`, and the branch below used to write the next one over it — two
     * Dialog reloads on "Mobile / phone bill" left only the second on the
     * board and in the balance. The month's figure becomes an entry first, so
     * the new payment is added beside it rather than replacing it.
     */
    if (target && !splits) {
      const monthState = get().history.states.find(
        (state) => state.subcategoryId === target.id && state.period === occurredPeriod,
      );
      const heldFigure = monthState?.status === 'paid' ? (monthState.actualMinor ?? 0) : 0;
      if (
        monthState &&
        heldFigure > 0 &&
        transactionRepo.bySubcategoryPeriod(target.id, occurredPeriod).length === 0
      ) {
        const earlierRaw = monthState.note?.startsWith('From SMS: ')
          ? monthState.note.slice('From SMS: '.length)
          : null;
        const earlier = earlierRaw ? parseSms(earlierRaw) : null;
        transactionRepo.create({
          subcategoryId: target.id,
          period: occurredPeriod,
          name: earlier?.merchant || target.name,
          amountMinor: heldFigure,
          date:
            (earlier && alertMoment(earlier.date, earlier.time)) ??
            monthState.completedAt ??
            monthState.updatedAt ??
            occurredAt,
          note: earlierRaw ?? monthState.note ?? null,
          houseId: monthState.houseId ?? null,
          cardId: null,
        });
      }
    }

    /*
     * A fuel payment is an entry while Fuel & vehicles is on: the month's
     * single figure has no row a vehicle or a fill-up could point at.
     */
    const fuelOn = !reversed && parseEnabled(get().miniApps).has('fuel');
    const fuel = fuelOn ? overrides?.fuel : undefined;
    let entryId: string | null = null;

    if (splits) {
      const created = transactionRepo.create({
        subcategoryId: splits[0].subcategoryId,
        period: occurredPeriod,
        // The user's own words win over the bank's merchant string, which is
        // often absent — an unnamed debit otherwise reads back as the useless
        // "SMS transaction".
        name: overrides?.name?.trim() || draft.parsed.merchant || 'SMS transaction',
        amountMinor: signedAmount,
        date: occurredAt,
        note: overrides?.note ?? draft.parsed.raw,
        houseId: overrides?.houseId ?? null,
        cardId: paymentCardId,
        cardLeg,
        foreignAmountMinor,
        foreignCurrency,
      });

      entryId = created.id;
      transactionSplitRepo.replace(
        created.id,
        splits.map((part) => ({
          subcategoryId: part.subcategoryId,
          // A refunded split comes off every line it was charged to.
          amountMinor: reversed ? -part.amountMinor : part.amountMinor,
          note: part.note ?? null,
        })),
      );
    } else if (
      target &&
      // A refund, or a payment from an account other than the line's, needs an
      // entry: the month's single status row can hold neither a sign nor an
      // account.
      (reversed ||
        paymentCardId !== null ||
        cardLeg !== null ||
        foreignAmountMinor !== null ||
        // Only an entry carries the twin's moment; a month's figure cannot.
        bankTwin !== null ||
        /*
         * A dated bill that already holds ENTRIES this month: its total is the
         * sum of those entries (see `billActual`), so writing this payment as
         * the month's typed actual left it out of the board entirely — a
         * Groceries bill with a 2,000 entry ignored a 1,200 card payment.
         */
        transactionRepo.bySubcategoryPeriod(target.id, occurredPeriod).length > 0 ||
        target.frequency === 'ongoing' ||
        fuel !== undefined ||
        (fuelOn && isFuelLine(target)) ||
        /*
         * A house-scoped bill on a multi-house board accumulates too.
         *
         * Its single monthly `actual` holds one amount and one house, so a
         * second payment for a DIFFERENT property overwrote the first and took
         * its house with it — the user's 9,100 own-home electricity vanished
         * when the 2,800 parents'-house bill was confirmed. One row per payment
         * is the only shape that can hold both. See `billAccumulatesPerHouse`.
         */
        billAccumulatesPerHouse(get().houses, target.houseScoped))
    ) {
      // An accumulating line records individual entries, so a confirmed SMS
      // becomes one transaction rather than the month's single "actual".
      entryId = transactionRepo.create({
        subcategoryId,
        period: occurredPeriod,
        // The user's own words win over the bank's merchant string, which is
        // often absent — an unnamed debit otherwise reads back as the useless
        // "SMS transaction".
        name: overrides?.name?.trim() || draft.parsed.merchant || 'SMS transaction',
        amountMinor: signedAmount,
        date: occurredAt,
        note: overrides?.note ?? draft.parsed.raw,
        houseId: overrides?.houseId ?? null,
        cardId: paymentCardId,
        cardLeg,
        foreignAmountMinor,
        foreignCurrency,
      }).id;
    } else {
      /*
       * `occurredPeriod`, not the browsed `period`.
       *
       * This branch marks a dated bill paid for a month, and it used the month
       * the user happened to be LOOKING at. Confirming a payment from the 28th
       * while browsing next month therefore settled the wrong month's bill —
       * and now that the date is editable, correcting it would have had no
       * effect here at all. The other two branches already derive their month
       * from the payment; this one now agrees with them.
       */
      stateRepo.logTransaction(subcategoryId, occurredPeriod, {
        status: 'paid',
        actualMinor: amountMinor,
        note: overrides?.note ?? `From SMS: ${draft.parsed.raw}`,
        houseId: overrides?.houseId ?? null,
      });
    }

    if (fuel && entryId) {
      applyFuelChoice(entryId, fuel);
      get().refreshMiniAppData();
    }

    // Learn from the resolution. Whether the user accepted our guess or picked
    // a different line, the merchant now has a confirmed mapping — so the next
    // message from the same shop is recognised outright. Correcting a wrong
    // guess re-points the existing rule, which is how accuracy improves.
    /*
     * Never learn a merchant from a FEE row.
     *
     * A split fee is named after its parent — "HNB ATM Withdrawal" and
     * "HNB ATM Withdrawal — fee" (see `feeMerchant`) — so confirming the 30.00
     * charge taught the rule "hnb atm withdrawal -> Bank charges", and every
     * WITHDRAWAL from that merchant then inherited it. That is exactly how
     * 10,000 / 9,000 / 4,000 came to sit on the Bank charges line on the
     * device: not a parse error, a poisoned rule, which no amount of parser
     * work could undo because the learned rule outranks every other tier.
     *
     * The fee needs no rule of its own: `reconcileSms` routes bank_charge by
     * kind, so it finds the charges line without one.
     */
    const isFeeRow = draft.parsed.kind === 'bank_charge' && draft.parsed.detail === 'fee';

    /*
     * Never learn a merchant from a payment FILED UNDER A HOUSE.
     *
     * The line it landed on is a property accumulator, chosen because of the
     * house the user picked THIS time — not because the merchant belongs there.
     * Learning it taught "ceylon electricity board -> Weligama home", so the
     * next CEB bill was suggested that line outright, the house picker never
     * appeared (a property line is not house-scoped), and the user's own
     * electricity went to their parents' house with no way to see why.
     *
     * Exactly the poisoned-rule shape as the fee row above, and just as
     * unrecoverable: a learned rule outranks every other tier, so the mistake
     * compounds with each confirmation.
     *
     * Nothing is lost by not learning: the merchant's own bill line keeps its
     * existing rule, and the house is chosen per payment anyway.
     */
    // The AI hint behind this draft, if any — read before the rule is rewritten.
    const aiRule = aiRuleBehind(draft.parsed, get().merchantRules);

    const upsert =
      isFeeRow || filedUnder
        ? null
        : planRuleUpsert(draft.parsed.merchant, subcategoryId, draft.hint, get().merchantRules);
    if (upsert) merchantRuleRepo.apply(upsert);

    /*
     * Score what AI taught against what the user did: an AI hint the chosen
     * line contradicts is dropped (never uploaded as a vote), and a learned
     * template is trusted — or, if the amount had to be fixed, blamed.
     */
    if (aiRule && subcategoryId && !filedUnder) {
      const line = get().subcategories.find((s) => s.id === subcategoryId);
      const group = get().categories.find((c) => c.id === line?.categoryId);
      if (line) aiHintFeedback(aiRule, draft.parsed.merchant, `${line.name} ${group?.name ?? ''}`);
    }
    templateFeedback(
      draft.parsed.raw,
      overrides?.amountMinor !== undefined && overrides.amountMinor !== draft.amountMinor ? 'corrected' : 'confirmed',
    );

    /*
     * Learn the PAYEE ACCOUNT too, when the message named no merchant.
     *
     * This is the half that makes the payee tier fill: without it the rule is
     * only ever read, never written, and an unnamed transfer stays uncategorised
     * forever no matter how many times the user files it by hand.
     *
     * Only when the merchant is empty. A message that named a merchant is
     * already learned above on the better key — the merchant says WHAT was
     * bought, while an account only says who was paid, and the same account can
     * receive a rent payment one month and a loan repayment the next.
     */
    /*
     * A payee-less transfer is learned by its amount from its account instead —
     * see `transferAmountKey`. Not for a fee row, a split, or a house filing,
     * for the same reasons as the merchant rule above.
     */
    if (
      !isFeeRow &&
      !filedUnder &&
      !splits &&
      (draft.parsed.kind === 'transfer_out' || draft.parsed.kind === 'transfer_in') &&
      isGenericTypeLabel(draft.parsed.merchant)
    ) {
      const key = transferAmountKey(draft.parsed.account, draft.parsed.amountMinor);
      const amountUpsert = key
        ? planRuleUpsert(key, subcategoryId, null, get().merchantRules, true)
        : null;
      if (amountUpsert) merchantRuleRepo.apply(amountUpsert);
    }

    /*
     * A payee's receipt ("payment made to Card # …3055") is learned by the
     * account even though it carries a merchant: "Card Payment" is the same
     * words for every card, the account is what tells two cards apart.
     */
    const payeeAccount = draft.parsed.payeeAccount;
    if (payeeAccount && (!draft.parsed.merchant || draft.parsed.kind === 'bill_payment')) {
      const payeeUpsert = planRuleUpsert(
        payeeAccountKey(payeeAccount),
        subcategoryId,
        draft.hint,
        get().merchantRules,
        true,
      );
      if (payeeUpsert) merchantRuleRepo.apply(payeeUpsert);
    }

    /*
     * Resolve the stored row as well as the in-memory list.
     *
     * A draft's id IS its `sms_inbox` row id (see `loadSmsDrafts`), so this
     * settles the queue durably. Without it the row would stay `pending` and the
     * draft would come back the next time the queue is loaded — already logged,
     * and offered for logging again.
     */
    smsInboxRepo.resolve(draftId, 'confirmed');

    /*
     * Record the CONFIRMATION in the log too.
     *
     * The log only ever heard about intake, so every message stopped at the
     * outcome it had on arrival — a confirmed payment sat there as `queued`
     * forever. On the user's device that was 17 confirmations against 0
     * `confirmed` rows, so the history screen showed a queue that had in fact
     * been cleared weeks ago, and a split payment looked as though it had
     * never been filed.
     *
     * Keyed by the same fingerprint as the intake row, so this UPDATES that
     * row rather than adding a second one (see `record`), and the log reads as
     * the message's final state rather than its first.
     */
    smsLogRepo.record({
      raw: draft.parsed.raw,
      fingerprint: fingerprintMessage(draft.parsed.raw),
      outcome: 'confirmed',
      // Where it landed, which is the question the history screen is asked
      // about a confirmed message.
      reason: get().subcategories.find((s) => s.id === subcategoryId)?.name ?? null,
      amountMinor,
      merchant: draft.parsed.merchant,
      kind: draft.parsed.kind,
      occurredOn: draft.parsed.date,
    });

    set({ smsDrafts: smsDrafts.filter((d) => d.id !== draftId) });
    // Board (the logged payment) and rules (the merchant mapping just learned
    // above) — settings and mini-app tables cannot have changed here.
    get().refreshBoard();
    get().refreshMerchantRules();

    // Share this resolution with the catalog. Un-awaited and failure-swallowing:
    // confirming a draft must feel instant and must never fail because a network
    // call did.
    void get().contributeDraft(draft, subcategoryId);
  },

  linkAccountToBill(accounts, subcategoryId) {
    const seen = new Set<string>();
    for (const account of accounts) {
      const key = payeeAccountKey(account);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const upsert = planRuleUpsert(key, subcategoryId, null, get().merchantRules, true);
      if (upsert) merchantRuleRepo.apply(upsert);
      get().refreshMerchantRules();
    }
    get().loadSmsDrafts();
  },

  ignoreUnknownAccount(tail) {
    const next = [...new Set([...get().ignoredAccountTails, tail])];
    settingsRepo.set(SETTINGS_KEYS.ignoredAccountTails, JSON.stringify(next));
    set({ ignoredAccountTails: next });
  },

  dismissDraft(draftId) {
    const draft = get().smsDrafts.find((d) => d.id === draftId);

    // Kept as a `dismissed` row rather than deleted, so its fingerprint still
    // rejects the same message if the automation delivers it again.
    smsInboxRepo.resolve(draftId, 'dismissed');

    // A learned template whose draft is thrown away read a non-transaction.
    if (draft) templateFeedback(draft.parsed.raw, 'dismissed');

    // The log follows the inbox, for the same reason as `confirmDraft` above:
    // otherwise a dismissed message reads as still queued.
    if (draft) {
      smsLogRepo.record({
        raw: draft.parsed.raw,
        fingerprint: fingerprintMessage(draft.parsed.raw),
        outcome: 'dismissed',
        reason: 'Dismissed',
        amountMinor: draft.parsed.amountMinor,
        merchant: draft.parsed.merchant,
        kind: draft.parsed.kind,
        occurredOn: draft.parsed.date,
      });
    }

    set({ smsDrafts: get().smsDrafts.filter((d) => d.id !== draftId) });
  },
});

/** The hidden-account list, tolerant of a missing or hand-edited setting. */
function readIgnoredTails(): string[] {
  try {
    const parsed: unknown = JSON.parse(settingsRepo.get(SETTINGS_KEYS.ignoredAccountTails) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}
