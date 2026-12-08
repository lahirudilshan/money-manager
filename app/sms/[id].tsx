import { Ionicons } from '@expo/vector-icons';
import { draftCanCreateLine } from '~/features/sms/logic/hintCatalog';
import { moneyInAccount } from '~/features/sms/logic/moneyIn';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { CategoryGridPicker } from '~/features/budget/components/CategoryGridPicker';
import { ManagePlanSheet } from '~/features/budget/components/ManagePlanSheet';
import { HousePicker } from '~/features/budget/components/HousePicker';
import { SplitEditor } from '~/features/budget/components/SplitEditor';
import {
  emptyPart,
  toSavedParts,
  validateSplit,
  withAmount,
  type SplitPart,
} from '~/features/budget/logic/splits';
import { AmountField, Field, NameWithIconField } from '~/shared/components/forms';
import {
  BottomSheet,
  Button,
  GradientButton,
  Label,
  Row,
  Segmented,
  Surface,
  Text,
} from '~/shared/components/ui';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { alertMoment } from '~/features/accounts/logic/balanceCheckpoints';
import { fundsNextMonth, paymentMonth } from '~/features/budget/logic/paymentMonth';
import { formatPeriod, periodKey, shiftPeriod } from '~/features/budget/logic/planning';
import { draftDate } from '~/features/sms/logic/smsCategoryHints';
import { parseEnabled } from '~/shared/lib/miniApps';
import { FuelChargeFields, useFuelDraft } from '~/features/fuel/components/FuelChargeFields';
import { fuelShare, isFuelLine } from '~/features/fuel/logic/fuelCharge';
import {
  defaultDirection,
  offersLoanAction,
  repayableLoans,
  settlesDirection,
  suggestedRepayment,
} from '~/features/buddyloans/logic/fromDraft';
import { LoanFields, useLoanDraft } from '~/features/buddyloans/components/LoanFields';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { to12Hour } from '~/shared/lib/dates';
import { defaultHouseId } from '~/features/budget/logic/houses';
import { accountTail, billAccountLabel, billNumberOf, findBillAccount } from '~/features/bills/logic/billAccounts';
import { BillAccountSheet } from '~/features/bills/components/BillAccountSheet';
import {
  formatAmountInput,
  formatMoney,
  parseAmount,
  toMajor,
  validateAmount,
} from '~/shared/lib/money';
import { HINT_META, type CategoryHint } from '~/features/sms/logic/smsCategoryHints';
import { accountFragmentOf, matchAccountLeg } from '~/features/sms/logic/accountMasks';
import type { CatalogSuggestion } from '~/features/sms/logic/catalogSync';
import {
  findGroupForProposal,
  findLineForHint,
  proposalDeclined,
  proposalForHint, proposalKeyFor,
} from '~/features/sms/logic/hintCatalog';
import { extractStatementBill } from '~/features/sms/logic/smsParser';
import { accountLabelFor, statedForeign } from '~/features/sms/logic/smsReconcile';
import { accountLabel as walletLabel, bankById } from '~/shared/data/banks';
import { bankIdFromSender, senderLabel } from '~/features/sms/logic/smsSender';
import { defaultWallet } from '~/features/accounts/logic/wallets';
import { atmSourceAccount } from '~/features/sms/logic/atmSource';
import { TransferSheet } from '~/features/accounts/components/TransferSheet';
import { earlyFunding } from '~/features/accounts/logic/ownMove';
import { UsageChart } from '~/features/budget/components/UsageChart';
import { meterReadingRepo } from '../../src/db/repositories';
import {
  categoryNameOf,
  selectDraftTargets,
  useAppStore,
} from '../../src/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { readableOn, washFor } from '~/shared/theme';

/**
 * Detail modal for one SMS draft — the screen where the app's category
 * detection is confirmed, corrected, and *taught*.
 *
 * It has two shapes, chosen by how sure the reconciler is (see
 * `SmsDraft.confidence`):
 *
 *   confident (a learned rule recognised this exact merchant, or the score
 *     was strong)  → lead with the suggested category and two actions:
 *     "Yes, that's right" logs it in one tap, "Wrong category" opens the
 *     picker. Either way the merchant→line rule is written, so a confirmed
 *     guess gets stronger and a corrected one is fixed for next time.
 *
 *   unknown (a merchant we've never seen, e.g. the first "F L I TRADING")
 *     → the picker is open from the start, because there is nothing to
 *     confirm; the user's choice is what teaches the system.
 */
