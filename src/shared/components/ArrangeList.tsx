import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { DragGrid } from '~/shared/components/DragGrid';
import { Row, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';

/*
 * Reordering a LIST, the same way "Your tools" reorders its grid.
 *
 * Every list in the app follows one flow:
 *   1. Hold a row (or tap "Arrange") — the list switches to arrange mode.
 *   2. Arrange mode shows every item as a short, uniform row with a handle,
 *      so the whole list fits on screen and the destination is visible.
 *   3. Hold-and-drag a row; the others slide out of its way. Each drop saves.
 *   4. Done returns to the normal list.
 *
 * Underneath it is `DragGrid` at one column — the single drag engine the app
 * has. Uniform rows are what make that engine simple and reliable: no measured
 * heights, no collapsing cards mid-drag.
 */

/** Arrange-mode state with a haptic tick on the way in. */
export function useArrangeMode(): [boolean, () => void, () => void] {
  const [arranging, setArranging] = useState(false);
  const start = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    setArranging(true);
  }, []);
  const stop = useCallback(() => setArranging(false), []);
  return [arranging, start, stop];
}

/**
 * A section heading's right-hand side: "Hold to arrange" as a hint, or Done
 * while arranging. Shown only when there is more than one item to move.
 */
export function ArrangeToggle({
  arranging,
  count,
  onStart,
  onDone,
}: {
  arranging: boolean;
  count: number;
  /** When given, the hint is also a button that starts arranging. */
  onStart?: () => void;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  if (arranging) {
    return (
      <Pressable onPress={onDone} hitSlop={10} accessibilityRole="button" accessibilityLabel="Done arranging">
        <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
          Done
        </Text>
      </Pressable>
    );
  }
  if (count < 2) return null;
  const hint = (
    <Text variant="caption" tone="muted">
      Hold to arrange
    </Text>
  );
  return onStart ? (
    <Pressable onPress={onStart} hitSlop={10} accessibilityRole="button" accessibilityLabel="Arrange">
      {hint}
    </Pressable>
  ) : (
    hint
  );
}

export interface ArrangeRowContent {
  leading?: React.ReactNode;
  title: string;
  subtitle?: string;
}

const ROW_HEIGHT = 64;
const ROW_GAP = 8;

/** The arrange-mode list: uniform rows, hold-and-drag, every drop saved. */
export function ArrangeList<T extends { id: string }>({
  items,
  onReorder,
  row,
}: {
  items: readonly T[];
  onReorder: (orderedIds: string[]) => void;
  row: (item: T) => ArrangeRowContent;
}) {
  const { colors, radius, space, shadow } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <DragGrid
        items={items}
        columns={1}
        cellHeight={ROW_HEIGHT + ROW_GAP}
        // Always "editing": we are already in arrange mode, so a short hold
        // picks a row up.
        editing
        onEditingChange={() => {}}
        onReorder={onReorder}
        wiggle={false}
        accessibilityLabel={(item) => row(item).title}
        renderCell={(item) => {
          const content = row(item);
          return (
            <View
              style={[
                {
                  height: ROW_HEIGHT,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  paddingHorizontal: space.md,
                  borderRadius: radius.lg,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.hairline,
                },
                shadow.card,
              ]}
            >
              {content.leading}
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {content.title}
                </Text>
                {content.subtitle ? (
                  <Text variant="caption" tone="muted" numberOfLines={1}>
                    {content.subtitle}
                  </Text>
                ) : null}
              </View>
              <Ionicons name="reorder-three" size={22} color={colors.inkMuted} />
            </View>
          );
        }}
      />
      <Row justify="center">
        <Text variant="caption" tone="muted">
          Drag to rearrange — each move is saved
        </Text>
      </Row>
    </View>
  );
}
