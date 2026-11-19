import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { BottomSheet, Label, Text } from '~/shared/components/ui';
import type { LinkBoard } from '~/db/schema';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, sortBoards } from '../logic/boards';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Pick a board for a link: a horizontal strip of board chips, "Unsorted"
 * first and "New board" last. Selection is fill + weight, not colour alone.
 */
export function BoardPicker({
  boards,
  value,
  onChange,
  onNew,
  label = 'COLLECTION',
}: {
  boards: readonly LinkBoard[];
  value: string | null;
  onChange: (id: string | null) => void;
  onNew?: () => void;
  label?: string;
}) {
  const { space } = useTheme();
  const ordered = sortBoards(boards);
  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}
      >
        {ordered.map((board) => (
          <BoardChip key={board.id} board={board} selected={value === board.id} onPress={() => onChange(board.id)} />
        ))}
        <BoardChip board={null} selected={value === null} onPress={() => onChange(null)} />
        {onNew ? <NewChip onPress={onNew} /> : null}
      </ScrollView>
    </View>
  );
}

function BoardChip({ board, selected, onPress }: { board: LinkBoard | null; selected: boolean; onPress: () => void }) {
  const { colors, mode, radius, space } = useTheme();
  const kind = boardKind(board?.kind);
  const color = board ? (board.color ?? kind.color) : colors.inkSecondary;
  const wash = board ? washFor(color, mode) : colors.surfaceSunken;
  const ink = board ? readableOn(color, wash) : colors.inkSecondary;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={board ? board.name : 'Unsorted'}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        backgroundColor: selected ? wash : colors.surface,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? ink : colors.hairlineStrong,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name={(board ? (board.icon ?? kind.icon) : 'file-tray-outline') as IconName} size={15} color={ink} />
      <Text variant="small" color={selected ? ink : colors.ink} style={{ fontWeight: selected ? '800' : '600' }}>
        {board ? board.name : 'Unsorted'}
      </Text>
    </Pressable>
  );
}

function NewChip({ onPress }: { onPress: () => void }) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="New collection"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: colors.hairlineStrong,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name="add" size={15} color={colors.accentInk} />
      <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
        New collection
      </Text>
    </Pressable>
  );
}

/** "Move to…" as a sheet: one row per board. */
export function MoveSheet({
  visible,
  boards,
  current,
  title,
  onClose,
  onPick,
}: {
  visible: boolean;
  boards: readonly LinkBoard[];
  current: string | null;
  title: string;
  onClose: () => void;
  onPick: (id: string | null) => void;
}) {
  const { colors, mode, space } = useTheme();
  const rows: (LinkBoard | null)[] = [...sortBoards(boards), null];
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Move to collection" eyebrow={title} icon="swap-horizontal-outline" scroll>
      <View style={{ gap: 2 }}>
        {rows.map((board) => {
          const kind = boardKind(board?.kind);
          const color = board ? (board.color ?? kind.color) : colors.inkSecondary;
          const wash = board ? washFor(color, mode) : colors.surfaceSunken;
          const id = board?.id ?? null;
          const here = id === current;
          return (
            <Pressable
              key={id ?? 'unsorted'}
              onPress={() => onPick(id)}
              disabled={here}
              accessibilityRole="button"
              accessibilityState={{ disabled: here }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                padding: space.md,
                borderRadius: 12,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                opacity: here ? 0.5 : 1,
              })}
            >
              <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons
                  name={(board ? (board.icon ?? kind.icon) : 'file-tray-outline') as IconName}
                  size={18}
                  color={board ? readableOn(color, wash) : colors.inkSecondary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{board?.name ?? 'Unsorted'}</Text>
                <Text variant="caption" tone="secondary">
                  {here ? 'It is here now' : board ? kind.label : 'Not in any collection'}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}