export default function SmsDraftModal() {
  const { colors, radius, space } = useTheme();
  const closeModal = useModalClose();
  const router = useRouter();
  const { id, move } = useLocalSearchParams<{ id: string; move?: string }>();

  const state = useAppStore();
  const draft = state.smsDrafts.find((d) => d.id === id);

  const subcategories = useMemo(
    () => (draft ? selectDraftTargets(state, draft.id) : []),
    [state, draft],
  );

  // Grid inputs. These must be computed before the "draft already handled" early
  // return below — a draft resolved on another screen while this modal is open
  // re-renders it down that branch, and hooks placed after it would vanish
  // mid-life ("rendered fewer hooks than expected"). Both tolerate an empty
  // `subcategories`, so running them for a missing draft costs nothing.
  //
  // The reconciler's ranking is deliberately not applied: the grid groups by
  // category rather than listing by score, and the ranked suggestion is already
  // surfaced as the confirm card, which is the one-tap path.
  const destinations = useMemo(
    () =>
      subcategories.map((sub) => ({
        id: sub.id,
        name: sub.name,
        categoryId: sub.categoryId,
        plannedMinor: sub.plannedMinor,
        icon: sub.icon,
      })),
    [subcategories],
  );

  // Only categories that actually hold an eligible bill; the grid hides empties
  // itself, but this keeps the array it diffs against small.
  const gridCategories = useMemo(() => {
    const ids = new Set(destinations.map((d) => d.categoryId));
    return state.categories
      .filter((category) => ids.has(category.id))
      .map((category) => ({
        id: category.id,
        name: category.name,
        color: category.color,
        icon: category.icon,
      }));
  }, [destinations, state.categories]);

  const [subcategoryId, setSubcategoryId] = useState(draft?.subcategoryId ?? '');
  /*
   * WHEN the payment happened.
   *
   * Seeded from the message and editable, because the parser does not always
   * find a date and the fallback used to be an invisible "now". See
   * `draftDate` for the rule.
   */
  const [date, setDate] = useState(() => draftDate(draft?.parsed.date));
  /** The user chose to file a late/early payment by its date instead. */
  const [keepCalendarMonth, setKeepCalendarMonth] = useState(false);
  /**
   * SPLIT MODE — one payment, several budget lines.
   *
   * Off by default and opened by an explicit control, because the vast majority
   * of messages are exactly what they look like: one payment, one line.
   * Presenting a split editor to everyone would tax the common case to serve
   * the uncommon one.
   *
   * When it opens, the parts are SEEDED from what the app already believes —
   * the detected line holding the full amount, plus one empty row. So the user
   * starts from "all 5,000 is groceries" (which is the state they are
   * correcting) and only has to type the part that is different, rather than
   * rebuilding an allocation the app already got mostly right.
   */
  const [splitting, setSplitting] = useState(false);
  /** ATM cash the user says was spent on the spot — the category path instead of the wallet. */
  const [spentAtm, setSpentAtm] = useState(false);
  const [splitParts, setSplitParts] = useState<SplitPart[]>([]);
  /** Which part's line picker is open, by part key. Null when none is. */
  const [pickingPartKey, setPickingPartKey] = useState<string | null>(null);

  /*
   * Pre-filled with the SMS amount, already display-formatted.
   *
   * Kept alongside the editable state so the screen can tell an untouched field
   * from an edited one — see `amountError` below. Formatting it here rather
   * than raw means a large figure reads as "122,867.00" the moment the sheet
   * opens, not only after the first keystroke.
   */
  const initialAmountText = draft ? formatAmountInput(toMajor(draft.amountMinor).toFixed(2)) : '0';
  const [amountText, setAmountText] = useState(initialAmountText);
  // The picker starts collapsed only when there is a real suggestion to
  // confirm; with nothing detected there is nothing to hide behind.
  const [picking, setPicking] = useState(
    !draft?.subcategoryId || draft.confidence === 'unknown',
  );
  /**
   * An explicit house override, or null to use the line's default.
   *
   * Stored as an override rather than a resolved id so switching the target
   * line re-derives its own default instead of carrying the previous line's
   * house across — see `effectiveHouseId`.
   */
  /**
   * What the payment WAS, in the user's words.
   *
   * Seeded from the bank's merchant so the common case stays one tap — the
   * string is usually right, and re-typing "KEELLS SUPER" helps nobody. It
   * earns its place on the messages that carry no merchant at all, which used
   * to log as the literally useless "SMS transaction".
   */
  const [nameText, setNameText] = useState(draft?.parsed.merchant ?? '');

  /*
   * Recording this transfer as a LOAN rather than an expense.
   *
   * Money lent to a friend is an asset coming back, not spending. Kept in this
   * screen's own state (rather than a route) so the answer is collected without
   * leaving the message being reviewed.
   */
  const [loanOpen, setLoanOpen] = useState(false);
  /** "Moved between my accounts" — the Move money sheet, pre-filled from this message. */
  const [moveOpen, setMoveOpen] = useState(move === '1');
  const [billAccountOpen, setBillAccountOpen] = useState(false);

  /*
   * The loan form's state, seeded from the message: the bank stated the amount,
   * the date, and that it moved by transfer. Only the person is unknowable from
   * the text — a CEFTS alert names the channel, never the payee.
   */
  /*
   * An open loan this exact amount pays back — the friend who covered dinner.
   * When there is one the loan form opens already pointed at it, in the
   * "paying back" direction, rather than defaulting to a NEW loan the other
   * way (which left the real debt open and invented a second one).
   */
  const buddyLoans = useAppStore((s) => s.buddyLoans);
  const buddyRepayments = useAppStore((s) => s.buddyRepayments);
  const repaySuggestion = draft
    ? suggestedRepayment(draft.parsed.kind, draft.amountMinor, buddyLoans, buddyRepayments)
    : null;
  const loanSeeds = (d: typeof draft) => {
    const hit = d
      ? suggestedRepayment(d.parsed.kind, d.amountMinor, buddyLoans, buddyRepayments)
      : null;
    return {
      amountMinor: d?.amountMinor,
      direction: hit ? hit.direction : d ? defaultDirection(d.parsed.kind) : ('lent' as const),
      personName: hit?.personName ?? '',
      cardId: d
        ? matchAccountLeg(state.cards, accountFragmentOf(d.parsed))?.account.id ?? null
        : null,
      // The message's local moment — not UTC midnight of its day.
      lentOn: (d && alertMoment(d.parsed.date, d.parsed.time)) || new Date(),
      note: d?.parsed.raw ?? '',
    };
  };
  const initialLoanSeeds = loanSeeds(draft);
  const loanDraft = useLoanDraft({
    seedAmountMinor: initialLoanSeeds.amountMinor,
    seedDirection: initialLoanSeeds.direction,
    seedPersonName: initialLoanSeeds.personName,
    seedMethod: 'transfer',
    seedLentOn: initialLoanSeeds.lentOn,
    seedNote: initialLoanSeeds.note,
    seedCardId: initialLoanSeeds.cardId,
  });

  const [houseChoice, setHouseChoice] = useState<string | null>(null);
  const fuelForm = useFuelDraft();

  /*
   * Reset every per-draft choice when a DIFFERENT message opens here.
   *
   * All of the state above is seeded by `useState`, which runs once per mount —
   * and this screen is reused as the queue is worked through, so the next draft
   * inherited the previous one's answers. It went unnoticed while the target
   * line was only ever the suggestion; once naming a house FILES the payment
   * under that house's line (see `fileUnderHouseLine`), the stale value became
   * money in the wrong place: confirming a Weligama bill and then an own-home
   * one sent the second to Weligama too.
   *
   * Keyed on the route id rather than the draft object, which is a fresh
   * reference on every store update and would reset mid-edit.
   */
  const lastDraftId = useRef(id);
  useEffect(() => {
    if (lastDraftId.current === id) return;
    lastDraftId.current = id;

    setSubcategoryId(draft?.subcategoryId ?? '');
    setDate(draftDate(draft?.parsed.date));
    setNameText(draft?.parsed.merchant ?? '');
    setLoanOpen(false);
    // The loan form is per-message too: without this the next draft opened
    // with the previous one's person, amount and date.
    const seeds = loanSeeds(draft);
    loanDraft.setAmount(
      seeds.amountMinor != null ? formatAmountInput(String(toMajor(seeds.amountMinor))) : '',
    );
    loanDraft.setDirection(seeds.direction);
    loanDraft.setPersonName(seeds.personName);
    loanDraft.setLentOn(seeds.lentOn);
    loanDraft.setNote(seeds.note);
    loanDraft.setAccountId(seeds.cardId);
    loanDraft.setShowErrors(false);
    setHouseChoice(null);
    fuelForm.reset();
    setSplitting(false);
    setSpentAtm(false);
    setSplitParts([]);
    setPickingPartKey(null);
    setAmountText(draft ? formatAmountInput(toMajor(draft.amountMinor).toFixed(2)) : '0');
    setPicking(!draft?.subcategoryId || draft.confidence === 'unknown');
  }, [id, draft]);
  /**
   * The manage-plan sheet, reachable from the category grid.
   *
   * The manual "new transaction" screen has always offered this tile, and the
   * review screen did not — so a message whose bill does not exist yet left the
   * user with no way to create one without abandoning the draft.
   */
  const [manageOpen, setManageOpen] = useState(false);

  /*
   * The statement this draft came from, and the usage history behind it.
   *
   * Computed here with the other hooks — before the "draft already handled"
   * early return — for the reason the comment above spells out: a hook after
   * that branch would vanish mid-life when a draft is resolved elsewhere.
   *
   * The history is read straight from the repo rather than through the store.
   * Meter readings are written on SMS arrival and never edited, so there is
   * nothing for the store to keep in sync; putting them in global state would
   * add a slice that only this modal ever reads.
   */
  const statement = useMemo(
    () => (draft ? extractStatementBill(draft.parsed.raw) : null),
    [draft],
  );

  const usage = useMemo(() => {
    if (!statement?.accountNumber) return [];
    return meterReadingRepo
      .byAccount(statement.accountNumber)
      .filter((row): row is typeof row & { units: number } => row.units !== null)
      .map((row) => ({ period: row.period, units: row.units }));
  }, [statement?.accountNumber]);

  // The draft may have been resolved on another screen; close cleanly if gone.
  if (!draft) {
    return (
      <BottomSheet
        visible
      asRoute
        onClose={closeModal}
        title="Message"
        icon="chatbox-ellipses-outline"
        iconColor={colors.accent}
      >
        <Text variant="small" tone="muted">
          This draft has already been handled.
        </Text>
      </BottomSheet>
    );
  }

  const { parsed, hint } = draft;
  const hintMeta = hint ? HINT_META[hint] : null;
  const isCredit = parsed.direction === 'credit';
  /*
   * One side of a move between the user's own accounts. Banks often text only
   * one side — DFCC's "Transfer Credit-MobileBanking", a USD→LKR conversion's
   * USD debit — and neither is income or spending.
   */
  const ownLeg =
    parsed.kind === 'transfer_in' || parsed.kind === 'transfer_out'
      ? matchAccountLeg(state.cards.filter((c) => !c.isCard && !c.archivedAt), parsed.account)
      : null;
  const moveAt = alertMoment(parsed.date, parsed.time) ?? new Date(draft.createdAt);
  const cashWallet = defaultWallet(state.cards);
  /*
   * ATM cash is not spending: the one answer is "keep it in the wallet". The
   * category path ("Cash / pocket money", a learned rule…) only opens if the
   * user says it was spent on the spot — two competing answers on one screen
   * was the confusion this replaces.
   */
  const walletMode = parsed.kind === 'atm' && !isCredit && !spentAtm;
  const keepInWallet = () => {
    state.moveDraftToWallet(draft.id, cashWallet?.id ?? null);
    closeModal();
  };
  const conversion = Boolean(ownLeg && !isCredit && ownLeg.leg === 'foreign');
  /*
   * Almost the same amount into the same account within a month — DFCC got
   * 158,347 for November at noon and 158,350 that night: the second is next
   * month's, sent early. Asked, never assumed.
   */
  const early =
    ownLeg && isCredit && ownLeg.leg === 'primary'
      ? earlyFunding({
          amountMinor: parsed.amountMinor,
          at: moveAt,
          records: [
            ...state.history.transfers
              .filter((t) => t.cardId === ownLeg.account.id && t.status === 'transferred' && t.transferredAt != null)
              .map((t) => ({
                period: t.period,
                amountMinor: t.matchedAmountMinor ?? t.amountMinor ?? 0,
                at: new Date(t.transferredAt!),
              })),
            ...state.history.moves
              .filter((m) => m.toCardId === ownLeg.account.id && !m.toLeg && !m.deletedAt)
              .map((m) => ({ period: m.period, amountMinor: m.amountMinor, at: new Date(m.date) })),
          ],
          isFunded: (p) =>
            state.history.transfers.some((t) => t.cardId === ownLeg.account.id && t.period === p && t.status === 'transferred'),
        })
      : null;
  const amountMinor = parseAmount(amountText) ?? draft.amountMinor;
  // "From COMBANK · Commercial Bank" — who sent it, when the automation passed Sender.
  const senderBank = bankById(bankIdFromSender(draft.sender));
  const senderLine = draft.sender
    ? `From ${senderLabel(draft.sender)}${senderBank && senderBank.shortName.toUpperCase() !== draft.sender.toUpperCase() ? `  ·  ${senderBank.name}` : ''}`
    : null;
  // What the bank said in its own currency (USD interest, a USD salary).
  const statedFx = statedForeign(draft, state.currency);

  /*
   * Only complain once the field differs from what the SMS said.
   *
   * The amount arrives pre-filled and correct, so flagging an untouched field
   * would greet the user with an error they did not cause. Clearing it to type
   * a new figure is the moment feedback becomes useful.
   */
  const amountError = amountText === initialAmountText ? null : validateAmount(amountText);

  /*
   * "I took it" on money LEAVING (or "I gave it" on money arriving) is not a
   * new loan — the money moved the opposite way to the loan, so it is paying
   * one back. It used to save as a fresh loan in the other direction, leaving
   * the original debt open.
   */
  const isRepayment = loanDraft.direction === settlesDirection(parsed.kind);
  const repayOpen = isRepayment
    ? repayableLoans(parsed.kind, buddyLoans, buddyRepayments, loanDraft.personName)
    : [];
  const repayOwed = repayOpen.reduce((sum, loan) => sum + loan.remainingMinor, 0);
  const repayError = !isRepayment
    ? null
    : loanDraft.personName.trim() === ''
      ? 'Who are you settling with?'
      : repayOpen.length === 0
        ? loanDraft.direction === 'borrowed'
          ? `No open loan from ${loanDraft.personName.trim()} to pay back`
          : `${loanDraft.personName.trim()} has no open loan to pay back`
        : amountMinor > repayOwed
          ? `Only ${formatMoney(repayOwed)} is open with ${repayOpen[0].personName}`
          : null;
  const loanCanSave = isRepayment ? repayError === null : loanDraft.canSave;
  const repayPrompt = repaySuggestion
    ? repaySuggestion.direction === 'borrowed'
      ? `Paying back ${repaySuggestion.personName}`
      : `${repaySuggestion.personName} paying you back`
    : '';
  /**
   * Whether the parts currently add up. Drives both the Save button and the
   * editor's own running remainder — one source, so the button can never
   * disagree with the figure the user is reading.
   */
  const splitValidation = validateSplit(splitParts, amountMinor);

  /*
   * With a split open, the SPLIT is the destination — the single `subcategoryId`
   * no longer decides anything, and its parts must add up exactly before this
   * can be written. Without one, the original rule stands.
   */
  const canLog = splitting
    ? amountMinor > 0 && !amountError && splitValidation.valid
    : subcategoryId !== '' && amountMinor > 0 && !amountError;

  // Shared with the draft card, so a matched account is named identically on the
  // row the user tapped and the screen it opened.
  const accountLabel = accountLabelFor(accountFragmentOf(parsed), state.cards);

  const kindLabel = {
    purchase: 'Purchase',
    atm: 'ATM cash',
    transfer_out: 'Transfer out',
    transfer_in: 'Transfer in',
    // See the matching note in SmsDraftCard: a reversal usually cancels its
    // original charge before reaching the UI at all.
    reversal: 'Refund',
    loan_payment: 'Loan payment',
    bill_payment: 'Bill paid',
    // Filed automatically onto the shared charges line, so this label is only
    // seen on a fee the user opened from history.
    bank_charge: 'Bank charge',
    utility: 'Bill due',
    other: isCredit ? 'Money in' : 'Paid out',
  }[parsed.kind];

  // The suggested line, when the reconciler produced one worth confirming.
  const suggested = subcategories.find((s) => s.id === draft.subcategoryId) ?? null;
  const paymentCardId =
    suggested?.paysCardId ??
    (parsed.payeeAccount
      ? matchAccountLeg(
          state.cards.filter((card) => card.isCard),
          parsed.payeeAccount,
        )?.account.id
      : null);
  const paymentCard = state.cards.find((card) => card.id === paymentCardId) ?? null;
  const cardPayment = paymentCardId != null;

  /*
   * Which house this payment was for.
   *
   * Resolved against whichever line is actually going to be logged — the one
   * the user picked, else the suggestion — so accepting a suggestion and
   * picking manually both attribute to the same place. `houseChoice` holds only
   * an explicit override, so changing the target line re-derives the default
   * rather than carrying the previous line's house across.
   */
  const targetLine =
    subcategories.find((s) => s.id === subcategoryId) ?? suggested ?? null;
  const houseScoped = targetLine?.houseScoped ?? false;

  /*
   * The month this payment is FOR — see `paymentMonth`. A salary due on the
   * 25th landing on 2 Nov is October's while October is open. Shown so the
   * user sees (and can undo) a payment being filed against another month.
   */
  const forMonth = (() => {
    if (!targetLine || splitting || targetLine.paysCardId || cardPayment) return null;
    const isRefund = targetLine.type === 'income' ? parsed.direction === 'debit' : parsed.direction === 'credit';
    if (isRefund) return null;
    const paidPeriods = new Set<string>([
      ...state.history.transactions
        .filter((t) => t.subcategoryId === targetLine.id && t.deletedAt == null && t.amountMinor > 0)
        .map((t) => t.period),
      ...state.history.states
        .filter((st) => st.subcategoryId === targetLine.id && st.status === 'paid')
        .map((st) => st.period),
    ]);
    return paymentMonth({
      occurredAt: date,
      frequency: targetLine.frequency,
      // The line's own day only — see the matching note in confirmDraft.
      dueDay: targetLine.dueDay ?? null,
      paidPeriods,
      fundsNextMonth: fundsNextMonth(targetLine),
    });
  })();
  const periodOverride = forMonth?.shifted
    ? keepCalendarMonth
      ? periodKey(date)
      : forMonth.period
    : undefined;
  /*
   * The bill's own account (electricity meter, water connection) and the
   * name/house the user gave it. A saved house outranks the line's default:
   * "CEB ••7605" is the parents' meter whatever line it is filed on.
   */
  const billNumber = cardPayment || walletMode ? '' : billNumberOf(parsed);
  const billAccount = findBillAccount(state.billAccounts, billNumber);
  const effectiveHouseId =
    houseChoice ??
    billAccount?.houseId ??
    defaultHouseId(state.houses, targetLine?.houseId ?? null);
  const sendHouse = houseScoped || Boolean(billAccount?.houseId) || houseChoice !== null;
  /*
   * The one-tap confirm card, and its footer.
   *
   * `!splitting` matters as much as the other two. The split editor renders
   * BELOW the confirm card, so opening it left the footer still offering "Yes,
   * that's right" — which calls `acceptSuggestion` and passes no splits at all.
   * Observed on the user's board: a LKR 73,000 payment split 53,000/2,000 saved
   * whole into the suggested line, with the parts silently discarded and no
   * error to explain it.
   *
   * Splitting means the suggestion is no longer the answer, so the footer must
   * become "Log it" — the action that actually carries the parts.
   */
  const showConfirmCard = !walletMode && !picking && !splitting && suggested !== null;

  /*
   * The vehicle question: a payment going out that is being filed on a fuel
   * line, and only with Fuel & vehicles switched on.
   *
   * The message's own "fuel" hint only counts while the user has not chosen a
   * line themselves. Once they pick something else — the pump also sells
   * groceries — the question belongs to the line they picked, and asking
   * "which vehicle?" about a grocery run is noise.
   */
  const fuelLineIds = new Set(subcategories.filter(isFuelLine).map((line) => line.id));
  const userPickedLine = subcategoryId !== '' && subcategoryId !== (draft.subcategoryId ?? '');
  const askVehicle =
    !isCredit &&
    parseEnabled(state.miniApps).has('fuel') &&
    (splitting
      ? splitParts.some((part) => part.subcategoryId !== null && fuelLineIds.has(part.subcategoryId))
      : isFuelLine(targetLine) || (!userPickedLine && !targetLine && hint === 'fuel'));
  const fuelAmountMinor = splitting ? fuelShare(amountMinor, splitParts, fuelLineIds) : amountMinor;
  const fuel = askVehicle ? fuelForm.choice : undefined;
  const fuelBlocked = askVehicle && fuelForm.error !== null;

  // Arrow consts (not hoisted declarations) so TS keeps the non-null narrowing
  // of `draft` from the early return above.
  const logIt = () => {
    state.confirmDraft(draft.id, {
      subcategoryId,
      amountMinor,
      name: nameText,
      date,
      houseId: sendHouse ? effectiveHouseId : null,
      fuel,
      period: periodOverride,
      // The month picker was on screen, so the month is the user's answer.
      monthChecked: forMonth?.shifted === true,
      // Only when the split is complete — a half-filled editor logs as an
      // ordinary single-line entry rather than silently dropping the parts.
      ...(splitting && splitValidation.valid
        ? { splits: toSavedParts(splitParts) }
        : null),
    });
    closeModal();
  };

  /**
   * Open the split editor, seeded from the detection.
   *
   * The first part is the line the app already chose, carrying the WHOLE
   * amount, and the second is empty. That is the shape of the correction the
   * user came to make — "most of this was groceries, but 2,000 was pet food" —
   * so they type one figure and tap "Use remainder" rather than re-entering an
   * allocation the app had almost right.
   */
  const startSplit = () => {
    const primary = subcategoryId || suggested?.id || null;
    setSplitParts([
      { key: 'part-primary', subcategoryId: primary, ...withAmount(amountMinor) },
      { ...emptyPart(), key: 'part-second' },
    ]);
    setSplitting(true);
  };

  /** "Yes, that's right" — accept the suggestion and let the store learn it. */
  const acceptSuggestion = () => {
    if (!suggested) return;
    state.confirmDraft(draft.id, {
      subcategoryId: suggested.id,
      amountMinor,
      name: nameText,
      date,
      houseId: sendHouse ? effectiveHouseId : null,
      fuel,
      period: periodOverride,
      // The month picker was on screen, so the month is the user's answer.
      monthChecked: forMonth?.shifted === true,
    });
    closeModal();
  };

  /*
   * Crowd suggestions worth OFFERING, which is not the same as all of them.
   *
   * The top suggestion usually agrees with the hint already driving the confirm
   * card above, and repeating it as a "suggestion" makes one answer look like
   * two. So anything matching the current hint is dropped, and what remains are
   * genuine alternatives — the 2nd and 3rd opinions the user asked to see.
   */
  const alternativeSuggestions = draft.suggestions.filter(
    (suggestion) => suggestion.hint !== draft.hint,
  );

  /**
   * Take a crowd suggestion: switch the draft to that hint and let the normal
   * flow continue.
   *
   * It resolves to a LINE the same way detection does — via the hint catalog —
   * because a hint is a category of thing, not a budget line, and only the
   * user's own board can say which line that is. When the board has no home for
   * it, the picker opens with the create-line offer rather than the tap doing
   * nothing.
   */
  const pickSuggestedHint = (hint: CategoryHint) => {
    const existing = findLineForHint(hint, state.subcategories, state.categories);
    if (existing) {
      setSubcategoryId(existing.id);
      setPicking(false);
      return;
    }
    setPicking(true);
  };

  /*
   * The catalog line this message's hint proposes — offered only when the board
   * genuinely lacks somewhere to put it. `findLineForHint` suppresses the offer
   * when a suitable line already exists (including hand-named ones like "CEB
   * bill"), so this never invites the user to duplicate their own board.
   */
  const createTarget = (() => {
    const key = proposalKeyFor(draft);
    if (!key) return null;
    if (findLineForHint(key, state.subcategories, state.categories)) return null;
    if (proposalDeclined(key, state.history.lines)) return null;
    return proposalForHint(key);
  })();

  // Whether the new line joins a group the user already has, or brings a new
  // one with it — worth saying plainly, since the second changes their board
  // structure and the first does not.
  const createTargetGroupExists = createTarget
    ? findGroupForProposal(createTarget, state.categories) !== null
    : false;

  /*
   * A transfer in with no line to file it on (the user retired "Bank
   * transfers in"): it is still money that arrived in their account. The
   * footer offers exactly that — the same answer as the Home card's
   * "Yes, log this" — instead of a dead "Log it".
   */
  const moneyInto =
    subcategoryId === '' && !splitting && !draftCanCreateLine(draft, state.history.lines)
      ? moneyInAccount(draft, state.cards)
      : null;
  const logMoneyIn = () => {
    if (state.logDraftAsMoneyIn(draft.id)) closeModal();
  };

  const createAndLog = () => {
    state.createLineForDraft(draft.id, { amountMinor, fuel });
    closeModal();
  };

  /*
   * Save as a loan, writing NO transaction.
   *
   * The bank never names the payee — a CEFTS transfer parses to "CEFTS Outward
   * Transfer", the channel it used — so the person is asked for and is the one
   * thing that gates saving.
   */
  const saveAsLoan = () => {
    if (!loanCanSave) {
      loanDraft.setShowErrors(true);
      return;
    }
    if (isRepayment) {
      const ok = state.logDraftAsBuddyRepayment(draft.id, {
        personName: loanDraft.personName,
        amountMinor,
        paidOn: loanDraft.lentOn,
        note: loanDraft.note.trim() || null,
      });
      if (!ok) {
        loanDraft.setShowErrors(true);
        return;
      }
      closeModal();
      return;
    }
    // The figure on screen wins — the user may have corrected the bank's.
    state.logDraftAsBuddyLoan(draft.id, { ...loanDraft.toPatch(), amountMinor });
    closeModal();
  };

  const markAlreadyLogged = () => {
    // Nothing is written — the user recorded this by hand; just clear it.
    state.dismissDraft(draft.id);
    closeModal();
  };

  /*
   * The hint had no home on the board. Rather than leave the user to back out,
   * build the line by hand and lose the draft, offer the onboarding-catalog line
   * this hint maps to — one tap creates it, logs the message against it, and
   * teaches the merchant rule.
   *
   * That tap closes the sheet, so on a fuel message it sits below the vehicle
   * question: above it, the payment would be saved before the question was seen.
   */
  const createBelowVehicle = askVehicle && hint === 'fuel';
  const createOffer = createTarget ? (
    <CreateLineOption
      disabled={fuelBlocked}
      categoryName={createTarget.category.name}
      lineName={createTarget.subcategory.name}
      icon={createTarget.subcategory.icon}
      existingGroup={createTargetGroupExists}
      onPress={createAndLog}
    />
  ) : null;

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title="Review message"
      icon={(hintMeta?.icon ?? 'chatbox-ellipses-outline') as keyof typeof Ionicons.glyphMap}
      iconColor={colors.accent}
      scroll
      footer={
        walletMode ? (
          <View style={{ gap: space.sm }}>
            <GradientButton label="Keep in Cash wallet" icon="wallet-outline" onPress={keepInWallet} />
            <Button
              label="I spent it already"
              icon="cart-outline"
              variant="secondary"
              onPress={() => {
                setSpentAtm(true);
                setPicking(true);
              }}
            />
          </View>
        ) : moneyInto ? (
          <View style={{ gap: space.sm }}>
            <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
              {`Adds +${formatMoney(draft.amountMinor)} to ${walletLabel(moneyInto.account).primary}. Not income, not spending.`}
            </Text>
            <GradientButton label="Yes, log this" icon="checkmark" onPress={logMoneyIn} />
            <Button
              label="Choose a category instead"
              icon="swap-horizontal-outline"
              variant="secondary"
              onPress={() => setPicking(true)}
            />
          </View>
        ) : showConfirmCard ? (
          // Confident path: the primary action is a single confirming tap, and
          // the correction is one tap away beside it.
          <View style={{ gap: space.sm }}>
            <GradientButton
              label="Yes, that's right"
              icon="checkmark-circle"
              disabled={fuelBlocked}
              onPress={acceptSuggestion}
            />
            <Button
              label="Wrong category"
              icon="swap-horizontal-outline"
              variant="secondary"
              onPress={() => setPicking(true)}
            />
          </View>
        ) : (
          <View style={{ gap: space.sm }}>
            {/*
              Why the button is off, when it is off.

              A disabled "Log it" with a settled remainder above it reads as a
              broken button — which is exactly how the user reported it. The
              blocker is always one of two things, and naming it turns a dead
              end into an instruction.
            */}
            {splitting && !canLog ? (
              <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
                {splitValidation.incompleteCount > 0
                  ? 'Finish every line you started — each needs a category and an amount.'
                  : splitValidation.remainderMinor !== 0
                    ? `${formatMoney(Math.abs(splitValidation.remainderMinor), { showDecimals: true })} ${splitValidation.remainderMinor > 0 ? 'still to allocate' : 'over the payment'}.`
                    : 'Add a second line, or cancel the split.'}
              </Text>
            ) : null}
            <GradientButton label="Log it" icon="checkmark" onPress={logIt} disabled={!canLog || fuelBlocked} />
          </View>
        )
      }
    >
        {/* Headline: the amount is the focus, with the merchant + account under. */}
        <Surface style={{ gap: space.md }}>
          <Row gap={space.md}>
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: radius.md,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.accentSoft,
              }}
            >
              <Ionicons
                name={(hintMeta?.icon ?? 'chatbox-ellipses-outline') as never}
                size={22}
                color={colors.accent}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={2}>
                {parsed.merchant || kindLabel}
              </Text>
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {[
                  hintMeta ? hintMeta.label : kindLabel,
                  accountLabel,
                  // The full ISO date here, not shortWhen's abbreviation: this is
                  // the screen for checking a draft against a statement, so the
                  // year always stays. Only the clock switches to 12-hour, to
                  // match the card.
                  [parsed.date, parsed.time ? to12Hour(parsed.time) : '']
                    .filter(Boolean)
                    .join(' '),
                ]
                  .filter(Boolean)
                  .join('  ·  ')}
              </Text>
            </View>
          </Row>

          <View style={{ alignItems: 'center', paddingVertical: space.sm }}>
            <Label>{isCredit ? 'Money in' : 'Amount'}</Label>
            <Text variant="hero" color={isCredit ? colors.completed : colors.ink} numberOfLines={1} adjustsFontSizeToFit>
              {isCredit ? '+ ' : ''}
              {statedFx
                ? formatMoney(statedFx.amountMinor, { currency: statedFx.currency, showDecimals: true })
                : formatMoney(amountMinor, { showDecimals: true })}
            </Text>
            {/* A USD message stays USD; the budget still counts it in rupees. */}
            {statedFx ? (
              <Text variant="caption" tone="muted">
                {statedFx.amountMinor === amountMinor && !draft.foreign
                  ? 'No exchange rate yet — set one in Settings to count it in your budget'
                  : `≈ ${formatMoney(amountMinor, { showDecimals: true })} in your budget`}
              </Text>
            ) : null}
          </View>

          <Text variant="caption" tone="muted" style={{ fontStyle: 'italic' }}>
            “{parsed.raw}”
          </Text>
          {senderLine ? (
            <Text variant="caption" tone="muted">
              {senderLine}
            </Text>
          ) : null}
          {draft.note ? (
            <Row gap={space.sm} align="flex-start">
              <Ionicons name="information-circle-outline" size={17} color={colors.accent} />
              <Text variant="caption" tone="secondary" style={{ flex: 1 }}>
                {draft.note}
              </Text>
            </Row>
          ) : null}
        </Surface>


        {/*
          A utility statement's own numbers: what makes up the total, and how
          this month's consumption compares with the months before it.

          Placed directly under the headline because it is what turns the figure
          above into a decision. The amount alone says what is owed; the
          breakdown says what it is made of, and the chart says whether it is
          normal — which is the actual question someone has when an electricity
          bill arrives.
        */}
        {statement ? (
          <Surface style={{ gap: space.md }}>
            <Row justify="space-between" align="center">
              <Label>THIS BILL</Label>
              {statement.readingDate ? (
                <Text variant="caption" tone="muted">
                  Read {statement.readingDate}
                </Text>
              ) : null}
            </Row>

            {/* The arithmetic, as rows rather than prose: a statement IS a
                ledger, and the user is checking it against the one on their
                phone. Each row is omitted when the bill does not state it. */}
            <View style={{ gap: 6 }}>
              {statement.monthlyBillMinor !== null ? (
                <StatementRow
                  label="This month's charge"
                  value={formatMoney(statement.monthlyBillMinor, { showDecimals: true })}
                />
              ) : null}
              {statement.outstandingMinor !== null && statement.outstandingMinor > 0 ? (
                <StatementRow
                  label="Carried over"
                  value={formatMoney(statement.outstandingMinor, { showDecimals: true })}
                />
              ) : null}
              <StatementRow
                label="Total due"
                value={formatMoney(statement.totalDueMinor, { showDecimals: true })}
                strong
              />
            </View>

            {/* The meter pair, so a suspicious bill can be checked against the
                dial the user can go and look at. */}
            {statement.readingCurrent !== null && statement.readingPrevious !== null ? (
              <Text variant="caption" tone="muted">
                Meter {statement.readingPrevious.toLocaleString()} →{' '}
                {statement.readingCurrent.toLocaleString()}
              </Text>
            ) : null}

            {statement.units !== null ? (
              <View style={{ gap: space.sm }}>
                <Label>USAGE</Label>
                <UsageChart points={usage} />
              </View>
            ) : null}
          </Surface>
        ) : null}

        {/* The shared money input, so this field formats and validates exactly
            like every other amount in the app. */}
        <AmountField
          label={statedFx ? `Amount in ${state.currency} (for your budget)` : "Amount"}
          hero={false}
          currency={state.currency}
          value={amountText}
          onChangeText={setAmountText}
          error={amountError}
        />

        {/* The same question manual entry asks. A bank message names a
            merchant at best, and often nothing — so without this the entry
            reads back as "SMS transaction" and the user cannot say what it
            was. Not autofocused: the sheet opens to be READ first. */}
        <Field
          label="What was it?"
          value={nameText}
          onChangeText={setNameText}
          placeholder="e.g. Keells run"
        />

        {/* When it happened. Read from the message where possible, today when
            the message carried no usable date — either way it is on screen and
            can be corrected before logging. */}
        <DatePickerField label="Date" value={date} onChange={setDate} />
        {forMonth?.shifted ? (
          <View style={{ gap: space.xs }}>
            <Label>COUNTS FOR</Label>
            <Segmented
              options={[
                {
                  key: 'for',
                  label: formatPeriod(forMonth.period),
                  icon: forMonth.timing === 'late' ? 'arrow-back' : 'arrow-forward',
                },
                { key: 'date', label: formatPeriod(periodKey(date)), icon: 'calendar-outline' },
              ]}
              selectedKey={keepCalendarMonth ? 'date' : 'for'}
              onSelect={(key) => setKeepCalendarMonth(key === 'date')}
            />
            <Text variant="caption" tone="muted">
              {/*
                A pay-next-month salary is NAMED for the month it was earned
                (1 Jul = June's salary, late) but counts for the month after,
                which it is spent from. Say both, in the user's words.
              */}
              {targetLine && fundsNextMonth(targetLine)
                ? `${formatPeriod(shiftPeriod(forMonth.period, -1))}'s ${targetLine.name.toLowerCase()}${
                    forMonth.timing === 'late' ? ', a little late' : forMonth.timing === 'early' ? ', a little early' : ''
                  }. ${formatPeriod(forMonth.period)} is spent from it, so it counts there.`
                : forMonth.timing === 'late'
                ? `${formatPeriod(forMonth.period)}'s ${targetLine?.name ?? 'payment'} hadn't arrived yet, so this looks like it came late.`
                : `${targetLine?.name ?? 'This'} is due in ${formatPeriod(forMonth.period)}, so this looks like it was paid early.`}
            </Text>
          </View>
        ) : null}

        {/* What the system detected, and how sure it is. Shown instead of the
            picker when there is a real suggestion, so the common case is read-
            and-confirm rather than hunt-through-a-list. */}
        {walletMode ? (
          <CashWalletCard
            walletName={cashWallet ? walletLabel(cashWallet).primary : 'Cash wallet'}
            fromLabel={(() => {
              const source = atmSourceAccount(state.cards, parsed);
              return source ? walletLabel(source.account).primary : accountLabel;
            })()}
          />
        ) : null}
        {showConfirmCard && suggested ? (
          <DetectedCategoryCard
            confidence={draft.confidence}
            kind={cardPayment ? 'cardPayment' : 'category'}
            name={cardPayment ? paymentCard?.nickname ?? 'Credit card' : suggested.name}
            categoryName={
              cardPayment ? 'Transfer, not spending' : categoryNameOf(state, suggested.id)
            }
            icon={
              cardPayment
                ? 'card-outline'
                : ((hintMeta?.icon ?? 'pricetag-outline') as keyof typeof Ionicons.glyphMap)
            }
            onManage={cardPayment ? undefined : () => setManageOpen(true)}
          />
        ) : null}
        {cardPayment && !suggested ? (
          <DetectedCategoryCard
            confidence="likely"
            kind="cardPayment"
            name={paymentCard?.nickname ?? 'Credit card'}
            categoryName="Transfer, not spending"
            icon="card-outline"
          />
        ) : null}

        {/*
          SPLIT THIS PAYMENT.

          Offered as a quiet secondary action under the detection, not as a mode
          the user has to choose up front: nearly every message really is one
          payment for one thing, and the split only becomes relevant once the
          user reads the detection and thinks "yes, but part of that was
          something else".
        */}
        {!cardPayment && !walletMode && splitting ? (
          <View style={{ gap: space.sm }}>
            <Row justify="space-between">
              <Label>WHAT WAS THIS FOR?</Label>
              <Pressable
                onPress={() => setSplitting(false)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Cancel the split and log this as one entry"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                  It was just one
                </Text>
              </Pressable>
            </Row>

            <SplitEditor
              totalMinor={amountMinor}
              parts={splitParts}
              onChange={setSplitParts}
              currency={state.currency}
              destinations={destinations.map((destination) => ({
                id: destination.id,
                name: destination.name,
                categoryName: categoryNameOf(state, destination.id),
                categoryColor:
                  gridCategories.find((c) => c.id === destination.categoryId)?.color ??
                  colors.accent,
                icon: destination.icon,
              }))}
              onPickLine={setPickingPartKey}
            />
          </View>
        ) : (
          <QuestionRows>
            {[
              ownLeg ? (
                <QuestionRow
                  icon="swap-horizontal"
                  hue={colors.accent}
                  onPress={() => setMoveOpen(true)}
                  accessibilityLabel="Moved between my accounts. Record it as a move, not income or spending."
                  title={
                    conversion
                      ? 'Converted to rupees?'
                      : early
                        ? `Looks like ${formatPeriod(early.period)}'s money`
                        : 'Moved between my accounts?'
                  }
                  subtitle={
                    conversion
                      ? 'Record what arrived — the rate is what the bank gave you'
                      : early
                        ? `You moved ${formatMoney(early.previous.amountMinor)} here on ${early.previous.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} for ${formatPeriod(early.previous.period)} — this is almost the same`
                        : isCredit
                          ? "Not income — and it can count as next month's funding"
                          : 'Not spending — money still yours, in another account'
                  }
                  cta={conversion ? 'Yes, converted' : 'Yes, a move'}
                />
              ) : null,
              !cardPayment && !walletMode ? (
                /*
                  Phrased as the QUESTION the user is answering, not as the
                  feature's name. "Split across lines" is the app's word for the
                  mechanism; the question describes their receipt instead — which
                  they are holding — and the answer is a plain yes or no.
                */
                <QuestionRow
                  icon="git-branch-outline"
                  hue={QUESTION_HUES.split}
                  onPress={startSplit}
                  accessibilityLabel="Was this payment for more than one category? Split it."
                  title="More than one category?"
                  subtitle="e.g. groceries and pet food in one shop"
                  cta="Yes, split it"
                />
              ) : null,
              !cardPayment &&
              offersLoanAction(parsed.kind, parseEnabled(state.miniApps).has('buddyloans')) ? (
                <QuestionRow
                  /* The direction is already seeded from the message when the draft
                     is built — see `useLoanDraft` above — so opening is all this does. */
                  icon="people-outline"
                  hue={QUESTION_HUES.loan}
                  onPress={() => setLoanOpen(true)}
                  accessibilityLabel={
                    repaySuggestion
                      ? `${repayPrompt}? Record it as a loan repayment.`
                      : isCredit
                        ? 'Is someone paying you back? Record it as a loan.'
                        : 'Did you lend this to someone? Record it as a loan.'
                  }
                  title={
                    repaySuggestion
                      ? `${repayPrompt}?`
                      : isCredit
                        ? 'Someone paying you back?'
                        : 'Lent this to someone?'
                  }
                  subtitle={
                    repaySuggestion
                      ? `Matches the ${formatMoney(repaySuggestion.owedMinor)} open in Buddy loans`
                      : isCredit
                        ? 'Money coming back is not income'
                        : 'Money coming back is not spending'
                  }
                  cta={repaySuggestion ? 'Yes, paid back' : isCredit ? 'Yes, paid back' : 'Yes, a loan'}
                />
              ) : null,
            ]}
          </QuestionRows>
        )}

        {/*
          What other users settled on for this merchant, when the crowd offers
          more than the one answer already shown above. Placed between the
          detected card and the full picker because that is the order of effort:
          confirm the guess, else take a near-miss, else hunt the whole board.
        */}
        {!cardPayment && !walletMode && alternativeSuggestions.length > 0 ? (
          <CommunitySuggestions
            suggestions={alternativeSuggestions}
            onPick={(suggestion) => pickSuggestedHint(suggestion.hint)}
          />
        ) : null}

        {/* Remap: the category grid over every eligible bill. Hidden behind the
            confirm card until the user says the guess was wrong. */}
        {picking && !walletMode ? (
        <View style={{ gap: space.sm }}>
          <Label>
            {draft.confidence === 'unknown'
              ? 'Which bill is this? (we’ll remember)'
              : 'Log against which bill?'}
          </Label>

          {draft.confidence === 'unknown' ? (
            <Text variant="caption" tone="muted">
              We don’t recognise “{parsed.merchant || 'this merchant'}” yet. Pick the right bill once
              and we’ll detect it automatically next time.
            </Text>
          ) : null}

          {createBelowVehicle ? null : createOffer}

          {destinations.length === 0 ? (
            /*
             * A dead end until now: the picker only lists bills that already
             * exist, so a board with none for this direction (income vs
             * expense) showed "add one first" and no way to do it. The button
             * closes this modal and opens the category editor, which is where
             * bills are created.
             */
            <Surface style={{ gap: space.md }}>
              <Text variant="small" tone="muted">
                {createTarget
                  ? 'Or build a different line from scratch.'
                  : 'No bills on your board yet, so there is nowhere to log this.'}
              </Text>
              <Button
                label="Create one"
                icon="add"
                variant="secondary"
                onPress={() => {
                  closeModal();
                  router.push('/category/new');
                }}
              />
            </Surface>
          ) : (
            // The same grid the manual "new transaction" screen uses: categories
            // as tiles that open into their bills. Recognising a tile beats
            // recalling a name into a search box, and it keeps the keyboard off
            // screen — which matters here, where the amount field above is the
            // only thing that should summon it.
            <CategoryGridPicker
              categories={gridCategories}
              destinations={destinations}
              selectedId={subcategoryId || null}
              onSelect={setSubcategoryId}
              // Matches the manual entry screen, so the grid offers the same
              // escape hatch wherever it appears: the bill you need may not
              // exist yet, and the draft should not have to be abandoned to
              // create it.
              extraTile={{
                label: 'Manage',
                icon: 'options-outline',
                selected: false,
                onPress: () => setManageOpen(true),
              }}
            />
          )}
        </View>
        ) : null}

        {/* Follows the category, split or picker: which vehicle depends on what
            the payment was filed as. */}
        {askVehicle ? <FuelChargeFields form={fuelForm} amountMinor={fuelAmountMinor} date={date} /> : null}

        {picking && !walletMode && createBelowVehicle ? createOffer : null}

        {/* Which property this bill was for. Renders nothing unless the user
            keeps more than one house AND this line is house-scoped, so the
            single-home case never sees it — see components/HousePicker. */}
        {billNumber ? (
          /* A bill names its own account: show it by the user's name for it,
             with its house — one tap to name or change either. */
          <BillAccountRow
            label={billAccount ? billAccountLabel(billAccount) : `${parsed.merchant || 'Bill'} ${accountTail(billNumber)}`}
            house={state.houses.find((h) => h.id === effectiveHouseId)?.name ?? null}
            named={billAccount !== null}
            onPress={() => setBillAccountOpen(true)}
          />
        ) : (
          <HousePicker
            houses={state.houses}
            houseScoped={houseScoped}
            selectedHouseId={effectiveHouseId}
            onSelect={setHouseChoice}
          />
        )}

        {/* The only escape here: deleting is offered by the × on the dashboard
            card, so repeating it in this modal would be two controls for one
            action. */}
        {/*
          Offered on TRANSFERS only, and only with the add-on switched on: a
          supermarket purchase is not a loan, and putting this on every message
          would be noise on the ninety-nine that are spending.

          Shaped as the QUESTION card the split action uses, not a button.
          "This was a loan" was a statement the user had to recognise as
          relevant; both of these ask about the thing they actually did — money
          handed to a person — and the answer is a plain yes. The two live
          side by side, so they read as the same kind of prompt.
        */}

        <Button
          label="Mark as already logged"
          icon="checkmark-done-outline"
          variant="ghost"
          onPress={markAlreadyLogged}
        />

      {/*
        Who the money went to, and when it is due back.

        NOT `asRoute`: this is nested inside the review sheet, which IS the
        route modal, so it needs its own presentation. Mutually exclusive with
        the other nested sheets here — two native pageSheets mounted at once is
        the stacking failure that made a sheet silently never appear.
      */}
      {billAccountOpen && billNumber ? (
        <BillAccountSheet
          visible
          accountNumber={billNumber}
          biller={parsed.merchant || null}
          lineName={targetLine?.name ?? null}
          onClose={() => setBillAccountOpen(false)}
          onSaved={(houseId) => setHouseChoice(houseId)}
        />
      ) : null}
      {moveOpen && ownLeg ? (
        <TransferSheet
          visible
          onClose={() => setMoveOpen(false)}
          at={moveAt}
          askFunding={isCredit || conversion}
          {...(isCredit
            ? { toCardId: ownLeg.account.id, toLeg: ownLeg.leg === 'foreign' ? ('foreign' as const) : null, amountMinor: parsed.amountMinor }
            : conversion
              ? { fromCardId: ownLeg.account.id, fromLeg: 'foreign' as const, toCardId: ownLeg.account.id, sentMinor: parsed.amountMinor, amountMinor: draft.amountMinor }
              : {
                  fromCardId: ownLeg.account.id,
                  toCardId: state.cards.find((c) => !c.isCard && !c.archivedAt && c.id !== ownLeg.account.id)?.id ?? null,
                  amountMinor: parsed.amountMinor,
                })}
          onSaved={() => {
            state.resolveDraftAsMove(draft.id);
            closeModal();
          }}
        />
      ) : null}
      {loanOpen && !manageOpen && pickingPartKey === null && !moveOpen ? (
        <BottomSheet
          visible
          onClose={() => setLoanOpen(false)}
          title={isRepayment ? 'Record as a repayment' : 'Record as a loan'}
          eyebrow={formatMoney(amountMinor)}
          icon="people-outline"
          iconColor={colors.accent}
          scroll
          footer={
            <GradientButton
              label={isRepayment ? 'Save repayment' : 'Save loan'}
              icon="checkmark"
              onPress={saveAsLoan}
              disabled={!loanCanSave}
            />
          }
        >
          {/*
            The SAME form the add-on's "New loan" sheet uses.

            Two screens record a loan, and when each owned its form they drifted
            — this one asked three questions with a different direction control
            and no method, note or photo. The amount is hidden because the bank
            already stated it, and editing it would let the record disagree with
            the statement line it came from.
          */}
          <LoanFields
            draft={loanDraft}
            hideAmount
            hideMethod
            intro={
              isRepayment
                ? isCredit
                  ? 'Money coming back on a loan you gave is not income.'
                  : 'Paying back a loan you took is settling a debt, not new spending.'
                : 'This is money coming back, so it is not logged as spending.'
            }
            repayMode={isRepayment}
            notice={
              isRepayment ? (
                <View
                  style={{
                    padding: space.md,
                    borderRadius: radius.md,
                    backgroundColor: repayError ? colors.dangerSoft : colors.completedSoft,
                    gap: 2,
                  }}
                >
                  <Text
                    variant="small"
                    color={repayError ? colors.danger : colors.completed}
                    style={{ fontWeight: '700' }}
                  >
                    {repayError ??
                      (loanDraft.direction === 'borrowed'
                        ? `Pays back ${repayOpen[0].personName}`
                        : `${repayOpen[0].personName} paying you back`)}
                  </Text>
                  {!repayError ? (
                    <Text variant="caption" tone="secondary">
                      {amountMinor === repayOwed
                        ? `Settles the ${formatMoney(repayOwed)} that was open in full.`
                        : `${formatMoney(repayOwed - amountMinor)} stays open after this.`}
                    </Text>
                  ) : null}
                </View>
              ) : null
            }
          />
        </BottomSheet>
      ) : null}

      {/*
        The grid's "Manage" tile, as a PICKER as well as an editor.

        The tile used to open the sheet purely to build a missing line, and the
        user then had to find that line again in the grid behind it — two
        separate hunts for one decision. Now the sheet reports the line it was
        left on: whichever bill is ticked (or was just created) becomes this
        draft's destination when "Save selection" is pressed, and the picker
        below shows it selected.
      */}
      <ManagePlanSheet
        visible={manageOpen}
        onClose={() => setManageOpen(false)}
        selectedLineId={subcategoryId || suggested?.id || null}
        onSelectLine={(lineId) => {
          setSubcategoryId(lineId);
          /*
           * Stay in picking mode, deliberately.
           *
           * Collapsing back to the confirm card would show — and "Yes, that's
           * right" would then log — the ORIGINAL suggestion, since that card is
           * built from `draft.subcategoryId` rather than from the choice made
           * here. Leaving the grid open shows the line the user just picked as
           * the selected tile, and the footer's "Log it" commits that one.
           */
          setPicking(true);
          setManageOpen(false);
        }}
      />

      {/*
        Choosing the line for ONE part of a split.

        The same category grid the whole screen uses, in its own sheet — so a
        part is picked exactly the way an unsplit message's line is picked, and
        the two cannot end up feeling like different controls. Keyed by part so
        the selection lands on the row that opened it.
      */}
      <BottomSheet
        visible={pickingPartKey !== null}
        onClose={() => setPickingPartKey(null)}
        title="Which line?"
        icon="git-branch-outline"
        iconColor={colors.accent}
        scroll
      >
        <CategoryGridPicker
          categories={gridCategories}
          destinations={destinations}
          selectedId={
            splitParts.find((part) => part.key === pickingPartKey)?.subcategoryId ?? null
          }
          onSelect={(destinationId) => {
            setSplitParts((current) =>
              current.map((part) =>
                part.key === pickingPartKey ? { ...part, subcategoryId: destinationId } : part,
              ),
            );
            setPickingPartKey(null);
          }}
        />
      </BottomSheet>
    </BottomSheet>
  );
}

