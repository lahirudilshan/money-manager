import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { AccountPickerSheet } from '~/features/accounts/components/AccountPicker';
import { Field, FrequencyPicker, IconPicker, NameWithIconField, ClearTextButton } from '~/shared/components/forms';
import { BottomSheet, Button, Divider, FundingBar, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { DayPicker } from '~/features/budget/components/DayPicker';
import { ForeignEstimateNote, LineCurrencyChoice, useForeignEstimate } from '~/features/budget/components/ForeignAmount';
import { isForeignLine } from '~/features/budget/logic/foreignPlan';
import { DueDateCalendar } from '~/features/budget/components/DueDateCalendar';
import { ImageUploader } from '~/shared/components/ImageUploader';
import { formatAmountInput, formatMoney, parseAmount } from '~/shared/lib/money';
import { SplitEditor } from '~/features/budget/components/SplitEditor';
import { CategoryGridPicker } from '~/features/budget/components/CategoryGridPicker';
import { toSavedParts, validateSplit, type SplitPart } from '~/features/budget/logic/splits';
import { fuelEntryRepo, transactionRepo, transactionSplitRepo } from '~/db/repositories';
import { FuelChargeFields, useFuelDraft } from '~/features/fuel/components/FuelChargeFields';
import { fuelShare, isFuelLine, namesFuel } from '~/features/fuel/logic/fuelCharge';
import type { FuelChoice } from '~/features/fuel/services/fuelCharges';
import { parseEnabled } from '~/shared/lib/miniApps';
import {
  dueDateFor,
  formatPeriod,
  isFlexibleDueDay,
  periodKey,
  resolveCardId,
  type SubcategoryStatus,
} from '~/features/budget/logic/planning';
import {
  supportsSavingPlan,
  isOngoing,
  type SubcategoryFrequency,
  type House,
  type Transaction,
} from '../../src/db/schema';
import { accountLabel, accountName, resolveBrand } from '~/shared/data/banks';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import {
  savingPlanDraftFrom,
  SavingPlanFields,
  SavingPlanProgressCard,
  toSavingPlanPatch,
  type SavingPlanDraft,
} from '~/features/budget/components/SavingPlanFields';
import {
  selectMonthlyHistory,
  selectSavingPlans,
  selectTransactionEntries,
  useAppStore,
  type TransactionEntry,
} from '../../src/store/useAppStore';
import { withForeignAmount } from '~/features/accounts/logic/balanceCheckpoints';
import { SpendHistoryChart } from '~/features/budget/components/SpendHistoryChart';
import { CategoryHistory } from '~/features/budget/components/CategoryHistory';
import { InterestTaxCard } from '~/features/budget/components/InterestTaxCard';
import { isInterestLine } from '~/features/budget/logic/interestTax';
import {
  billAccumulatesPerHouse,
  budgetedSpendMinor,
  houseForLine,
  totalsByHouse,
} from '~/features/budget/logic/houses';
import { statusStyle } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Edit one subcategory: its plan, its actual cost, and its status this month. */
export default function SubcategoryScreen() {
  const { colors, space, radius } = useTheme();
  const router = useRouter();
  const closeModal = useModalClose();
  const { id, txn: openTxnId } = useLocalSearchParams<{ id: string; txn?: string }>();
  const state = useAppStore();

  const subcategory = useMemo(
    () => state.subcategories.find((s) => s.id === id),
    [state.subcategories, id],
  );
  const stateRow = id ? state.states.get(id) : undefined;
  const category = useMemo(
    () => state.categories.find((c) => c.id === subcategory?.categoryId),
    [state.categories, subcategory?.categoryId],
  );
  /**
   * The funding account, as an UNSAVED edit like every other field here.
   *
   * `undefined` means "not touched" — which is distinct from `null`, the
   * explicit choice to inherit the category's default. Collapsing the two would
   * make opening the screen and pressing Save silently detach a line from the
   * account it was already using.
   */
  const [cardId, setCardId] = useState<string | null | undefined>(undefined);

  /*
   * Reads the PENDING choice when there is one, so the row updates as soon as
   * the picker closes rather than only after Save — the same live-preview
   * behaviour every other field on this screen has.
   */
  const fundingCard = useMemo(() => {
    const chosen = cardId === undefined ? subcategory?.cardId : cardId;
    return state.cards.find((c) => c.id === resolveCardId(chosen, category?.cardId));
  }, [state.cards, cardId, subcategory?.cardId, category?.cardId]);
  const creditCards = useMemo(() => state.cards.filter((c) => c.isCard), [state.cards]);
  const paysCard = creditCards.find((c) => c.id === subcategory?.paysCardId);

  // Progress comes from the shared selector so the figure matches everywhere.
  const savedMinor = useMemo(() => {
    if (!id) return 0;
    return (
      selectSavingPlans(state).find((p) => p.subcategory.id === id)?.progress.savedMinor ?? 0
    );
  }, [state, id]);

  const [name, setName] = useState(subcategory?.name ?? '');
  /*
   * The line's own icon, editable like its name.
   *
   * A bill is identified on the board and in every picker by this glyph, and it
   * arrives from the catalog — so a line the user renamed ("Netflix" → "Kids'
   * swimming") kept an icon that no longer said anything about it, with no way
   * to correct it short of deleting the line. Categories have had a picker all
   * along; there is no reason a bill should not.
   */
  const [icon, setIcon] = useState<keyof typeof Ionicons.glyphMap>(
    (subcategory?.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline',
  );
  // Seeded through `formatAmountInput` so an existing amount opens grouped —
  // the field formats as you type, and a stored value that only gained its
  // separators after the first keystroke would look like a different control.
  // A line set in another currency ("Salary, USD 2,500") is edited in THAT
  // currency; its home figure is an estimate that follows the rate.
  const savedForeign = subcategory && isForeignLine(subcategory) ? subcategory : null;
  const [planned, setPlanned] = useState(
    subcategory
      ? formatAmountInput(String((savedForeign ? savedForeign.foreignAmountMinor : subcategory.plannedMinor) / 100))
      : '',
  );
  const [lineCurrency, setLineCurrency] = useState(
    savedForeign ? savedForeign.foreignCurrency.toUpperCase() : state.currency || 'LKR',
  );
  const foreignPlan = useForeignEstimate(lineCurrency, fundingCard?.id ?? null, parseAmount(planned) ?? 0);
  const [note, setNote] = useState(stateRow?.note ?? '');
  /*
   * What a DATED bill actually cost, as one figure.
   *
   * Right shape for a line paid once a month: there is a single amount, so a
   * list of entries would be a list of one. Ongoing lines use the entry list
   * instead, which is where several charges a month belong.
   */
  const [actual, setActual] = useState(
    stateRow?.actualMinor != null ? formatAmountInput(String(stateRow.actualMinor / 100)) : '',
  );
  /*
   * The slip for a DATED bill's payment, stored on the month.
   *
   * Ongoing lines attach theirs per ENTRY, beside the amount it is evidence
   * for. A dated bill has no entries, so its receipt belongs to the month — the
   * same place its actual and note already live.
   */
  const [imageUri, setImageUri] = useState<string | null>(stateRow?.imageUri ?? null);
  const [frequency, setFrequency] = useState<SubcategoryFrequency>(
    subcategory?.frequency ?? 'monthly',
  );
  // Which month a one-time cost belongs to. Defaults to the stored anchor, or
  // the line's creation month for rows written before that field existed.
  const [oncePeriod, setOncePeriod] = useState(
    subcategory?.onceInPeriod ?? (subcategory ? periodKey(subcategory.createdAt) : ''),
  );
  const [parentId, setParentId] = useState(subcategory?.categoryId ?? '');
  /**
   * WHICH DAY this bill falls due.
   *
   * `null` means "follow the category", which is the state most lines are in
   * and the one that must stay reachable — a bill pinned to a day of its own
   * silently stops tracking a category-wide change. The screen showed this day
   * on a calendar but gave no way to alter it, so a bill that moved from the
   * 5th to the 25th could only be fixed by deleting and re-adding it.
   */
  const [dueDay, setDueDay] = useState<number | null>(subcategory?.dueDay ?? null);
  const [accountPickerOpen, setAccountPickerOpen] = useState(false);
  const [paysCardPickerOpen, setPaysCardPickerOpen] = useState(false);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState('');
  const [plan, setPlan] = useState<SavingPlanDraft>(() =>
    savingPlanDraftFrom({
      planTargetMinor: subcategory?.planTargetMinor,
      planDueDate: subcategory?.planDueDate,
    }),
  );
  /**
   * Paid/pending as an UNSAVED edit, like every other field on this screen.
   *
   * It used to write straight through to the database on tap, which meant the
   * one control that mattered most ignored both the Save button and the act of
   * backing out — the change was already committed. Holding it here makes the
   * whole sheet behave consistently: nothing is written until Save.
   */
  const [status, setStatus] = useState<SubcategoryStatus>(
    (stateRow?.status as SubcategoryStatus) ?? 'pending',
  );
  /** The entry being edited in the inline sheet, or null when none is open. */
  // `?txn=` (e.g. from Fuel's to-complete list) opens that entry straight away.
  const [editingTxn, setEditingTxn] = useState<Transaction | null>(() =>
    openTxnId ? transactionRepo.byId(openTxnId) : null,
  );

  // Ongoing lines behave differently: they hold a list of individual
  // transactions, have no single planned/actual amount, and are never marked
  // paid as a whole — so several fields below are hidden for them.
  const ongoing = isOngoing(frequency);
  /** An income line reads in income words: received, paid into, arrives. */
  const isIncome = subcategory?.type === 'income';

  /*
   * A house-scoped bill on a multi-house board keeps ENTRIES, like an ongoing
   * line, because the same bill is paid for more than one property in a month
   * (see `billAccumulatesPerHouse`). Those entries existed but were invisible:
   * the list below rendered for ongoing lines only, so four real payments sat
   * in the database with nothing on screen showing them.
   */
  const accumulates =
    ongoing || billAccumulatesPerHouse(state.houses, subcategory?.houseScoped ?? false);
  /**
   * Whether a saving plan is currently driving this line's monthly amount.
   *
   * When it is, `plannedMinor` is derived from the plan (see the save handler)
   * and the "Plan amount" field is hidden — a box whose value is discarded on
   * save is worse than no box.
   */
  const savingPlanActive = supportsSavingPlan(frequency) && plan.enabled;
  /**
   * The day this line actually falls due: its own when pinned, otherwise its
   * category's, otherwise the 1st. Derived once so the calendar, the picker and
   * the overdue test can never disagree about which day they are describing.
   */
  const effectiveDueDay = dueDay ?? category?.dueDay ?? 1;

  /**
   * The loan this line is the installment for, when it is one.
   *
   * A loan-linked line is not freely editable: its name and its amount are
   * DERIVED from the loan's principal, rate and term (see `updateLoan`), so
   * typing a different figure here would be overwritten the next time the loan
   * was touched — and in the meantime the plan would fund an installment the
   * lender is not charging. The screen says so and points at the loan instead
   * of silently accepting an edit it cannot keep.
   */
  const linkedLoan = subcategory?.loanId
    ? state.loans.find((entry) => entry.id === subcategory.loanId)
    : undefined;
  /*
   * Read ABOVE the "not found" guard, not below it.
   *
   * Deleting this subcategory flips that guard on, and a `useMemo` sitting
   * after it would then not run — React counts fewer hooks than the previous
   * render and throws, which crashed the app on every subcategory delete. Every
   * hook on this screen has to be unconditional for that reason.
   */
  // Loaded for EVERY line, not just ongoing ones. An ongoing line accumulates
  // many entries; a dated bill holds exactly one — the payment itself — and
  // recording it is what marks the bill paid.
  const transactions = useMemo(
    () => (id ? selectTransactionEntries(state, id) : []),
    [state, id],
  );

  /*
   * Month-by-month history for the chart at the bottom.
   *
   * Keyed on the whole store rather than just the id so it re-reads after a
   * write — logging or deleting an entry changes this month's bar, and a stale
   * chart beside a fresh figure is worse than no chart.
   */
  const history = useMemo(() => (id ? selectMonthlyHistory(id) : []), [state, id]);
  const [showPayments, setShowPayments] = useState(false);
  const paymentCount = useMemo(
    () => (id ? (state.history?.transactions ?? []).filter((t) => t.subcategoryId === id).length : 0),
    [state.history, id],
  );

  /*
   * The budget is judged against the user's OWN house, not the combined total.
   *
   * A budget is set for the home you live in. Once the same line also pays a
   * parents' bill, comparing it to the total reads as overspending that is not
   * yours — 9,100 against an 8,000 budget became "3,900 over" once a 2,800
   * Weligama bill joined it. The total still shows; only the verdict narrows.
   *
   * Sits ABOVE the `!subcategory` guard, with every other hook.
   *
   * Deleting this line re-renders the screen with `subcategory` gone, so a
   * hook below the guard is skipped on exactly that render — React counted it
   * on the previous one and throws "Rendered fewer hooks than expected",
   * turning every delete into a red screen. It already tolerates a missing
   * line, so running it unconditionally costs nothing.
   */
  const budgetedMinor = useMemo(
    () =>
      budgetedSpendMinor(
        transactions.map((entry) => ({
          houseId: entry.txn.houseId ?? null,
          amountMinor: entry.shareMinor,
        })),
        state.houses,
        subcategory?.houseScoped ?? false,
      ),
    [transactions, state.houses, subcategory],
  );

  if (!subcategory) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.canvas,
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.md,
        }}
      >
        <Text variant="heading">Not found</Text>
        <Button label="Go back" onPress={() => closeModal()} variant="ghost" />
      </View>
    );
  }

  // The repo already collapses legacy values, so this is pending/paid.
  const savedStatus: SubcategoryStatus = (stateRow?.status as SubcategoryStatus) ?? 'pending';

  // Each entry is charged this line's SHARE, not the payment's full amount, so
  // a split payment counts here exactly as it counts on the board.
  const ongoingTotal = transactions.reduce((sum, entry) => sum + entry.shareMinor, 0);
  // The budget these entries draw against, read from the field being edited so
  // the bar responds as the user types a new figure rather than after saving.
  const plannedMinor = parseAmount(planned) ?? 0;

  /** True when the budget covers only part of what this line paid out. */
  const budgetIsPartial = budgetedMinor !== ongoingTotal;

  /*
   * No rollup here. A payment for another property is FILED under that
   * property's own line when it is confirmed (see `confirmDraft`), so the
   * money genuinely lives there — adding tagged bills on top of a house line
   * would count the same payment twice.
   */
  const displayTotal = ongoingTotal;
  const budgetBasis = budgetedMinor;
  const overBudget = plannedMinor > 0 && budgetBasis > plannedMinor;

  function handleSave() {
    const trimmed = name.trim();
    if (!trimmed) return;

    // A saving plan only applies to yearly lines; its monthly set-aside is
    // derived from the plan and overrides the planned-amount field. On any
    // other frequency the plan is dropped (the store also clears stored plan
    // fields when frequency leaves yearly).
    const planPatch = frequency === 'yearly' ? toSavingPlanPatch(plan) : null;
    state.updateSubcategory(subcategory!.id, {
      name: trimmed,
      icon,
      // A spending-budget line keeps its planned amount too — that is the
      // monthly budget its entries are drawn against, not a bill to pay once.
      plannedMinor: planPatch
        ? planPatch.monthlyMinor
        : foreignPlan.foreign
          ? (foreignPlan.estimate ?? subcategory!.plannedMinor)
          : (parseAmount(planned) ?? 0),
      foreignAmountMinor: foreignPlan.foreign && !planPatch ? (parseAmount(planned) ?? null) : null,
      foreignCurrency: foreignPlan.foreign && !planPatch ? lineCurrency : null,
      frequency,
      // Only a one-time line carries a month anchor; any other frequency
      // recurs, so a stale anchor is cleared rather than left behind.
      onceInPeriod: frequency === 'one_time' ? oncePeriod : null,
      planTargetMinor: planPatch?.planTargetMinor ?? null,
      planDueDate: planPatch?.planDueDate ?? null,
      planStartDate: planPatch?.planStartDate ?? subcategory!.planStartDate ?? null,
      // Only when the user actually chose one — `undefined` means untouched, so
      // spreading nothing leaves the stored account exactly as it was.
      ...(cardId === undefined ? null : { cardId }),
      // Null is a real value here, not "unset": it puts the line back onto its
      // category's day rather than pinning it to one of its own.
      dueDay,
    });

    // Move to a different parent category if the user changed it.
    if (parentId && parentId !== subcategory!.categoryId) {
      state.changeSubcategoryParent(subcategory!.id, parentId);
    }

    /*
     * Per-month status, note and slip — dated bills only; an ongoing line is
     * never "paid" as a whole, so there is nothing to log here for it.
     *
     * The typed actual is the amount: one payment, one figure. An ongoing line
     * has no per-month actual at all — its spend is the sum of its entries.
     */
    if (!ongoing) {
      state.logTransaction(subcategory!.id, {
        status,
        actualMinor: actual.trim() === '' ? null : parseAmount(actual),
        note: note.trim() || null,
        imageUri,
      });
    }

    closeModal();
  }

  function confirmDelete() {
    Alert.alert(`Delete ${subcategory!.name}?`, 'This removes it from your plan. Payments already recorded on it stay in your account history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          state.deleteSubcategory(subcategory!.id);
          closeModal();
        },
      },
    ]);
  }

  const brand = fundingCard
    ? resolveBrand({ bankId: fundingCard.bankId, bankName: fundingCard.bankName })
    : undefined;
  /*
   * A recorded payment settles a dated bill — `billStatus`, the rule the board
   * and the category screen already use. Confirming the bank's SMS logs an
   * ENTRY rather than ticking the stored flag, so seeding this toggle from the
   * flag alone read "Not paid yet" on a bill the board showed as Paid.
   *
   * Derived, not written: if the entry later turns out to be a mistake,
   * deleting it un-settles the bill, where a stored tick would linger and be
   * charged at face value by the ledger.
   */
  const settledByEntry = !ongoing && status !== 'paid' && ongoingTotal > 0;
  const shownStatus: SubcategoryStatus = settledByEntry ? 'paid' : status;
  const style = statusStyle(shownStatus, colors);
  const paid = shownStatus === 'paid';

  // Save stays disabled until something actually changed. The plan compares
  // its *resolved* target/date, so editing an active plan counts as a change.
  const resolvedPlan = toSavingPlanPatch(plan);
  const planChanged =
    (resolvedPlan?.planTargetMinor ?? null) !== (subcategory.planTargetMinor ?? null) ||
    (resolvedPlan?.planDueDate?.getTime() ?? null) !==
      (subcategory.planDueDate?.getTime() ?? null);

  const isDirty =
    name.trim() !== subcategory.name ||
    /*
      Re-iconing a line is an edit like renaming it.

      The picker wrote to `icon` and `handleSave` already persisted it, but the
      field was missing from this list — so choosing a glyph left Save disabled
      and the only way to commit it was to also touch something else. The
      fallback matches the one the state is seeded with, so a line stored
      without an icon does not read as dirty the moment it opens.
    */
    icon !== ((subcategory.icon as keyof typeof Ionicons.glyphMap) ?? 'pricetag-outline') ||
    parentId !== subcategory.categoryId ||
    /*
      Only when the field is actually on screen.

      With a saving plan running the line the box is hidden and its value is
      discarded on save, so a `planned` string left over from before the plan
      was switched on would hold Save enabled forever — the comparison could
      never come true, because saving writes the plan's figure instead.
    */
    (savingPlanActive
      ? false
      : (parseAmount(planned) ?? 0) !== (savedForeign ? savedForeign.foreignAmountMinor : subcategory.plannedMinor)) ||
    lineCurrency !== (savedForeign ? savedForeign.foreignCurrency.toUpperCase() : state.currency || 'LKR') ||
    (actual.trim() === '' ? null : parseAmount(actual)) !== (stateRow?.actualMinor ?? null) ||
    imageUri !== (stateRow?.imageUri ?? null) ||
    note.trim() !== (stateRow?.note ?? '') ||
    // Ticking "paid" is an edit like any other — it enables Save and is only
    // written when Save is pressed.
    status !== savedStatus ||
    frequency !== subcategory.frequency ||
    // Changing only which month a one-time cost lands in is a real edit.
    (frequency === 'one_time' && oncePeriod !== subcategory.onceInPeriod) ||
    // Untouched (`undefined`) is not a change; picking the same account back is
    // not either, which is why this compares values rather than just testing
    // that the picker was opened.
    (cardId !== undefined && cardId !== (subcategory.cardId ?? null)) ||
    dueDay !== (subcategory.dueDay ?? null) ||
    planChanged;

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title={subcategory.name}
      eyebrow={category?.name}
      icon={icon}
      iconColor={category?.color ?? colors.accent}
      scroll
      footer={
        <GradientButton
          label="Save changes"
          icon="checkmark"
          onPress={handleSave}
          disabled={!name.trim() || !isDirty}
        />
      }
    >
        {/*
          Money and account — NOT the name.

          The sheet header directly above already carries this line's icon, its
          name and its category as the eyebrow. Repeating all three here meant
          the top of the screen said "Groceries / Home Expenses" twice in a row,
          pushing the figure the user opened the screen to see below the fold.
          The header is the identity; this card is the money.
        */}
        <Surface style={{ gap: space.md }}>
          {/* The cadence, which the header does not say. Monthly is the
              default and goes without saying. */}
          {subcategory.frequency !== 'monthly' ? (
            <Row gap={6}>
              <Ionicons name="repeat-outline" size={13} color={colors.inkMuted} />
              <Text variant="caption" tone="muted">
                {subcategory.frequency.replace('_', '-')}
              </Text>
            </Row>
          ) : null}

          {ongoing ? (
            /* A spending budget answers "how much of my budget is left", so it
               shows spend against the planned amount rather than a bare total.
               The bar is the fastest read; the figures underneath give the
               exact numbers. A line with no budget set yet just shows spend. */
            <View style={{ gap: space.sm }}>
              <Row justify="space-between" align="flex-end">
                <View>
                  <Text variant="small" tone="secondary">
                    {isIncome ? 'Received this month' : 'Spent this month'}
                  </Text>
                  <Text
                    variant="figureLarge"
                    color={overBudget && !isIncome ? colors.danger : isIncome ? colors.completed : colors.accent}
                  >
                    {formatMoney(displayTotal)}
                  </Text>
                </View>
                {plannedMinor > 0 ? (
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text variant="caption" tone="muted">
                      of {formatMoney(plannedMinor)}
                    </Text>
                    <Text
                      variant="small"
                      color={overBudget && !isIncome ? colors.danger : colors.completed}
                      style={{ fontWeight: '700' }}
                    >
                      {isIncome
                        ? overBudget
                          ? `${formatMoney(budgetBasis - plannedMinor)} more than expected`
                          : `${formatMoney(plannedMinor - budgetBasis)} still to come`
                        : overBudget
                          ? `${formatMoney(budgetBasis - plannedMinor)} over`
                          : `${formatMoney(plannedMinor - budgetBasis)} left`}
                    </Text>
                  </View>
                ) : null}
              </Row>

              {/* Say WHY the budget verdict uses a smaller figure than the
                  total above it. Without this the two look inconsistent. */}
              {budgetIsPartial && plannedMinor > 0 ? (
                <Text variant="caption" tone="muted">
                  Budget tracks your own home: {formatMoney(budgetedMinor)} of{' '}
                  {formatMoney(plannedMinor)}
                </Text>
              ) : null}


              {plannedMinor > 0 ? (
                <FundingBar
                  pct={(budgetBasis / plannedMinor) * 100}
                  color={overBudget && !isIncome ? colors.danger : category?.color ?? colors.accent}
                  height={8}
                />
              ) : null}
            </View>
          ) : (
            <>
              <Row justify="space-between">
                <Text variant="small" tone="secondary">
                  Planned
                </Text>
                <Text variant="figureLarge">{formatMoney(subcategory.plannedMinor)}</Text>
              </Row>
              {stateRow?.actualMinor != null ? (
                <Row justify="space-between">
                  <Text variant="small" tone="secondary">
                    Actual
                  </Text>
                  <Text variant="figure" color={colors.accent}>
                    {formatMoney(stateRow.actualMinor)}
                  </Text>
                </Row>
              ) : null}
            </>
          )}

          {/*
            The funding account, now CHANGEABLE from here.

            It used to be a read-only line, which meant the one screen that
            edits everything else about a bill could not answer "this comes off
            the other card now" — the user had to delete the line and rebuild
            it, or go hunting in the category's settings for a default that this
            line may not even be using. Since the row already names the account,
            making it tappable is the whole fix.

            Shown even when nothing is set yet, so a line inheriting its
            category's default can be pointed somewhere explicitly rather than
            offering no control at all.
          */}
          <Divider />
          {/*
            The account, drawn at the size a bank is actually RECOGNISED at.

            This was a 26px mark beside a line of secondary grey text — legible,
            but not something the eye lands on, which is a poor fit for the one
            fact on this screen the user most often opens it to check ("which
            card does this come off?"). At 34px with the account name in full
            strength it reads as a first-class row, and the brand tint behind it
            ties the row to the bank without a second label saying so.
          */}
          <Pressable
            onPress={() => setAccountPickerOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={
              fundingCard
                ? `${isIncome ? 'Paid into' : 'Paid from'} ${accountName(fundingCard)}. Change account`
                : 'Choose an account'
            }
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Row gap={space.md}>
              {fundingCard && brand ? (
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    // A tint of the bank's own hue, not a neutral chip: it is
                    // what makes two accounts distinguishable at a glance in a
                    // list of otherwise identical rows.
                    backgroundColor: `${brand.color}1A`,
                  }}
                >
                  <BankLogo brand={brand} size={34} />
                </View>
              ) : (
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.surfaceSunken,
                  }}
                >
                  <Ionicons name="card-outline" size={20} color={colors.inkMuted} />
                </View>
              )}

              <View style={{ flex: 1, gap: 1 }}>
                <Text variant="caption" tone="muted">
                  {isIncome ? 'PAID INTO' : 'PAID FROM'}
                </Text>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {fundingCard ? accountLabel(fundingCard).primary : 'Choose an account'}
                </Text>
                {/* The bank underneath, when the headline is a nickname — a row
                    of nicknames alone cannot be checked against a banking app. */}
                {fundingCard && accountLabel(fundingCard).secondary ? (
                  <Text variant="caption" tone="muted" numberOfLines={1}>
                    {accountLabel(fundingCard).secondary}
                    {fundingCard.last4 ? ` ·  ••${fundingCard.last4}` : ''}
                  </Text>
                ) : null}
              </View>

              <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                Change
              </Text>
            </Row>
          </Pressable>

          {/* A line that pays off a CREDIT CARD: each payment also lands on
              the card, so what it owes drops by exactly what was paid. */}
          {subcategory.type === 'expense' && creditCards.length > 0 ? (
            <>
              <Divider />
              <Pressable
                onPress={() => setPaysCardPickerOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={
                  paysCard ? `Pays off ${accountName(paysCard)}. Change` : 'Choose a credit card this pays off'
                }
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Row gap={space.md}>
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 12,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.surfaceSunken,
                    }}
                  >
                    <Ionicons name="card-outline" size={20} color={colors.inkMuted} />
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text variant="caption" tone="muted">
                      PAYS OFF CARD
                    </Text>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {paysCard ? accountLabel(paysCard).primary : 'Not a card payment'}
                    </Text>
                  </View>
                  <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                    Change
                  </Text>
                </Row>
              </Pressable>
            </>
          ) : null}
        </Surface>

        {/*
         * Status toggle — dated bills only. An ongoing line is never "paid" as
         * a whole; its spend is the running total of its entries.
         *
         * It sits ABOVE the entry list on a bill, because settling is the
         * primary act there and the entries are the supporting detail. On an
         * ongoing line there is no toggle and the list is the whole screen.
         */}
        {ongoing ? null : (
          <Pressable
            onPress={() => setStatus(paid ? 'pending' : 'paid')}
            // Nothing to untick: the payment itself is what settled it.
            disabled={settledByEntry}
            accessibilityRole="button"
            accessibilityLabel={
              settledByEntry
                ? `${isIncome ? 'Received' : 'Paid'} this month — ${formatMoney(ongoingTotal)} recorded.`
                : `Mark as ${paid ? 'pending' : isIncome ? 'received' : 'paid'}. Currently ${style.label}.`
            }
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              padding: space.lg,
              borderRadius: 16,
              borderWidth: 1.5,
              borderColor: style.fg,
              backgroundColor: style.bg,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Ionicons name={style.icon as never} size={26} color={style.fg} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" color={style.fg}>
                {isIncome
                  ? paid
                    ? 'Received this month'
                    : 'Not received yet'
                  : paid
                    ? 'Paid this month'
                    : 'Not paid yet'}
              </Text>
              <Text variant="caption" color={style.fg} style={{ opacity: 0.85 }}>
                {settledByEntry
                  ? `${formatMoney(ongoingTotal)} ${isIncome ? 'arrived' : 'went out'} — marked automatically`
                  : `Tap to mark as ${paid ? 'pending' : isIncome ? 'received' : 'paid'}`}
              </Text>
            </View>
          </Pressable>
        )}

        {/*
         * Entries — for any line that ACCUMULATES them.
         *
         * A dated bill is normally one payment a month, so a list is the wrong
         * shape for it: there is only ever one, and what it cost is the figure
         * typed above. That stops being true for a house-scoped bill on a
         * multi-house board — electricity for your own home AND for a parents'
         * house are two payments against one line — so those get the list too,
         * which is the only place their per-house split is visible.
         */}
        {accumulates ? (
        <OngoingTransactions
          transactions={transactions}
          total={ongoingTotal}
          plannedMinor={plannedMinor}
          /* The same basis the header above uses, so the two cannot disagree
             about whether the line is overspent. */
          budgetedMinor={budgetBasis}
          houses={state.houses}
          isIncome={isIncome}
          /* A PROPERTY line IS one house, so splitting it by house says nothing
             — it read "Unassigned 12,000 · Weligama 3,781" on the Weligama
             line, dividing by a tag that is redundant there. */
          showHouseSplit={houseForLine(subcategory.name, state.houses) === null}
          onAdd={() => router.push(`/transaction/ongoing?subcategoryId=${subcategory.id}`)}
          onEdit={(txn) => setEditingTxn(txn)}
          onRemove={(txnId, txnName, splitWays) =>
            Alert.alert(
              `Delete “${txnName}”?`,
              /* Deleting a split row takes the WHOLE payment, including the
                 parts on other lines — the row shows this line's share, so
                 without saying so the confirmation understates what it does. */
              splitWays > 1
                ? `This payment is split across ${splitWays} lines. Deleting it removes all ${splitWays} parts, not just this one.`
                : 'This entry is removed from the month.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () => state.deleteTransaction(txnId),
                },
              ],
            )
          }
        />
        ) : null}

        {/* Saving-plan progress, when this bill has one. */}
        {subcategory.planTargetMinor != null && subcategory.planDueDate ? (
          <SavingPlanProgressCard
            targetMinor={subcategory.planTargetMinor}
            dueDate={subcategory.planDueDate}
            startDate={subcategory.planStartDate ?? subcategory.createdAt}
            savedMinor={savedMinor}
          />
        ) : null}

        {/* Editable plan. */}
        <View style={{ gap: space.md }}>
          <Label>DETAILS</Label>

          {/*
            Read-only on a loan line: the name is DERIVED from the loan, and
            `updateLoan` rewrites it whenever the terms change, so an edit made
            here would be silently reverted.
          */}
          {/* Name beside a live preview of the chosen icon, so the identity
              this line will wear on the board reads at a glance. */}
          <NameWithIconField
            label="Name"
            value={name}
            onChangeText={setName}
            icon={icon}
            iconColor={category?.color ?? colors.accent}
            editable={!linkedLoan}
          />

          {/*
            Icon grid — the same control the category editor uses, so a bill and
            its container are re-iconed the same way.

            Offered even on a loan line: the NAME is derived there (see above)
            and would be reverted, but the icon is not written by `updateLoan`,
            so choosing one sticks.
          */}
          <IconPicker
            value={icon}
            onChange={setIcon}
            accent={category?.color ?? colors.accent}
          />

          {/* Parent category — tap to open a searchable picker, so moving a line
              between categories stays simple even with a long list. */}
          <View style={{ gap: space.sm }}>
            <Label>Category</Label>
            <Pressable
              onPress={() => setCategoryPickerOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={`Category: ${state.categories.find((c) => c.id === parentId)?.name ?? 'choose'}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                paddingHorizontal: space.md,
                paddingVertical: 13,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.hairline,
                backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
              })}
            >
              {(() => {
                const parent = state.categories.find((c) => c.id === parentId);
                return (
                  <>
                    <Ionicons
                      name={(parent?.icon as never) ?? 'albums-outline'}
                      size={18}
                      color={parent?.color ?? colors.inkMuted}
                    />
                    <Text variant="body" style={{ flex: 1 }}>
                      {parent?.name ?? 'Choose a category'}
                    </Text>
                    <Ionicons name="chevron-down" size={16} color={colors.inkMuted} />
                  </>
                );
              })()}
            </Pressable>
          </View>

          {/*
            Hidden while a saving plan is running the line.

            With "Collect this monthly?" on, `plannedMinor` is DERIVED — the
            save path writes `planPatch.monthlyMinor` and discards whatever is
            typed here (see the save handler). So the screen was showing an
            amount box that looked authoritative, sat above a second amount box
            inside the plan, and was silently thrown away: three amounts on one
            screen, one of which did nothing.

            The plan's own card already states the monthly figure it computed,
            so nothing is lost by removing the field — the number is still on
            screen, it is simply the real one. `BillFields` reached the same
            conclusion for the same reason and swaps its hero for a read-only
            figure; here the plan card IS that figure.
          */}
          {savingPlanActive || linkedLoan ? null : (
            <LineCurrencyChoice value={lineCurrency} onChange={setLineCurrency} />
          )}
          {savingPlanActive ? null : (
            <Field
              // "Plan amount", matching the onboarding step and BillFields — the
              // same figure should not be called three different things across
              // the screens that edit it.
              label={
                linkedLoan
                  ? 'Installment'
                  : isIncome
                    ? ongoing
                      ? 'Expected each month (optional)'
                      : 'Expected amount'
                    : ongoing
                      ? 'Monthly amount (optional)'
                      : 'Plan amount'
              }
              value={planned}
              onChangeText={setPlanned}
              money
              placeholder="0"
              // Derived from the loan's terms — see the banner above.
              editable={!linkedLoan}
            />
          )}
          {savingPlanActive ? null : (
            <ForeignEstimateNote estimate={foreignPlan.estimate} caption={foreignPlan.caption} />
          )}
          {ongoing ? (
            <Text variant="caption" tone="muted" style={{ marginTop: -space.xs }}>
              {isIncome
                ? 'What you expect to receive here each month — entries below count towards it. Leave it at 0 to just track what comes in.'
                : 'What you intend to spend here each month — entries below count against it. Leave it at 0 to just track what goes out, with no limit to go over.'}
            </Text>
          ) : (
            /*
             * What it actually came to, for a bill paid once a month. Sits
             * directly under the plan so the two figures read as a pair —
             * planned versus actual — which is the comparison the board makes.
             *
             * Ongoing lines have no such field: their spend is the sum of the
             * entries below, and a second place to type an amount would be a
             * rival answer to the same question.
             */
            <Field
              label={isIncome ? 'Actually received (optional)' : 'Actual amount (optional)'}
              value={actual}
              onChangeText={setActual}
              money
              // "the plan" is the Plan amount field above — which is hidden
              // while a saving plan owns the figure, so the hint names the
              // expected amount instead of pointing at a box that is not there.
              placeholder={
                isIncome
                  ? 'Leave empty if it matched what you expected'
                  : savingPlanActive
                    ? 'What it actually cost'
                    : 'Leave empty if it matched the plan'
              }
            />
          )}

          {/*
            WHEN IT IS DUE — one calendar, and it is editable.

            A DATED bill shows the month with its due day marked, and tapping
            another day moves it. This grid used to be read-only with a second,
            near-identical picker stacked beneath it; the picker went, and now
            the reporting grid does the setting too. One question, asked once,
            by the thing already answering it.

            An ONGOING line gets the full picker instead. Its spend is spread
            across the month so there is no single dated cell to point at, and
            it needs the "Flexible — no fixed day" option the calendar has no
            room for.
          */}
          {!ongoing ? (
            !isFlexibleDueDay(effectiveDueDay) ? (
              <DueDateCalendar
                dueDate={dueDateFor(state.period, effectiveDueDay)}
                onDayPress={setDueDay}
              />
            ) : null
          ) : (
            <View style={{ gap: space.sm }}>
              <DayPicker
                label={isIncome ? 'WHEN IT ARRIVES' : 'WHEN IT IS DUE'}
                value={effectiveDueDay}
                onChange={setDueDay}
              />

              {/*
                An ongoing budget genuinely may have no day — it is money spent
                across the whole month — so the picker's "Flexible" option is
                the expected answer here rather than an edge case, and the
                caption says as much instead of leaving a blank day looking
                like something unfinished.
              */}
              <Text variant="caption" tone="muted">
                {isIncome
                  ? 'The day this money normally comes in. Leave it flexible if it arrives across the month.'
                  : 'When this budget\'s money is normally due to go out. Leave it flexible if it is spent across the month.'}
              </Text>

            </View>
          )}

          <FrequencyPicker label="Frequency" value={frequency} onChange={setFrequency} includeOngoing />

          {/* A one-time cost counts in exactly one month — the month it was
              logged in — and in no other. Stated plainly so the bill silently
              leaving every other month is understood rather than surprising. */}
          {frequency === 'one_time' ? (
            <Text variant="caption" tone="muted">
              Counts only in {formatPeriod(oncePeriod)} — it won&apos;t affect any other month.
            </Text>
          ) : null}

          {/* "Collect this monthly?" — yearly lines only. */}
          {supportsSavingPlan(frequency) ? (
            <SavingPlanFields draft={plan} onChange={setPlan} />
          ) : null}

          {!ongoing ? (
            <Field
              label="Note (optional)"
              value={note}
              onChangeText={setNote}
              placeholder={isIncome ? 'Where did this come from?' : 'What was this for?'}
              multiline
            />
          ) : null}

          {/* `deleteOnReplace={false}` — the saved row still points at the old
              file until Save, so removing it here would break that record if
              the user backed out. */}
          {!ongoing ? (
            <ImageUploader
              label="Slip / receipt"
              value={imageUri}
              onChange={setImageUri}
              deleteOnReplace={false}
              size={140}
            />
          ) : null}
        </View>

        {/*
          History: the chart and the payment list in ONE card. The chart is the
          first read; the list folds open under it on demand so it never buries
          Delete. The chart renders nothing below two months — the list still
          works then.
        */}
        {subcategory && isInterestLine(subcategory) ? <InterestTaxCard lineId={subcategory.id} /> : null}

        {subcategory ? (
          <View style={{ gap: space.sm }}>
            <Label>HISTORY</Label>
            <Surface style={{ gap: space.md }}>
              <SpendHistoryChart
                months={history}
                budgetMinor={plannedMinor}
                currentPeriod={state.period}
                income={isIncome}
              />
              {history.length >= 2 ? <Divider /> : null}
              <Pressable
                onPress={() => setShowPayments((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showPayments }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.accentSoft,
                  }}
                >
                  <Ionicons name="receipt-outline" size={16} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{showPayments ? 'Hide payments' : 'Payment history'}</Text>
                  <Text variant="caption" tone="muted">
                    {paymentCount === 0
                      ? 'Nothing logged yet'
                      : `${paymentCount} ${paymentCount === 1 ? 'payment' : 'payments'} · dates, amounts, bank SMS`}
                  </Text>
                </View>
                <Ionicons name={showPayments ? 'chevron-up' : 'chevron-down'} size={18} color={colors.inkMuted} />
              </Pressable>
              {showPayments ? (
                <CategoryHistory
                  categoryId={subcategory.categoryId}
                  income={isIncome}
                  planMinor={plannedMinor}
                  lineId={subcategory.id}
                />
              ) : null}
            </Surface>
          </View>
        ) : null}

        <Pressable
          onPress={confirmDelete}
          accessibilityRole="button"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: space.md,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Ionicons name="trash-outline" size={16} color={colors.danger} />
          <Text variant="small" color={colors.danger} style={{ fontWeight: '600' }}>
            {isIncome ? 'Delete income' : 'Delete subcategory'}
          </Text>
        </Pressable>

    {/* Edit one entry. Writes immediately (it is its own confirmed action with
        its own Save), unlike the fields on this screen. */}
    {editingTxn ? (
      <EditTransactionSheet
        txn={editingTxn}
        onClose={() => setEditingTxn(null)}
        onSave={({ splits, fuel, ...patch }) => {
          state.updateTransaction(editingTxn.id, patch);
          // Splits are a separate table, so they are written separately —
          // `undefined` means the editor was never opened and the stored split
          // (if any) stands.
          if (splits) state.setTransactionSplits(editingTxn.id, splits);
          // After the note and amount: it writes the vehicle into that note.
          if (fuel) state.setTransactionFuel(editingTxn.id, fuel);
          setEditingTxn(null);
        }}
        onDelete={() => {
          const { id: txnId, name: txnName } = editingTxn;
          Alert.alert(`Delete “${txnName}”?`, 'This entry is removed from the month.', [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: () => {
                state.deleteTransaction(txnId);
                setEditingTxn(null);
              },
            },
          ]);
        }}
      />
    ) : null}

    {/*
      Funding-account picker, the same sheet the rest of the app uses.

      `allowNone` because a line is allowed to fall back to its category's
      default — that is a real answer here, unlike in onboarding where every
      line must name its own account.
    */}
    <AccountPickerSheet
      visible={paysCardPickerOpen}
      cards={creditCards}
      selectedId={subcategory.paysCardId ?? null}
      allowNone
      onSelect={(id) => {
        state.updateSubcategory(subcategory.id, { paysCardId: id });
        setPaysCardPickerOpen(false);
      }}
      onClose={() => setPaysCardPickerOpen(false)}
    />

    <AccountPickerSheet
      visible={accountPickerOpen}
      cards={state.cards}
      selectedId={cardId === undefined ? (subcategory.cardId ?? null) : cardId}
      allowNone
      onSelect={(id) => {
        setCardId(id);
        setAccountPickerOpen(false);
      }}
      onClose={() => setAccountPickerOpen(false)}
    />

    {/* Searchable category picker. */}
    <BottomSheet bare
      visible={categoryPickerOpen}
      onClose={() => {
        setCategoryPickerOpen(false);
        setCategoryQuery('');
      }}
      title="Move to category"
    >
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            backgroundColor: colors.surfaceSunken,
            borderRadius: 12,
            paddingHorizontal: space.md,
          }}
        >
          <Ionicons name="search" size={16} color={colors.inkMuted} />
          <TextInput
            value={categoryQuery}
            onChangeText={setCategoryQuery}
            placeholder="Search categories…"
            placeholderTextColor={colors.inkMuted}
            style={{ flex: 1, paddingVertical: 11, fontSize: 15, color: colors.ink }}
          />
          {categoryQuery.length > 0 ? (
            <ClearTextButton onPress={() => setCategoryQuery('')} label="search" style={{ marginRight: -6 }} />
          ) : null}
        </View>
      </View>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.md }}
        keyboardShouldPersistTaps="handled"
      >
        {state.categories
          .filter((c) => c.name.toLowerCase().includes(categoryQuery.trim().toLowerCase()))
          .map((c) => {
            const selected = c.id === parentId;
            return (
              <Pressable
                key={c.id}
                onPress={() => {
                  setParentId(c.id);
                  setCategoryPickerOpen(false);
                  setCategoryQuery('');
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  paddingVertical: space.md,
                  paddingHorizontal: space.md,
                  borderRadius: 12,
                  backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
                })}
              >
                <Ionicons name={(c.icon as never) ?? 'albums-outline'} size={20} color={c.color} />
                <Text variant="body" color={selected ? colors.accent : colors.ink} style={{ flex: 1, fontWeight: selected ? '700' : '500' }}>
                  {c.name}
                </Text>
                {selected ? <Ionicons name="checkmark-circle" size={20} color={colors.accent} /> : null}
              </Pressable>
            );
          })}
      </ScrollView>
    </BottomSheet>
    </BottomSheet>
  );
}

/**
 * The entry list for an ONGOING line: what has gone out this month, an "add"
 * action, and every transaction.
 *
 * Ongoing only. A dated bill is paid once a month, so a list is the wrong shape
 * for it — there is only ever one payment, and what it cost is a single figure
 * typed into "Actual amount" on the screen above.
 *
 * Each row is tappable to edit and carries an explicit delete. Both are needed:
 * an amount typed wrong (or a mis-parsed SMS draft) previously had to be deleted
 * and re-entered, losing its date and note, and the running total is only
 * trustworthy if a wrong entry can be corrected in place.
 */
function OngoingTransactions({
  transactions,
  total,
  plannedMinor,
  budgetedMinor,
  houses,
  showHouseSplit,
  isIncome,
  onAdd,
  onEdit,
  onRemove,
}: {
  transactions: TransactionEntry[];
  /** An income line: the header counts money received, not spent. */
  isIncome: boolean;
  total: number;
  /** Named so a row can say WHICH property its payment was for. */
  houses: readonly House[];
  /** False on a line that already stands for one house — see the call site. */
  showHouseSplit: boolean;
  /** The monthly amount, when set — drives the header's remaining figure. */
  plannedMinor: number;
  /**
   * The share the BUDGET is judged against — the user's own house on a line
   * that pays for several. Passed in rather than recomputed so this header and
   * the one above it can never disagree about whether a line is overspent.
   */
  budgetedMinor: number;
  onAdd: () => void;
  onEdit: (txn: Transaction) => void;
  onRemove: (id: string, name: string, splitWays: number) => void;
}) {
  const { colors, space } = useTheme();
  const overBudget = plannedMinor > 0 && budgetedMinor > plannedMinor;

  /** This month's spend per property, for the caption under the total. */
  const houseBreakdown = useMemo(() => {
    const totals = totalsByHouse(
      transactions.map((entry) => ({
        houseId: entry.txn.houseId ?? null,
        amountMinor: entry.shareMinor,
      })),
    );
    if (!showHouseSplit) return [];
    return [...totals.entries()]
      .map(([houseId, totalMinor]) => ({
        name: houses.find((house) => house.id === houseId)?.name ?? 'Unassigned',
        totalMinor,
      }))
      // Biggest first: the property costing the most is the one worth seeing.
      .sort((a, b) => b.totalMinor - a.totalMinor);
  }, [transactions, houses, showHouseSplit]);

  return (
    <Surface padded={false} style={{ overflow: 'hidden' }}>
      <Row
        justify="space-between"
        align="center"
        style={{ padding: space.lg, paddingBottom: space.sm }}
      >
        <View>
          <Label>{isIncome ? 'RECEIVED THIS MONTH' : 'SPENT THIS MONTH'}</Label>
          <Text variant="figureLarge" color={isIncome ? colors.completed : overBudget ? colors.danger : colors.accent}>
            {formatMoney(total)}
          </Text>
          {/* Progress against the monthly amount, when one is set. Without a
              cap there is nothing to be over, so it just counts entries. */}
          {plannedMinor > 0 ? (
            <Text variant="caption" tone="muted">
              {transactions.length} {transactions.length === 1 ? 'entry' : 'entries'} ·{' '}
              {isIncome
                ? overBudget
                  ? `${formatMoney(budgetedMinor - plannedMinor)} more than expected`
                  : `${formatMoney(plannedMinor - budgetedMinor)} still to come`
                : overBudget
                  ? `${formatMoney(budgetedMinor - plannedMinor)} over budget`
                  : `${formatMoney(plannedMinor - budgetedMinor)} left`}
            </Text>
          ) : (
            <Text variant="caption" tone="muted">
              {transactions.length} {transactions.length === 1 ? 'entry' : 'entries'} · no monthly amount set
            </Text>
          )}

          {/* The per-house split. Without it a line paid for two properties
              shows one lump and reads as though it were all for one house —
              which is exactly how four correctly-tagged payments looked wrong. */}
          {houseBreakdown.length > 1 ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {houseBreakdown
                .map(({ name, totalMinor }) => `${name} ${formatMoney(totalMinor)}`)
                .join('  ·  ')}
            </Text>
          ) : null}
        </View>
        <Button label="Add" icon="add" size="sm" onPress={onAdd} />
      </Row>

      {transactions.length === 0 ? (
        <Text variant="caption" tone="muted" style={{ padding: space.lg, paddingTop: 0 }}>
          No entries yet this month. Tap Add, or confirm an SMS draft against
          this line.
        </Text>
      ) : (
        transactions.map(({ txn, shareMinor, splits }, index) => {
          // Only a whole payment: a split part has no figure of its own in USD.
          const withForeign = splits.length === 0 ? withForeignAmount(txn) : null;
          const foreign =
            withForeign?.foreignAmountMinor != null && withForeign.foreignCurrency
              ? { amountMinor: withForeign.foreignAmountMinor, currency: withForeign.foreignCurrency }
              : null;
          return (
          <View key={txn.id}>
            {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
            {/* The whole row opens the editor — a bigger, more obvious target
                than a pencil icon, and the delete stays separate so a mis-tap
                cannot destroy an entry. */}
            <Pressable
              onPress={() => onEdit(txn)}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${txn.name}, ${formatMoney(shareMinor)}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                paddingHorizontal: space.lg,
                paddingVertical: space.md,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <View style={{ flex: 1 }}>
                <Row gap={4} align="center">
                  <Text variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
                    {txn.name}
                  </Text>
                  {/* A slip is worth knowing about from the list — otherwise a
                      receipt is invisible until the entry is opened. */}
                  {txn.imageUri ? (
                    <Ionicons name="receipt-outline" size={12} color={colors.inkMuted} />
                  ) : null}
                </Row>
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {new Date(txn.date).toLocaleDateString(undefined, {
                    day: 'numeric',
                    month: 'short',
                  })}
                  {txn.note ? ` · ${txn.note}` : ''}
                </Text>
                {/* Its OWN line, not appended to the note above. An SMS-derived
                    note ("Your A/C No: ****...") already fills that row, and
                    `numberOfLines={1}` then truncated this away on exactly the
                    rows that need it — leaving a figure smaller than the bank's
                    with nothing to say why. */}
                {splits.length > 0 ? (
                  <Text variant="caption" color={colors.accent} numberOfLines={1}>
                    Part of {formatMoney(txn.amountMinor)}
                  </Text>
                ) : null}

                {/* Which property this payment was for. Only when more than one
                    appears in the list — on a single-house month the label is
                    the same on every row and adds nothing but noise. */}
                {houseBreakdown.length > 1 && txn.houseId ? (
                  <Text variant="caption" tone="muted" numberOfLines={1}>
                    {houses.find((house) => house.id === txn.houseId)?.name ?? 'Unassigned'}
                  </Text>
                ) : null}
              </View>
              {/* A refund (negative) reads as money back, not as a spend. A
                  foreign-currency payment shows what the bank moved — USD 5.51
                  — with the home figure the board counts beneath it. */}
              <View style={{ alignItems: 'flex-end' }}>
                <Text variant="figure" color={shareMinor < 0 ? colors.completed : undefined}>
                  {foreign
                    ? `${shareMinor < 0 ? '+' : ''}${formatMoney(foreign.amountMinor, { currency: foreign.currency, showDecimals: true })}${shareMinor < 0 ? ' back' : ''}`
                    : shareMinor < 0
                      ? `+${formatMoney(-shareMinor)} back`
                      : formatMoney(shareMinor)}
                </Text>
                {foreign ? (
                  <Text variant="caption" tone="muted">
                    ≈ {formatMoney(Math.abs(shareMinor))}
                  </Text>
                ) : null}
              </View>
              <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
              <Pressable
                onPress={() => onRemove(txn.id, txn.name, splits.length)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${txn.name}`}
              >
                <Ionicons name="close-circle" size={20} color={colors.inkMuted} />
              </Pressable>
            </Pressable>
          </View>
          );
        })
      )}
    </Surface>
  );
}

