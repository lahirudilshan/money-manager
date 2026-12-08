import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { AccountField } from '~/features/accounts/components/AccountPicker';
import { CategoryGridPicker } from '~/features/budget/components/CategoryGridPicker';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { HousePicker } from '~/features/budget/components/HousePicker';
import { ImageUploader } from '~/shared/components/ImageUploader';
import { ManagePlanSheet } from '~/features/budget/components/ManagePlanSheet';
import { StatusToggle } from '~/features/budget/components/StatusToggle';
import { AmountField, ClearOverlay, CLEAR_INSET } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Label, Row, Segmented, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { formatAmountInput, formatMoney, parseAmount, toMajor } from '~/shared/lib/money';
import { FuelChargeFields, useFuelDraft } from '~/features/fuel/components/FuelChargeFields';
import { MonthPaymentChoice, useMonthPayments } from '~/features/fuel/components/MonthPaymentChoice';
import { confirmAgainstBalanceSet } from '~/features/accounts/components/confirmAgainstBalanceSet';
import { TransferSheet } from '~/features/accounts/components/TransferSheet';
import { isFuelLine } from '~/features/fuel/logic/fuelCharge';
import { parseEnabled } from '~/shared/lib/miniApps';
import { defaultHouseId } from '~/features/budget/logic/houses';
import { resolveCardId, type SubcategoryStatus } from '~/features/budget/logic/planning';
import { MessagePasteField } from '~/features/sms/components/MessagePasteField';
import type { ParsedSms } from '~/features/sms/logic/smsParser';
import { isOngoing } from '../../src/db/schema';
import { resolveBrand } from '~/shared/data/banks';
import { selectCategoryViews, useAppStore } from '../../src/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Log a transaction against a budget line — the dock's centre "+" action.
 *
 * The screen asks three things in the order you actually know them: how much,
 * what it was for, and the details.
 *
 * "What it was for" is a grid of category tiles, not a search box. Typing to
 * find a line summons the keyboard, hides half the screen, and asks the user to
 * recall a name they would rather just recognise. The grid shows the whole plan
 * at once: a category with one bill is selected outright in a single tap, and
 * one with several expands in place. No keyboard, one or two taps, and the
 * category comes along implicitly because a line already knows its parent.
 *
 * Everything below the destination is secondary — account, status, note, photo
 * — so it sits under a collapsed "More details" until asked for, keeping the
 * common case (amount + line + save) to a single screen with no scrolling.
 */