/**
 * One line of a statement's arithmetic — a label and its figure.
 *
 * `strong` marks the payable total, which is the row the user is being asked to
 * accept; the components above it are context. Weight rather than colour, so
 * the emphasis survives greyscale.
 */
function StatementRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <Row justify="space-between" align="center">
      <Text variant={strong ? 'bodyStrong' : 'caption'} tone={strong ? undefined : 'muted'}>
        {label}
      </Text>
      <Text variant={strong ? 'bodyStrong' : 'caption'} tone={strong ? undefined : 'secondary'}>
        {value}
      </Text>
    </Row>
  );
}

/**
 * The offer to create the line this hint points at — the way out of a detected
 * message with nowhere to go.
 *
 * Presented as a proposal the user accepts rather than something the app did on
 * its own: the group and line are named up front, and whether the group is one
 * they already have is stated, because that is the difference between filing
 * into their board and changing its shape.
 */
function CreateLineOption({
  categoryName,
  lineName,
  icon,
  existingGroup,
  disabled,
  onPress,
}: {
  categoryName: string;
  lineName: string;
  icon: keyof typeof Ionicons.glyphMap;
  existingGroup: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();

  return (
    <View
      style={{
        gap: space.md,
        padding: space.lg,
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderStyle: 'dashed',
        borderColor: colors.accent,
        backgroundColor: colors.accentSoft,
      }}
    >
      <Row gap={6}>
        <Ionicons name="add-circle-outline" size={14} color={colors.accent} />
        <Text variant="caption" color={colors.accent} style={{ fontWeight: '800' }}>
          NOTHING ON YOUR BOARD FOR THIS YET
        </Text>
      </Row>

      <Row gap={space.md}>
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
          }}
        >
          <Ionicons name={icon} size={21} color={colors.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {lineName}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {existingGroup ? `Into your ${categoryName}` : `New group · ${categoryName}`}
          </Text>
        </View>
      </Row>

      <Button
        label={`Create "${lineName}" and log it`}
        icon="add"
        variant="secondary"
        disabled={disabled}
        onPress={onPress}
      />
    </View>
  );
}

