import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, Label, Text } from '~/shared/components/ui';
import type { LinkBoard } from '~/db/schema';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, childrenOf, parentOf, sortBoards } from '../logic/boards';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Pick a collection for a link: a strip of top-level collections, "Unsorted"
 * last and "New collection" at the end. Sub-collections stay hidden until the
 * user taps a collection that has them — only then does a second strip open
 * under it. Picking a sub closes the strip again, and the parent chip reads
 * "House › Tools", so one row is on screen at rest. Selection is a check +
 * weight, not colour alone.
 */
export function BoardPicker({
  boards,
  value,
  onChange,
  onNew,
  onNewSub,
  label = 'COLLECTION',
}: {
  boards: readonly LinkBoard[];
  value: string | null;
  onChange: (id: string | null) => void;
  onNew?: () => void;
  /** Make a sub-collection inside this top-level one. */
  onNewSub?: (parentId: string) => void;
  label?: string;
}) {
  const { colors, space } = useTheme();
  // The strips bleed past the sheet's gutter to the screen edge, so a chip is
  // cut by the edge (it reads as "scroll for more") rather than by padding,
  // and the first/last chip still clears the safe area.
  const insets = useSafeAreaInsets();
  const bleedLeft = space.lg + insets.left;
  const bleedRight = space.lg + insets.right;
  const tops = sortBoards(boards.filter((b) => !parentOf(b, boards)));
  const picked = value ? boards.find((b) => b.id === value) : undefined;
  const top = picked ? (parentOf(picked, boards) ?? picked) : undefined;
  const subs = top ? sortBoards(childrenOf(boards, top.id)) : [];
  const sub = picked && top && picked.id !== top.id ? picked : undefined;
  /** The collection whose sub-strip is open. Never open on arrival. */
  const [openId, setOpenId] = useState<string | null>(null);
  const open = top != null && openId === top.id && subs.length > 0;

  const pressTop = (board: LinkBoard, count: number) => {
    if (count === 0) {
      setOpenId(null);
      onChange(board.id);
      return;
    }
    // Tapping the open one again folds it away; otherwise it opens. Keep a
    // sub already chosen inside it rather than resetting to the parent.
    if (top?.id === board.id) {
      setOpenId(openId === board.id ? null : board.id);
    } else {
      setOpenId(board.id);
      onChange(board.id);
    }
  };
  const pickSub = (id: string) => {
    onChange(id);
    setOpenId(null);
  };

  // Keep the picked chip in view: a link opened inside "Ella" must show Ella
  // selected, even when it sits past the edge of its strip.
  const topRow = useRef<ScrollView>(null);
  const subRow = useRef<ScrollView>(null);
  const chipX = useRef(new Map<string, number>());
  useEffect(() => {
    const t = setTimeout(() => {
      const xTop = top ? chipX.current.get(`top:${top.id}`) : undefined;
      if (xTop != null) topRow.current?.scrollTo({ x: Math.max(0, xTop - 16), animated: true });
      const xSub = value && value !== top?.id ? chipX.current.get(`sub:${value}`) : undefined;
      // Leave room for the chip before it, so "None" isn't left half-cut at
      // the rail when an early sub-collection is picked.
      subRow.current?.scrollTo({ x: Math.max(0, (xSub ?? 0) - 120), animated: true });
    }, 60);
    return () => clearTimeout(t);
  }, [value, top?.id, boards.length, open]);
  const place = (key: string) => (e: { nativeEvent: { layout: { x: number } } }) => {
    chipX.current.set(key, e.nativeEvent.layout.x);
  };

  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      <ScrollView
        ref={topRow}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ marginHorizontal: -space.lg }}
        contentContainerStyle={{ gap: space.sm, paddingLeft: bleedLeft, paddingRight: bleedRight }}
      >
        {tops.map((board) => {
          const count = childrenOf(boards, board.id).length;
          const mine = top?.id === board.id;
          return (
            <BoardChip
              key={board.id}
              onLayout={place(`top:${board.id}`)}
              board={board}
              label={mine && sub && !open ? `${board.name} › ${sub.name}` : undefined}
              // While its strip is open the check lives down there, so exactly
              // one chip on screen is ever checked; the parent is only tinted.
              selected={mine && !open}
              onPath={mine && open}
              subCount={count}
              expanded={mine && open}
              onPress={() => pressTop(board, count)}
            />
          );
        })}
        <BoardChip
          board={null}
          selected={value === null}
          onPress={() => {
            setOpenId(null);
            onChange(null);
          }}
        />
        {onNew ? <NewChip label="New collection" onPress={onNew} /> : null}
      </ScrollView>

      {open && top ? (
        // A tree rail ties the sub-strip to its parent chip, the same rail
        // MoveSheet draws, instead of a second boxed panel.
        <View
          style={{
            marginLeft: space.lg,
            paddingLeft: space.md,
            borderLeftWidth: 2,
            borderLeftColor: colors.hairlineStrong,
            gap: space.sm,
          }}
        >
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {`Inside ${top.name}`}
          </Text>
          <ScrollView
            ref={subRow}
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ marginRight: -space.lg }}
            contentContainerStyle={{ gap: space.sm, paddingRight: bleedRight }}
          >
            <BoardChip
              compact
              board={top}
              label="None"
              icon="remove-circle-outline"
              selected={value === top.id}
              onPress={() => pickSub(top.id)}
            />
            {subs.map((board) => (
              <BoardChip
                compact
                key={board.id}
                onLayout={place(`sub:${board.id}`)}
                board={board}
                selected={value === board.id}
                onPress={() => pickSub(board.id)}
              />
            ))}
            {onNewSub ? <NewChip compact label="New" onPress={() => onNewSub(top.id)} /> : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

function BoardChip({
  board,
  selected,
  onPress,
  label,
  icon,
  onPath = false,
  compact = false,
  subCount = 0,
  expanded = false,
  onLayout,
}: {
  onLayout?: (e: { nativeEvent: { layout: { x: number } } }) => void;
  board: LinkBoard | null;
  selected: boolean;
  onPress: () => void;
  label?: string;
  icon?: IconName;
  /** Parent of the picked sub-collection: tinted, but not checked. */
  onPath?: boolean;
  /** Sub-collection size: one step smaller than the top strip. */
  compact?: boolean;
  subCount?: number;
  /** Its sub-strip is open (drives the chevron). */
  expanded?: boolean;
}) {
  const { colors, mode, radius, space } = useTheme();
  const kind = boardKind(board?.kind);
  const color = board ? (board.color ?? kind.color) : colors.inkSecondary;
  const wash = board ? washFor(color, mode) : colors.surfaceSunken;
  const ink = board ? readableOn(color, wash) : colors.inkSecondary;
  const tinted = selected || onPath;
  const name = label ?? (board ? board.name : 'Unsorted');
  const iconSize = compact ? 13 : 15;
  return (
    <Pressable
      onPress={onPress}
      onLayout={onLayout}
      accessibilityRole="radio"
      accessibilityState={{ selected, ...(subCount ? { expanded } : null) }}
      accessibilityLabel={`${name}${subCount ? `, ${subCount} sub-collections` : ''}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        height: compact ? 32 : 38,
        paddingHorizontal: compact ? space.md - 2 : space.md,
        borderRadius: radius.pill,
        backgroundColor: tinted ? wash : colors.surface,
        borderWidth: 1,
        borderColor: selected ? ink : tinted ? wash : colors.hairline,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {/* Selection is a check + weight, not colour alone. */}
      <Ionicons
        name={selected ? 'checkmark-circle' : (icon ?? ((board ? (board.icon ?? kind.icon) : 'file-tray-outline') as IconName))}
        size={iconSize}
        color={tinted ? ink : colors.inkSecondary}
      />
      <Text
        variant={compact ? 'caption' : 'small'}
        color={tinted ? ink : colors.ink}
        style={{ fontWeight: tinted ? '700' : '600' }}
        numberOfLines={1}
      >
        {name}
      </Text>
      {subCount > 0 ? (
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={13} color={tinted ? ink : colors.inkMuted} />
      ) : null}
    </Pressable>
  );
}

function NewChip({ label, onPress, compact = false }: { label: string; onPress: () => void; compact?: boolean }) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={compact ? 'New sub-collection' : label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        height: compact ? 32 : 38,
        paddingHorizontal: compact ? space.md - 2 : space.md,
        borderRadius: radius.pill,
        backgroundColor: pressed ? colors.accentSoft : 'transparent',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: colors.hairlineStrong,
      })}
    >
      <Ionicons name="add" size={compact ? 14 : 16} color={colors.accentInk} />
      <Text variant={compact ? 'caption' : 'small'} color={colors.accentInk} style={{ fontWeight: '700' }}>
        {label}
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
  // Each top-level collection, then its sub-collections indented under it.
  const rows: { board: LinkBoard | null; sub: boolean }[] = [];
  for (const top of sortBoards(boards.filter((b) => !parentOf(b, boards)))) {
    rows.push({ board: top, sub: false });
    for (const child of sortBoards(childrenOf(boards, top.id))) rows.push({ board: child, sub: true });
  }
  rows.push({ board: null, sub: false });
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Move to collection" eyebrow={title} icon="swap-horizontal-outline" scroll>
      <View style={{ gap: 2 }}>
        {rows.map(({ board, sub }) => {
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
                paddingVertical: sub ? space.sm : space.md,
                marginLeft: sub ? space.xxl : 0,
                borderLeftWidth: sub ? 2 : 0,
                borderLeftColor: colors.hairlineStrong,
                borderRadius: 12,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                opacity: here ? 0.5 : 1,
              })}
            >
              <View style={{ width: sub ? 30 : 36, height: sub ? 30 : 36, borderRadius: sub ? 9 : 11, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons
                  name={(board ? (board.icon ?? kind.icon) : 'file-tray-outline') as IconName}
                  size={sub ? 15 : 18}
                  color={board ? readableOn(color, wash) : colors.inkSecondary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{board?.name ?? 'Unsorted'}</Text>
                <Text variant="caption" tone="secondary">
                  {here
                    ? 'It is here now'
                    : board
                      ? sub
                        ? `In ${parentOf(board, boards)?.name ?? ''}`
                        : childrenOf(boards, board.id).length > 0
                          ? `${kind.label} · ${childrenOf(boards, board.id).length} inside`
                          : kind.label
                      : 'Not in any collection'}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}