export default function NewTransactionScreen() {
  const { colors, space } = useTheme();
  const router = useRouter();
  const closeModal = useModalClose();
  const state = useAppStore();
  const views = useMemo(() => selectCategoryViews(state), [state]);
  /*
   * Pre-fill, for "add what the bank shows but the books miss" (the account
   * screen's bank check): the amount, when, which account, which way, a note.
   */
  const prefill = useLocalSearchParams<{
    amount?: string;
    date?: string;
    cardId?: string;
    direction?: 'out' | 'in';
    note?: string;
    /** The line it is for — a bill reminder's "Pay it" opens on its bill. */
    subcategoryId?: string;
    /** 'transfer' opens straight on the move-between-accounts form (the + menu's Transfer). */
    type?: 'transfer';
  }>();
  /**
   * Expense / Income / Transfer — the three kinds every money app starts with.
   * Expense and income are this form's out/in; a transfer between the user's
   * own accounts is a different record (a move, never spending), so it opens
   * the one TransferSheet the account pages use.
   */
  const [transferOpen, setTransferOpen] = useState(prefill.type === 'transfer');

  const [amount, setAmount] = useState(() =>
    prefill.amount ? formatAmountInput(String(toMajor(Number(prefill.amount)))) : '',
  );
  // Defaults to today; the chosen date decides which month this counts toward.
  const [date, setDate] = useState(() => {
    const at = prefill.date ? new Date(Number(prefill.date)) : null;
    return at && !Number.isNaN(at.getTime()) ? at : new Date();
  });
  const [subcategoryId, setSubcategoryId] = useState<string | null>(prefill.subcategoryId ?? null);
  const [newName, setNewName] = useState('');
  /** Which category a newly-created line goes into. Only used by "New line". */
  const [newLineCategoryId, setNewLineCategoryId] = useState<string | null>(
    views[0]?.category.id ?? null,
  );
  const [cardId, setCardId] = useState<string | null>(prefill.cardId ?? null);
  const [status, setStatus] = useState<SubcategoryStatus>('paid');
  /**
   * Which house this spend was for. Null means "use the default", which is
   * resolved below rather than stored, so changing line keeps the picker in
   * step with the newly-chosen line's own default.
   */
  const [houseId, setHouseId] = useState<string | null>(null);
  const [note, setNote] = useState(prefill.note ?? '');
  const [imageUri, setImageUri] = useState<string | null>(null);

  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);

  /**
   * FILL THE FORM IN BY HAND, or PASTE THE BANK MESSAGE.
   *
   * Two routes to the same record, and they were previously two different
   * screens: this form, and "Paste a message" reachable only from a dashboard
   * tile. Someone standing at a till with the SMS already copied had to back
   * out of the form they had opened, find the other door, and start again —
   * and the pasted message then landed in a review queue rather than in the
   * entry they were part-way through making.
   *
   * As a mode switch, the message is read INTO this form: the parse fills the
   * amount, the date and the destination, and everything else on the screen —
   * the account, the note, the photo, the split — keeps working exactly as it
   * does for a typed entry. Paste becomes a faster way to fill the form, not a
   * separate feature with its own rules.
   */
  const [entryMode, setEntryMode] = useState<'manual' | 'paste'>('manual');
  /*
   * Which way the money went: OUT of the account (a payment) or IN to it (a
   * refund on a spending line, or money received on an income line).
   *
   * Null until the user or a pasted message says, so it can follow the line:
   * an income line defaults to "in", everything else to "out". A refund used to
   * have no way in at all — the only option recorded it as more spending.
   */
  const [directionChoice, setDirectionChoice] = useState<'out' | 'in' | null>(prefill.direction ?? null);
  const [messageText, setMessageText] = useState('');

  const creatingNew = subcategoryId === '__new__';
  const fuelForm = useFuelDraft();

  /**
   * Fold a parsed message into the form's own fields.
   *
   * Deliberately only fills what the message actually SAYS, and only where the
   * user has not already typed something — a re-parse on every keystroke must
   * never overwrite a figure the user corrected by hand. The destination is
   * left alone entirely: the parser guesses a merchant, not a budget line, and
   * silently picking a category from a guess is how a transaction ends up
   * filed somewhere nobody chose.
   */
  const applyParsed = useCallback((result: ParsedSms | null) => {
    if (!result) return;
    // A credit message is money arriving: a refund, or income.
    setDirectionChoice(result.direction === 'credit' ? 'in' : 'out');

    setAmount((current) => (current ? current : formatAmountInput(toMajor(result.amountMinor).toFixed(2))));
    /*
     * `result.date` is ISO (YYYY-MM-DD) with no time. Built from its PARTS
     * rather than `new Date(iso)`, which parses a bare date as UTC midnight —
     * that lands on the previous day everywhere west of Greenwich, and the date
     * here decides which month the entry counts toward.
     */
    if (result.date) {
      const [year, month, day] = result.date.split('-').map(Number);
      if (year && month && day) setDate(new Date(year, month - 1, day));
    }
    // The merchant is the best available name for a line the user may go on to
    // create, so it seeds that field rather than being discarded.
    if (result.merchant) setNewName((current) => current || result.merchant!);
  }, []);

  /**
   * Every budget line a transaction can be logged against, flattened with its
   * category, so one list can stand in for the old category→line drill-down.
   *
   * Loan installments are deliberately excluded. A loan is not an ad-hoc expense
   * — it is a fixed schedule with its own screen, where paying an installment
   * also advances the loan's progress. Offering those lines here let the user
   * log a payment that moved the bill but not the debt, leaving the two
   * disagreeing. The Loans tab is the one place a loan payment is recorded.
   */
  const destinations = useMemo(
    () =>
      views.flatMap((view) =>
        view.rawSubcategories
          .filter((line) => !line.loanId)
          .map((line) => ({
            line,
            category: view.category,
          })),
      ),
    [views],
  );

  const selected = destinations.find((d) => d.line.id === subcategoryId) ?? null;

  /**
   * The category a save targets: the chosen line's own, or the explicit pick
   * when creating a new line.
   *
   * The "new line" pick is validated against the current categories rather than
   * trusted, and falls back to the first one — the stored id can go stale if the
   * category is archived while this sheet is open, and a dangling id would
   * otherwise pass `canSave` and fail at the insert.
   */
  const newLineCategory =
    views.find((view) => view.category.id === newLineCategoryId)?.category ??
    views[0]?.category ??
    null;
  const categoryId = creatingNew ? (newLineCategory?.id ?? null) : (selected?.category.id ?? null);

  // The account defaults to whatever the chosen line (or its category) funds
  // from, so the common case needs no tap; the picker only overrides it.
  const lineCardId = resolveCardId(selected?.line.cardId, selected?.category.cardId);
  /*
   * An account with a USD leg (DFCC USD …7427) can take the amount in USD —
   * the same record Smart Detect makes from a SWIFT alert, so a payment typed
   * by hand moves the USD balance, not the rupee one.
   */
  const [inForeign, setInForeign] = useState(false);
  const effectiveCardId = cardId ?? lineCardId;
  const foreignCode = (() => {
    const code = state.cards.find((c) => c.id === effectiveCardId)?.foreignCurrency?.toUpperCase();
    // Only USD has a stored rate to value it in rupees (see `usdRate`).
    return code === 'USD' ? code : null;
  })();
  const useForeign = inForeign && foreignCode != null;
  const isIncomeLine = selected?.line.type === 'income';
  const direction = directionChoice ?? (isIncomeLine ? 'in' : 'out');
  /*
   * Signed as the LINE sees it: a payment on a spending line and money received
   * on an income line are positive; the reverse of either is negative, which
   * is what takes a refund OFF the line's total and puts it back in the account.
   */
  const reversed = isIncomeLine ? direction === 'out' : direction === 'in';

  // Only lines that opt in ask which property they were for — see core/houses.ts.
  const houseScoped = selected?.line.houseScoped ?? false;
  const effectiveHouseId =
    houseId ?? defaultHouseId(state.houses, selected?.line.houseId ?? null);

  function selectLine(id: string) {
    setSubcategoryId(id);
    setCardId(null);
    // Drop any manual house choice so the new line's own default applies.
    setHouseId(null);
    if (id !== '__new__') {
      const line = destinations.find((d) => d.line.id === id)?.line;
      // Prefill the plan so logging an as-expected bill is one tap.
      // Formatted like anything else typed into this field, so a prefilled
      // plan amount is not the one figure on screen missing its separators.
      if (line && !amount) setAmount(formatAmountInput(String(line.plannedMinor / 100)));
    }
  }

  const fuelPayment =
    !reversed &&
    status === 'paid' &&
    parseEnabled(state.miniApps).has('fuel') &&
    isFuelLine(creatingNew ? { name: newName } : selected?.line);

  const month = useMonthPayments(fuelPayment ? selected?.line : null, date);
  const canSave =
    !(fuelPayment && (fuelForm.error || month.unanswered)) &&
    Boolean(categoryId) &&
    (creatingNew ? newName.trim().length > 0 : Boolean(subcategoryId));

  function handleSave() {
    if (!categoryId || !canSave) return;
    const typed = parseAmount(amount) ?? 0;
    // A USD amount is kept as typed and valued in rupees at the stored rate.
    const parsed = useForeign ? Math.round(typed * state.usdRate) : typed;

    let targetId: string;
    if (creatingNew) {
      const created = state.addSubcategory({
        name: newName.trim(),
        categoryId,
        plannedMinor: parsed,
        cardId,
      });
      targetId = created.id;
    } else if (subcategoryId) {
      targetId = subcategoryId;
    } else {
      return;
    }

    /*
     * The account goes on THIS payment, never on the line.
     *
     * Picking "paid from" used to re-point the whole line, which moved every
     * earlier payment on it to the newly picked account — rewriting both
     * accounts' history to record one card swipe.
     */
    const paymentCardId = !creatingNew && cardId && cardId !== lineCardId ? cardId : null;

    // An ongoing line holds many individual dated entries rather than one
    // status per month, so it takes a transaction row; everything else records
    // the month's status. Both carry the chosen date, which decides the period.
    // A refund, or a bill paid from another account, is an entry too: the
    // month's single status row can carry neither a sign nor an account.
    const target = state.subcategories.find((s) => s.id === targetId);
    const accountId =
      paymentCardId ?? target?.cardId ?? state.categories.find((c) => c.id === target?.categoryId)?.cardId ?? null;
    confirmAgainstBalanceSet(state, accountId, date, (when) => {
      if ((target && isOngoing(target.frequency)) || reversed || paymentCardId || useForeign || (fuelPayment && parsed > 0)) {
        state.addTransaction({
          subcategoryId: targetId,
          name: `${(selected?.line.name ?? newName.trim()) || 'Transaction'}${
            reversed && !isIncomeLine ? ' refund' : ''
          }`,
          amountMinor: reversed ? -parsed : parsed,
          date: when,
          note: note.trim() || null,
          imageUri,
          // Only recorded on a house-scoped line; elsewhere the question was
          // never asked and an attribution would be invented.
          houseId: houseScoped ? effectiveHouseId : null,
          cardId: paymentCardId,
          fuel: fuelPayment ? fuelForm.choice : undefined,
          keepOthers: fuelPayment && month.keepOthers,
          ...(useForeign
            ? { foreignAmountMinor: typed, foreignCurrency: foreignCode, cardLeg: 'foreign' as const }
            : null),
        });
      } else {
        state.logTransaction(targetId, {
          status,
          actualMinor: parsed > 0 ? parsed : null,
          note: note.trim() || null,
          imageUri,
          date: when,
          houseId: houseScoped ? effectiveHouseId : null,
        });
      }
      closeModal();
    });
  }

  if (views.length === 0) {
    return (
      <BottomSheet bare
        visible
      asRoute
        onClose={closeModal}
        title="Add transaction"
        icon="swap-horizontal-outline"
        iconColor={colors.accent}
      >
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingHorizontal: space.lg }}>
          <Ionicons name="albums-outline" size={48} color={colors.inkMuted} />
          <Text variant="heading">No categories yet</Text>
          <Text variant="small" tone="muted" style={{ textAlign: 'center', maxWidth: 260 }}>
            Create a category first, then log transactions against its lines.
          </Text>
          <GradientButton
            label="Create a category"
            icon="add"
            onPress={() => router.replace('/category/new')}
          />
        </View>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title="Add transaction"
      icon="swap-horizontal-outline"
      iconColor={colors.accent}
      scroll
      footer={
        <GradientButton
          label="Save transaction"
          icon="checkmark"
          onPress={handleSave}
          disabled={!canSave}
        />
      }
    >
      {/*
        How the entry gets filled in: by hand, or from the bank's own message.

        A switch rather than a separate screen. The paste route reads the
        message INTO these same fields, so everything below it — the
        destination grid, the account, the note, the photo — works identically
        whichever way the amount arrived, and the user never has to leave a
        half-filled form to go and find the other one.
      */}
      <Segmented
        options={[
          { key: 'manual', label: 'Fill in', icon: 'create-outline' },
          { key: 'paste', label: 'Paste message', icon: 'chatbox-ellipses-outline' },
        ]}
        selectedKey={entryMode}
        onSelect={(key) => setEntryMode(key === 'paste' ? 'paste' : 'manual')}
      />

      {/*
        The paste box sits ABOVE the amount, in reading order: the message is
        the source, and the fields below it are what was read out of it. Kept
        MOUNTED (hidden, not unmounted) when switching back to manual so the
        pasted text and its parse survive a toggle — retyping a message the user
        already pasted is the one thing a mode switch must not cost.
      */}
      <View style={{ display: entryMode === 'paste' ? 'flex' : 'none', gap: space.md }}>
        <MessagePasteField
          value={messageText}
          onChangeText={setMessageText}
          onParsed={applyParsed}
          // Only read the pasteboard once this mode is actually chosen — an
          // "allow paste?" banner on a form the user opened to type in would be
          // an interruption they did not ask for.
          autoFillFromClipboard={entryMode === 'paste'}
          autoFocus={false}
          label="BANK MESSAGE"
        />
        <Text variant="caption" tone="muted">
          The amount and date fill in below — pick what it was for, then save.
        </Text>
      </View>

        {/* 1 · Amount — the number in hand, front and centre. */}
      <View style={{ paddingVertical: space.sm }}>
        <AmountField label="Amount" value={amount} onChangeText={setAmount} currency={useForeign ? foreignCode! : state.currency} />
      </View>

      {/* Which way it went — two tinted chips under the amount, NOT a second
          segmented control. The Fill in / Paste switch above already looks like
          one; drawn the same way, this read as another way of entering the form
          rather than as a fact about the money. Tinted by meaning (out in the
          danger tint, in in the paid green) and signed, so the choice reads
          at a glance and never by colour alone. */}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Which way the money went"
        style={{ flexDirection: 'row', justifyContent: 'center', gap: space.sm, marginTop: -space.sm }}
      >
        {(
          [
            { key: 'out', sign: '−', label: isIncomeLine ? 'Reversal' : 'Expense', fg: colors.danger, bg: colors.dangerSoft },
            { key: 'in', sign: '+', label: isIncomeLine ? 'Income' : 'Refund', fg: colors.completed, bg: colors.completedSoft },
          ] as const
        ).map((option) => {
          const selected = direction === option.key;
          return (
            <Pressable
              key={option.key}
              onPress={() => setDirectionChoice(option.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.label}
              hitSlop={6}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingVertical: 7,
                paddingHorizontal: space.md,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: selected ? option.fg : colors.hairlineStrong,
                backgroundColor: selected ? option.bg : 'transparent',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text
                variant="bodyStrong"
                color={selected ? option.fg : colors.inkMuted}
                style={{ fontSize: 15, lineHeight: 17 }}
              >
                {option.sign}
              </Text>
              <Text
                variant="small"
                color={selected ? option.fg : colors.inkSecondary}
                style={{ fontWeight: selected ? '700' : '500' }}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => setTransferOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Transfer between your accounts"
          hitSlop={6}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 7,
            paddingHorizontal: space.md,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.hairlineStrong,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Ionicons name="swap-horizontal" size={15} color={colors.inkSecondary} />
          <Text variant="small" color={colors.inkSecondary}>
            Transfer
          </Text>
        </Pressable>
      </View>

      {/* When it happened. Sits with the amount rather than under "More
          details" because it decides which month the entry counts toward —
          it is part of the record, not an optional extra. */}
      <DatePickerField label="Date" value={date} onChange={setDate} />

      {/* 2 · What it was for — a grid of categories that expand into their
          bills. Recognising a tile beats recalling a name, and it keeps the
          keyboard off screen entirely.

          The grid hides any category left with no selectable bills, so a Debt
          category holding only loan installments drops out on its own. */}
      <CategoryGridPicker
        categories={views.map((view) => ({
          id: view.category.id,
          name: view.category.name,
          color: view.category.color,
          icon: view.category.icon,
        }))}
        destinations={destinations.map(({ line, category }) => ({
          id: line.id,
          name: line.name,
          categoryId: category.id,
          plannedMinor: line.plannedMinor,
          icon: line.icon,
        }))}
        selectedId={subcategoryId}
        onSelect={selectLine}
        extraTile={{
          label: 'Manage',
          icon: 'options-outline',
          selected: false,
          onPress: () => setManageOpen(true),
        }}
      />

      {/* A summary of the pending new line, so the choice stays visible after
          the sheet closes and can be reopened to correct. */}
      {creatingNew && newName.trim() ? (
        <Pressable
          onPress={() => setNewSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`New line ${newName}. Tap to edit.`}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.md,
            padding: space.md,
            borderRadius: 12,
            borderWidth: 1.5,
            borderColor: colors.accent,
            backgroundColor: pressed ? colors.surfaceSunken : colors.accentSoft,
          })}
        >
          <Ionicons name="add-circle" size={20} color={colors.accent} />
          <View style={{ flex: 1 }}>
            <Text variant="small" style={{ fontWeight: '700' }} numberOfLines={1}>
              {newName.trim()}
            </Text>
            <Text variant="caption" tone="muted" numberOfLines={1}>
              New line in {newLineCategory?.name ?? 'a category'}
            </Text>
          </View>
          <Ionicons name="pencil" size={15} color={colors.accent} />
        </Pressable>
      ) : null}

      {/* The grid's trailing tile opens the plan editor: add, rename or delete
          categories and their bills without leaving the half-filled form. */}
      <ManagePlanSheet visible={manageOpen} onClose={() => setManageOpen(false)} />

      {/* Naming the line and choosing its home category, in a sheet rather
          than inline: it is a side quest off the main "log a transaction"
          flow, and inline fields pushed the real form down the screen. */}
      <NewLineSheet
        visible={newSheetOpen}
        categories={views.map((view) => view.category)}
        name={newName}
        categoryId={newLineCategory?.id ?? null}
        onClose={() => setNewSheetOpen(false)}
        onConfirm={(nextName, nextCategoryId) => {
          setNewName(nextName);
          setNewLineCategoryId(nextCategoryId);
          setSubcategoryId('__new__');
          setCardId(null);
          setNewSheetOpen(false);
        }}
      />

      {/* Planned-amount reminder, right under the choice it refers to. */}
      {selected ? (
        <Surface style={{ gap: space.xs }}>
          <Row justify="space-between">
            <Text variant="small" tone="secondary">
              Planned for this line
            </Text>
            <Text variant="figure">{formatMoney(selected.line.plannedMinor)}</Text>
          </Row>
        </Surface>
      ) : null}

      {/* Account it moved through — the shared picker, so "paid from" looks
          identical to "funded account" everywhere. */}
      <AccountField
        label={direction === 'in' ? 'Received into' : 'Paid from'}
        cards={state.cards}
        selectedId={effectiveCardId}
        onSelect={setCardId}
      />

      {foreignCode ? (
        <View style={{ gap: space.xs }}>
          <Segmented
            options={[
              { key: 'home', label: (state.currency || 'LKR').toUpperCase(), icon: 'cash-outline' },
              { key: 'foreign', label: foreignCode, icon: 'logo-usd' },
            ]}
            selectedKey={useForeign ? 'foreign' : 'home'}
            onSelect={(key) => setInForeign(key === 'foreign')}
          />
          {useForeign && (parseAmount(amount) ?? 0) > 0 ? (
            <Text variant="caption" tone="muted">
              {`${formatMoney(parseAmount(amount) ?? 0, { currency: foreignCode })} ≈ ${formatMoney(Math.round((parseAmount(amount) ?? 0) * state.usdRate))} at ${state.usdRate}`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {fuelPayment ? <MonthPaymentChoice month={month} /> : null}
      {fuelPayment ? <FuelChargeFields form={fuelForm} amountMinor={parseAmount(amount) ?? 0} date={date} /> : null}

      <HousePicker
        houses={state.houses}
        houseScoped={houseScoped}
        selectedHouseId={effectiveHouseId}
        onSelect={setHouseId}
      />

      {/* Paid/pending is the month's tick on a dated bill; an entry (budget
          line, refund, or a payment from another account) has no such tick. */}
      {selected && !isOngoing(selected.line.frequency) && !reversed && !(cardId && cardId !== lineCardId) ? (
        <StatusToggle value={status} onChange={setStatus} />
      ) : null}

      <LabeledField label="NOTE (OPTIONAL)">
        <View>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="What was this for?"
            placeholderTextColor={colors.inkMuted}
            multiline
            style={[inputStyle(colors, space), { minHeight: 56, textAlignVertical: 'top', paddingRight: CLEAR_INSET }]}
          />
          <ClearOverlay visible={note.length > 0} onClear={() => setNote('')} label="note" multiline />
        </View>
      </LabeledField>

      <ImageUploader label="Photo (optional)" value={imageUri} onChange={setImageUri} />

      {transferOpen ? (
        <TransferSheet
          visible
          onClose={() => {
            setTransferOpen(false);
            // Opened straight as a transfer: closing it leaves nothing to do here.
            if (prefill.type === 'transfer') closeModal();
          }}
          amountMinor={parseAmount(amount) ?? null}
          at={date}
          note={note || null}
          onSaved={() => {
            setTransferOpen(false);
            closeModal();
          }}
        />
      ) : null}
    </BottomSheet>
  );
}


/** A labelled block — the shared skeleton for every field on the screen. */
function LabeledField({ label, children }: { label: string; children: React.ReactNode }) {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      {children}
    </View>
  );
}


function inputStyle(colors: ReturnType<typeof useTheme>['colors'], space: ReturnType<typeof useTheme>['space']) {
  return {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.hairlineStrong,
    borderRadius: 12,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.ink,
  } as const;
}

/**
 * Name a new budget line and choose which category it joins.
 *
 * A sheet rather than inline fields: creating a line is a detour off the main
 * "log a transaction" flow, and having its two fields always mounted pushed the
 * amount, date and grid down the screen for everyone who never used them.
 *
 * Local state is seeded from the props each time it opens, so a half-finished
 * edit is discarded on cancel rather than leaking into the parent.
 */
function NewLineSheet({
  visible,
  categories,
  name,
  categoryId,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  categories: { id: string; name: string; color: string; icon: string }[];
  name: string;
  categoryId: string | null;
  onClose: () => void;
  onConfirm: (name: string, categoryId: string) => void;
}) {
  const { colors, radius, space } = useTheme();

  const [draftName, setDraftName] = useState(name);
  const [draftCategoryId, setDraftCategoryId] = useState(categoryId ?? categories[0]?.id ?? null);

  // Re-seed on each open so the sheet always reflects the committed values.
  React.useEffect(() => {
    if (visible) {
      setDraftName(name);
      setDraftCategoryId(categoryId ?? categories[0]?.id ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const canConfirm = draftName.trim().length > 0 && Boolean(draftCategoryId);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="New line"
      icon="add-circle-outline"
      iconColor={colors.accent}
      scroll
      footer={
        <GradientButton
          label="Add line"
          icon="checkmark"
          onPress={() => {
            if (draftCategoryId && canConfirm) onConfirm(draftName.trim(), draftCategoryId);
          }}
          disabled={!canConfirm}
        />
      }
    >
      <LabeledField label="WHAT IS IT?">
        <View>
          <TextInput
            value={draftName}
            onChangeText={setDraftName}
            placeholder="e.g. Groceries"
            placeholderTextColor={colors.inkMuted}
            autoFocus
            style={[inputStyle(colors, space), { paddingRight: CLEAR_INSET }]}
          />
          <ClearOverlay visible={draftName.length > 0} onClear={() => setDraftName('')} label="name" />
        </View>
      </LabeledField>

      <LabeledField label="ADD IT TO">
        <View style={{ gap: 6 }}>
          {categories.map((category) => {
            const chosen = category.id === draftCategoryId;
            return (
              <Pressable
                key={category.id}
                onPress={() => setDraftCategoryId(category.id)}
                accessibilityRole="radio"
                accessibilityState={{ selected: chosen }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  paddingVertical: 11,
                  paddingHorizontal: space.md,
                  borderRadius: radius.md,
                  borderWidth: 1.5,
                  borderColor: chosen ? category.color : colors.hairline,
                  backgroundColor: chosen
                    ? `${category.color}14`
                    : pressed
                      ? colors.surfaceSunken
                      : colors.surface,
                })}
              >
                <Ionicons
                  name={(category.icon ?? 'albums-outline') as keyof typeof Ionicons.glyphMap}
                  size={17}
                  color={category.color}
                />
                <Text variant="small" style={{ flex: 1, fontWeight: chosen ? '700' : '600' }}>
                  {category.name}
                </Text>
                {chosen ? (
                  <Ionicons name="checkmark-circle" size={18} color={category.color} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </LabeledField>
    </BottomSheet>
  );
}
