import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { AccountField } from '~/features/accounts/components/AccountPicker';
import { CategoryGridPicker } from '~/features/budget/components/CategoryGridPicker';
import { SplitEditor } from '~/features/budget/components/SplitEditor';
import { toSavedParts, validateSplit, type SplitPart } from '~/features/budget/logic/splits';
import { FuelChargeFields, useFuelDraft } from '~/features/fuel/components/FuelChargeFields';
import { fuelShare, isFuelLine, namesFuel } from '~/features/fuel/logic/fuelCharge';
import type { FuelChoice } from '~/features/fuel/services/fuelCharges';
import { fuelEntryRepo, transactionSplitRepo } from '~/db/repositories';
import type { Transaction } from '~/db/schema';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { Field } from '~/shared/components/forms';
import { ImageUploader } from '~/shared/components/ImageUploader';
import { BottomSheet, Button, GradientButton, Label, Row, Text } from '~/shared/components/ui';
import { formatAmountInput, formatMoney, parseAmount } from '~/shared/lib/money';
import { parseEnabled } from '~/shared/lib/miniApps';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppStore } from '~/store/useAppStore';

/**
 * Edit one existing entry: what it was, how much, when, what it is filed
 * under and which account it moved through.
 *
 * Shared by the bill page and the transaction detail (Activity), so a
 * payment is corrected the same way wherever it was found.
 *
 * Deliberately the same three fields as the add sheet, so correcting an entry
 * and creating one are the same task. Seeded per open from the row being edited,
 * and it writes through `updateTransaction` — which re-derives the period from
 * the date, so moving an entry into another month files it there.
 */
export function EditTransactionSheet({
  txn,
  onClose,
  onSave,
  onDelete,
}: {
  txn: Transaction;
  onClose: () => void;
  onSave: (patch: {
    name: string;
    /** Signed as stored: a refund stays negative. */
    amountMinor: number;
    /** Set only when the user moved it to another bill. */
    subcategoryId?: string;
    /** Set only when the account was changed (null = the bill's own). */
    cardId?: string | null;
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
  // Edited as a positive figure; the sign (refund / reversal) is kept on save.
  const sign = txn.amountMinor < 0 ? -1 : 1;
  const [amount, setAmount] = useState(formatAmountInput(String(Math.abs(txn.amountMinor) / 100)));
  const [lineId, setLineId] = useState(txn.subcategoryId);
  const [pickingLine, setPickingLine] = useState(false);
  const [accountId, setAccountId] = useState<string | null | undefined>(undefined);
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
  const storedSplits = useMemo(() => transactionSplitRepo.byTransaction(txn.id), [txn.id]);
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
  const line = state.subcategories.find((l) => l.id === lineId);
  const lineCategory = line ? state.categories.find((c) => c.id === line.categoryId) : undefined;
  // Moving between bills of the same kind only: an expense never becomes income here.
  const lineType = state.subcategories.find((l) => l.id === txn.subcategoryId)?.type ?? 'expense';
  const lineGridDestinations = useMemo(
    () =>
      state.subcategories
        .filter((sub) => sub.type === lineType)
        .map((sub) => ({ id: sub.id, name: sub.name, categoryId: sub.categoryId, plannedMinor: sub.plannedMinor, icon: sub.icon })),
    [state.subcategories, lineType],
  );
  const lineGridCategories = useMemo(() => {
    const ids = new Set(lineGridDestinations.map((d) => d.categoryId));
    return state.categories.filter((c) => ids.has(c.id)).map((c) => ({ id: c.id, name: c.name, color: c.color, icon: c.icon }));
  }, [lineGridDestinations, state.categories]);
  const accountCards = useMemo(() => state.cards.filter((c) => !c.archivedAt), [state.cards]);
  const shownAccountId = accountId !== undefined ? accountId : (txn.cardId ?? line?.cardId ?? lineCategory?.cardId ?? null);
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
  const canSave = !(askVehicle && fuelForm.error) && name.trim().length > 0 && amountMinor > 0 && (!splitting || splitValidation.valid);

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
                amountMinor: amountMinor * sign,
                ...(lineId !== txn.subcategoryId && !splitting ? { subcategoryId: lineId } : {}),
                ...(accountId !== undefined && accountId !== (txn.cardId ?? null) ? { cardId: accountId } : {}),
                date,
                note: note.trim() || null,
                fuel: askVehicle && !linkedFill ? fuelForm.choice : undefined,
                imageUri,
                // Only when the editor was actually used: `undefined` leaves any
                // stored split alone, `[]` deliberately removes it.
                splits: splitting ? toSavedParts(splitParts) : storedSplits.length > 0 ? [] : undefined,
              })
            }
          />
        </View>
      }
    >
      <Field label="What was it?" value={name} onChangeText={setName} />
      <Field label="Amount" value={amount} onChangeText={setAmount} money placeholder="0" />
      <DatePickerField label="Date" value={date} onChange={setDate} />

      {/* What it is filed under — tap to move it to another bill. A split
          names its bills part by part below instead. */}
      {!splitting ? (
        <View style={{ gap: space.sm }}>
          <Label>CATEGORY</Label>
          <Pressable
            onPress={() => setPickingLine(true)}
            accessibilityRole="button"
            accessibilityLabel={`Filed under ${line?.name ?? 'nothing'}. Change`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              padding: space.md,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.hairline,
              backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
            })}
          >
            <Ionicons
              name={(line?.icon ?? lineCategory?.icon ?? 'pricetag-outline') as never}
              size={18}
              color={lineCategory?.color ?? colors.accent}
            />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {line?.name ?? 'Not set'}
              </Text>
              {lineCategory && lineCategory.name !== line?.name ? (
                <Text variant="caption" tone="secondary">
                  {lineCategory.name}
                </Text>
              ) : null}
            </View>
            <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
              Change
            </Text>
          </Pressable>
        </View>
      ) : null}

      <AccountField
        label={sign < 0 || lineType === 'income' ? 'ACCOUNT IT CAME INTO' : 'PAID FROM'}
        cards={accountCards}
        selectedId={shownAccountId}
        onSelect={setAccountId}
      />

      {askVehicle ? (
        <FuelChargeFields
          form={fuelForm}
          amountMinor={splitting ? fuelShare(amountMinor, splitParts, fuelLineIds) : amountMinor}
          date={date}
          linked={linkedFill}
        />
      ) : null}
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="Anything worth remembering?" multiline />

      {/* `deleteOnReplace={false}` — the stored row still points at the old
          file until Save, so removing it here would break that record if the
          user backed out. */}
      <ImageUploader label="Slip / receipt" value={imageUri} onChange={setImageUri} deleteOnReplace={false} size={140} />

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
      <BottomSheet
        visible={pickingLine}
        onClose={() => setPickingLine(false)}
        title="Move to"
        icon="pricetag-outline"
        iconColor={colors.accent}
        scroll
      >
        <CategoryGridPicker
          categories={lineGridCategories}
          destinations={lineGridDestinations}
          selectedId={lineId}
          onSelect={(id) => {
            setLineId(id);
            setPickingLine(false);
          }}
        />
      </BottomSheet>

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
          selectedId={splitParts.find((part) => part.key === pickingPartKey)?.subcategoryId ?? null}
          onSelect={(destinationId) => {
            setSplitParts((current) =>
              current.map((part) => (part.key === pickingPartKey ? { ...part, subcategoryId: destinationId } : part)),
            );
            setPickingPartKey(null);
          }}
        />
      </BottomSheet>
    </BottomSheet>
  );
}