/**
 * The ATM answer: the cash went into the wallet, nothing was spent yet.
 *
 * Styled as the recognised card so it reads as THE answer, not one of two —
 * the old blue "Put it in…" banner sat above a green "Cash / pocket money"
 * guess and the user could not tell which to follow.
 */
function CashWalletCard({ walletName, fromLabel }: { walletName: string; fromLabel: string }) {
  const { colors, radius, space } = useTheme();
  const tint = colors.completed;
  return (
    <View
      style={{
        gap: space.md,
        padding: space.lg,
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: tint,
        backgroundColor: colors.completedSoft,
      }}
    >
      <Row gap={6}>
        <Ionicons name="sparkles" size={14} color={tint} />
        <Text variant="caption" color={tint} style={{ fontWeight: '800' }}>
          CASH WITHDRAWAL — KEEP IT IN YOUR WALLET
        </Text>
      </Row>
      <Row gap={space.md}>
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
          }}
        >
          <Ionicons name="wallet-outline" size={21} color={tint} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {walletName}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {fromLabel ? `From ${fromLabel} → ${walletName}` : `Bank → ${walletName}`}
          </Text>
        </View>
      </Row>
      <Text variant="caption" tone="secondary">
        Not spending yet. When you buy something with this cash, add it as paid from {walletName}.
      </Text>
    </View>
  );
}