/**
 * Edit one existing entry: what it was, how much, and when.
 *
 * Deliberately the same three fields as the add sheet, so correcting an entry
 * and creating one are the same task. Seeded per open from the row being edited,
 * and it writes through `updateTransaction` — which re-derives the period from
 * the date, so moving an entry into another month files it there.
 */
function EditTransactionSheet({
  txn,
  onClose,
  onSave,
  onDelete,
}: {
  txn: Transaction;
  onClose: () => void;
  onSave: (patch: {
    name: string;
    amountMinor: number;
    date: Date;
    note: string | null;
    imageUri: string | null;
    /**
     * The entry's splits, when it has any — an empty array removes them.
     *
     * Undefined means "untouched", so an edit that never opened the split
     * editor cannot silently clear an existing split.
     */
    splits?: { subcategoryId: string; amountMinor: number; note: string | null }[];
    /** The vehicle choice, when it was changed. */
    fuel?: FuelChoice;
  }) => void;
  onDelete: () => void;
}) {
  const { colors, space } = useTheme();
  const [name, setName] = useState(txn.name);
  // Through the field's own formatter, like every other seeded money value in
  // the app — `Field money` reshapes typing only, so a raw string opened
  // ungrouped and gained its separators on the first keystroke.
  const [amount, setAmount] = useState(formatAmountInput(String(txn.amountMinor / 100)));
  const [date, setDate] = useState(() => new Date(txn.date));
  const [note, setNote] = useState(txn.note ?? '');
  const [imageUri, setImageUri] = useState<string | null>(txn.imageUri ?? null);

  /*
   * The optional split — see the disclosure below.
   *
   * Seeded from the stored splits when the entry already has them, so opening
   * an already-split entry shows what it is rather than starting over.
   */
  const state = useAppStore();
  const storedSplits = useMemo(
    () => transactionSplitRepo.byTransaction(txn.id),
    [txn.id],
  );
  const [splitting, setSplitting] = useState(storedSplits.length > 0);
  const fuelForm = useFuelDraft(txn.vehicleId ?? null);
  const linkedFill = useMemo(() => fuelEntryRepo.byTransaction(txn.id), [txn.id]);
  /** Which part's line picker is open — see the sheet at the end of this file. */
  const [pickingPartKey, setPickingPartKey] = useState<string | null>(null);
  const [splitParts, setSplitParts] = useState<SplitPart[]>(() =>
    storedSplits.map((split, index) => ({
      key: `stored-${index}`,
      subcategoryId: split.subcategoryId,
      amountMinor: split.amountMinor,
      amountText: formatAmountInput(String(split.amountMinor / 100)),
      note: split.note ?? null,
    })),
  );

  /** Every line the split can point at, with the labels the editor renders. */
  /*
   * The grid's two inputs, shaped exactly as the review screen shapes them.
   *
   * `splitDestinations` above is the flat list the SplitEditor renders inside
   * each part row (its name and colour); these are what the picker sheet needs.
   * Both derive from the same lines, so they cannot disagree about what is
   * selectable.
   */
  const splitGridDestinations = useMemo(
    () =>
      state.subcategories
        .filter((sub) => sub.type === 'expense')
        .map((sub) => ({
          id: sub.id,
          name: sub.name,
          categoryId: sub.categoryId,
          plannedMinor: sub.plannedMinor,
          icon: sub.icon,
        })),
    [state.subcategories],
  );

  // Only categories that actually hold an eligible bill — the grid hides
  // empties itself, but this keeps the array it diffs against small.
  const splitGridCategories = useMemo(() => {
    const ids = new Set(splitGridDestinations.map((d) => d.categoryId));
    return state.categories
      .filter((category) => ids.has(category.id))
      .map((category) => ({
        id: category.id,
        name: category.name,
        color: category.color,
        icon: category.icon,
      }));
  }, [splitGridDestinations, state.categories]);

  const splitDestinations = useMemo(
    () =>
      state.subcategories
        .filter((sub) => sub.type === 'expense')
        .map((sub) => {
          const parent = state.categories.find((c) => c.id === sub.categoryId);
          return {
            id: sub.id,
            name: sub.name,
            categoryName: parent?.name ?? '',
            categoryColor: parent?.color ?? colors.accent,
            icon: sub.icon,
          };
        }),
    [state.subcategories, state.categories, colors.accent],
  );
  const splitCurrency = state.currency;

  const amountMinor = parseAmount(amount) ?? 0;
  const splitValidation = validateSplit(splitParts, amountMinor);
  /*
   * A half-finished split blocks saving.
   *
   * The alternative — saving it as one line — is exactly the silent discard
   * that made a LKR 73,000 split vanish on the review screen. Better to hold
   * Save until the parts add up, with the editor's own remainder line saying
   * what is missing.
   */
  const fuelLineIds = new Set(state.subcategories.filter(isFuelLine).map((line) => line.id));
  const askVehicle =
    txn.amountMinor > 0 &&
    parseEnabled(state.miniApps).has('fuel') &&
    (Boolean(txn.vehicleId || linkedFill) ||
      (splitting
        ? splitParts.some((part) => part.subcategoryId !== null && fuelLineIds.has(part.subcategoryId))
        : fuelLineIds.has(txn.subcategoryId) || namesFuel(txn.name)));
  const canSave =
    !(askVehicle && fuelForm.error) &&
    name.trim().length > 0 && amountMinor > 0 && (!splitting || splitValidation.valid);

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title="Edit entry"
      eyebrow={txn.name}
      icon="create-outline"
      iconColor={colors.accent}
      scroll
      footer={
        <View style={{ gap: space.sm }}>
          {/* Why Save is off — the same dead-button problem the review screen
              had: a disabled button above a settled remainder reads as broken
              rather than as waiting for something. */}
          {splitting && !canSave && name.trim() && amountMinor > 0 ? (
            <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
              {splitValidation.incompleteCount > 0
                ? 'Finish every line you started — each needs a category and an amount.'
                : splitValidation.remainderMinor !== 0
                  ? `${formatMoney(Math.abs(splitValidation.remainderMinor), { showDecimals: true })} ${splitValidation.remainderMinor > 0 ? 'still to allocate' : 'over the payment'}.`
                  : 'Add a second line, or cancel the split.'}
            </Text>
          ) : null}
        <GradientButton
          label="Save entry"
          icon="checkmark"
          disabled={!canSave}
          onPress={() =>
            onSave({
              name: name.trim(),
              amountMinor,
              date,
              note: note.trim() || null,
              fuel: askVehicle && !linkedFill ? fuelForm.choice : undefined,
              imageUri,
              // Only when the editor was actually used: `undefined` leaves any
              // stored split alone, `[]` deliberately removes it.
              splits: splitting
                ? toSavedParts(splitParts)
                : storedSplits.length > 0
                  ? []
                  : undefined,
            })
          }
        />
        </View>
      }
    >
      <Field label="What was it?" value={name} onChangeText={setName} />
      <Field
        label="Amount"
        value={amount}
        onChangeText={setAmount}
        money
        placeholder="0"
      />
      <DatePickerField label="Date" value={date} onChange={setDate} />
      {askVehicle ? (
        <FuelChargeFields
          form={fuelForm}
          amountMinor={splitting ? fuelShare(amountMinor, splitParts, fuelLineIds) : amountMinor}
          date={date}
          linked={linkedFill}
        />
      ) : null}
      <Field
        label="Note (optional)"
        value={note}
        onChangeText={setNote}
        placeholder="Anything worth remembering?"
        multiline
      />

      {/* `deleteOnReplace={false}` — the stored row still points at the old
          file until Save, so removing it here would break that record if the
          user backed out. */}
      <ImageUploader
        label="Slip / receipt"
        value={imageUri}
        onChange={setImageUri}
        deleteOnReplace={false}
        size={140}
      />

      {/*
        Splitting an entry AFTER the fact — optional, and folded away.

        A split is normally decided when a bank message is confirmed, which is
        the worst moment to know: the receipt is in the other hand and the
        categories only become obvious later. Offering it here means the
        decision can be made, or corrected, once the answer is actually known.

        Behind a disclosure because most entries are one thing. An open editor
        on every entry would make a simple edit look like a form.
      */}
      {splitting ? (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between" align="center">
            <Label>SPLIT ACROSS CATEGORIES</Label>
            <Pressable
              onPress={() => {
                setSplitting(false);
                setSplitParts([]);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Cancel the split and keep this as one entry"
              accessible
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
            currency={splitCurrency}
            destinations={splitDestinations}
            onPickLine={setPickingPartKey}
          />
        </View>
      ) : (
        <Button
          label="Split across categories"
          icon="git-branch-outline"
          variant="ghost"
          size="sm"
          onPress={() => {
            // Seeded with this entry's own line carrying the whole amount, and
            // an empty second part — the shape of the correction being made.
            setSplitParts([
              {
                key: 'part-1',
                subcategoryId: txn.subcategoryId,
                amountMinor,
                amountText: formatAmountInput(String(amountMinor / 100)),
                note: null,
              },
              { key: 'part-2', subcategoryId: null, amountMinor: null, amountText: '', note: null },
            ]);
            setSplitting(true);
          }}
        />
      )}

      <Pressable
        onPress={onDelete}
        accessibilityRole="button"
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingVertical: space.md,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Ionicons name="trash-outline" size={16} color={colors.danger} />
        <Text variant="small" color={colors.danger} style={{ fontWeight: '600' }}>
          Delete this entry
        </Text>
      </Pressable>
      {/*
        Choosing the line for ONE part — the SAME grid the review screen uses.

        A flat list of every bill was unusable at real length: a category near
        the bottom sat a thousand points down, so picking one meant scrolling
        through everything. The grid collapses that to a screen of categories
        that open into their bills, and — more to the point — it is the control
        the user already knows from confirming a message. Two different pickers
        for one decision is one too many.
      */}
      <BottomSheet
        visible={pickingPartKey !== null}
        /*
          NOT `asRoute`. That flag renders the chrome bare, for a sheet that IS
          already the native modal (an expo-router 'modal' screen). This one is
          nested inside Edit entry, so without its own `<Modal>` it laid out
          inline at the bottom of the page — the grid appeared a thousand points
          down the scroll rather than over it.
        */
        onClose={() => setPickingPartKey(null)}
        title="Which line?"
        icon="git-branch-outline"
        iconColor={colors.accent}
        scroll
      >
        <CategoryGridPicker
          categories={splitGridCategories}
          destinations={splitGridDestinations}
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

/** A dashed upload affordance for attaching a slip photo. */

