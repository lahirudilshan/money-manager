import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import type { Category } from '~/db/schema';
import { BillFields, useBillDraft } from '~/features/budget/components/BillFields';
import { BottomSheet, GradientButton } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppStore } from '~/store/useAppStore';

/**
 * Bottom-sheet for adding a bill to a known parent category.
 *
 * Organised the way you'd fill it: the amount is the hero at the top, then
 * what the bill is, which account pays it, and when. The parent category is
 * fixed in the header so it's never re-picked, and the Add button is pinned to
 * the bottom so it stays reachable above the keyboard on a long form.
 *
 * Used by the board's "+ bill" and by the Edit category sheet.
 */
export function AddBillSheet({
  category,
  income,
  onClose,
}: {
  category: Category | undefined;
  /** The Income category: the new line is an income, asked in income words. */
  income: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const state = useAppStore();

  // Re-seeded each time the sheet opens for a different category, so a draft
  // abandoned in one never appears in the next.
  const draft = useBillDraft({
    categoryDueDay: category?.dueDay,
    categoryCardId: category?.cardId,
    resetKey: category?.id ?? null,
    income,
  });

  function handleAdd() {
    if (!category || !draft.canSave) return;
    state.addSubcategory({ ...draft.toPatch(), categoryId: category.id });
    onClose();
  }

  return (
    <BottomSheet
      visible={Boolean(category)}
      onClose={onClose}
      title={category?.name ?? ''}
      eyebrow={income ? 'New income in' : 'New bill in'}
      icon={(category?.icon ?? 'albums-outline') as keyof typeof Ionicons.glyphMap}
      iconColor={category?.color ?? colors.accent}
      scroll
      footer={
        <GradientButton
          label={income ? 'Add income' : 'Add bill'}
          icon="add"
          onPress={handleAdd}
          disabled={!draft.canSave}
        />
      }
    >
      {/* Shared with the grid picker's manage sheet, so a bill describes the
          same things wherever it is created. */}
      <BillFields draft={draft} cards={state.cards} category={category} nameAutoFocus income={income} />
    </BottomSheet>
  );
}