/**
 * The "we think this is X" card — the confident half of the review flow.
 *
 * An `exact` match means a learned rule fired on this precise merchant, so it
 * is presented as recognition ("we've seen this before") rather than a guess;
 * `likely` is honestly labelled as a suggestion. The distinction matters
 * because it tells the user how much to trust the one-tap confirm below.
 */
function DetectedCategoryCard({
  confidence,
  kind = 'category',
  name,
  categoryName,
  icon,
  onManage,
  because = [],
}: {
  confidence: 'exact' | 'likely' | 'unknown';
  kind?: 'category' | 'cardPayment';
  name: string;
  categoryName: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** Opens the manage-plan sheet. Omitted renders no button. */
  onManage?: () => void;
  /** The words in the message that drove this guess. */
  because?: readonly string[];
}) {
  const { colors, radius, space } = useTheme();
  const isExact = confidence === 'exact';
  const tint = isExact ? colors.completed : colors.accent;

  return (
    <View
      style={{
        gap: space.md,
        padding: space.lg,
        borderRadius: radius.lg,
        borderWidth: 1.5,
        borderColor: tint,
        backgroundColor: isExact ? colors.completedSoft : colors.accentSoft,
      }}
    >
      <Row gap={6}>
        <Ionicons name={isExact ? 'sparkles' : 'bulb-outline'} size={14} color={tint} />
        <Text variant="caption" color={tint} style={{ fontWeight: '800' }}>
          {kind === 'cardPayment'
            ? isExact
              ? 'RECOGNISED CARD PAYMENT'
              : 'SUGGESTED CARD PAYMENT'
            : isExact
              ? 'RECOGNISED — YOU CONFIRMED THIS BEFORE'
              : 'SUGGESTED CATEGORY'}
        </Text>
      </Row>

      <Row gap={space.md}>
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
          }}
        >
          <Ionicons name={icon} size={21} color={tint} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {name}
          </Text>
          {categoryName ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {categoryName}
            </Text>
          ) : null}
        </View>

        {/*
          Manage, reachable from the CONFIDENT path too.
          
          It previously lived only on the category grid, which appears when
          nothing was detected — so a user who wanted to rename the matched line,
          set its budget, or add a related one had to tap "Wrong category" first
          and pretend the suggestion was wrong.
        */}
        {onManage ? (
          <Pressable
            onPress={onManage}
            accessibilityRole="button"
            accessibilityLabel="Manage categories"
            hitSlop={10}
            style={({ pressed }) => ({
              opacity: pressed ? 0.6 : 1,
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.surface,
            })}
          >
            <Ionicons name="options-outline" size={16} color={tint} />
          </Pressable>
        ) : null}
      </Row>

    </View>
  );
}

/**
 * What other users settled on for this merchant.
 *
 * Shown only as ALTERNATIVES — the leading answer is already presented above as
 * the detected category, so repeating it here would make one conclusion look
 * like two independent ones.
 *
 * Confidence is stated as a plain percentage rather than a bar or a star
 * rating: this is a number the user is being asked to judge a suggestion by, and
 * an honest "62%" invites the scepticism a row of four filled stars does not.
 * The count of contributing users is deliberately absent — it would read as
 * authority ("500 people say…") when what matters is the share who agreed.
 */
function CommunitySuggestions({
  suggestions,
  onPick,
}: {
  suggestions: CatalogSuggestion[];
  onPick: (suggestion: CatalogSuggestion) => void;
}) {
  const { colors, radius, space } = useTheme();

  return (
    <View style={{ gap: space.sm }}>
      <Row gap={6}>
        <Ionicons name="people-outline" size={13} color={colors.inkSecondary} />
        <Label>OTHER USERS FILED THIS AS</Label>
      </Row>

      <View style={{ gap: space.sm }}>
        {suggestions.map((suggestion) => {
          const meta = HINT_META[suggestion.hint];
          return (
            <Pressable
              key={suggestion.hint}
              onPress={() => onPick(suggestion)}
              accessibilityRole="button"
              accessibilityLabel={`${meta.label}, ${Math.round(suggestion.confidence * 100)} percent of users`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                padding: space.md,
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: colors.hairline,
                backgroundColor: colors.surface,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: radius.md,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.surfaceSunken,
                }}
              >
                <Ionicons
                  name={meta.icon as keyof typeof Ionicons.glyphMap}
                  size={17}
                  color={colors.inkSecondary}
                />
              </View>

              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong">{meta.label}</Text>
                <Text variant="caption" tone="muted">
                  {suggestion.reason === 'sender'
                    ? 'Based on this bank’s other alerts'
                    : suggestion.reason === 'merchant-amount'
                      ? 'Matches this shop and amount'
                      : 'Matches this shop'}
                </Text>
              </View>

              <Text variant="caption" tone="muted" style={{ fontWeight: '700' }}>
                {Math.round(suggestion.confidence * 100)}%
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A bill's account on the review screen: its name, its house, "Change". */
function BillAccountRow({
  label,
  house,
  named,
  onPress,
}: {
  label: string;
  house: string | null;
  named: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space, mode } = useTheme();
  const hue = '#0D9488';
  return (
    <View style={{ gap: space.sm }}>
      <Label>WHICH HOUSE</Label>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}${house ? `, for ${house}` : ''}. ${named ? 'Change' : 'Name it and pick its house'}.`}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          padding: space.md,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.hairline,
          backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
        })}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: radius.md,
            backgroundColor: washFor(hue, mode),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="home-outline" size={18} color={readableOn(hue, washFor(hue, mode), 3)} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="small" style={{ fontWeight: '700' }} numberOfLines={1}>
            {named && house ? house : named ? label : 'Which house is this bill for?'}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {named ? (house ? label : 'Not a house bill') : `${label} — name it once, Dayly remembers`}
          </Text>
        </View>
        <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
          {named ? 'Change' : 'Set'}
        </Text>
        <Ionicons name="chevron-forward" size={13} color={colors.accent} />
      </Pressable>
    </View>
  );
}

/** Category hues for the question tiles — each answer gets its own colour. */
const QUESTION_HUES = { split: '#7C3AED', loan: '#0D9488' } as const;

/**
 * The yes/no questions under the detection — a move between my accounts, a
 * split, a loan — as one card of rows under a "Was it something else?" label.
 * They are alternatives to each other, so they sit together and read as a
 * choice rather than three unrelated prompts scattered down the sheet.
 */
function QuestionRows({ children }: { children: React.ReactNode[] }) {
  const { colors, radius, space, shadow } = useTheme();
  const rows = children.filter(Boolean);
  if (rows.length === 0) return null;

  return (
    <View style={{ gap: space.sm }}>
      <Label>Was it something else?</Label>
      <View
        style={{
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
          overflow: 'hidden',
          ...shadow.card,
        }}
      >
        {rows.map((row, index) => (
          <React.Fragment key={index}>
            {index > 0 ? (
              <View
                style={{
                  height: 1,
                  backgroundColor: colors.hairline,
                  // Inset past the icon tile, iOS-list style.
                  marginLeft: space.md + 36 + space.md,
                }}
              />
            ) : null}
            {row}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

/** One question: soft icon tile, the question and its hint, a pill answer. */
function QuestionRow({
  icon,
  hue,
  title,
  subtitle,
  cta,
  onPress,
  accessibilityLabel,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  hue: string;
  title: string;
  subtitle: string;
  cta: string;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const { colors, radius, space, mode } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        paddingHorizontal: space.md,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: radius.md,
          backgroundColor: washFor(hue, mode),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={18} color={readableOn(hue, washFor(hue, mode), 3)} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="small" style={{ fontWeight: '700' }}>
          {title}
        </Text>
        <Text variant="caption" tone="muted">
          {subtitle}
        </Text>
      </View>
      <Row
        gap={2}
        align="center"
        style={{
          backgroundColor: colors.accentSoft,
          borderRadius: radius.pill,
          paddingVertical: 6,
          paddingLeft: space.md,
          paddingRight: space.sm,
        }}
      >
        <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
          {cta}
        </Text>
        <Ionicons name="chevron-forward" size={13} color={colors.accentInk} />
      </Row>
    </Pressable>
  );
}
