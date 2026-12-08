import React, { useCallback, useEffect, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { moveSlot, orderFromSlots } from '~/shared/lib/reorder';

const SPRING = { damping: 18, stiffness: 220, mass: 0.6 };

/**
 * THE drag-to-reorder for the whole app. An iPhone-style grid you hold to
 * rearrange — "Your tools" on Home and the category picker — and, at
 * `columns={1}`, every reorderable list (through `ArrangeList`).
 *
 * Hold a cell to start arranging: the cells wiggle and the held one follows
 * the finger, the others sliding out of its way. Each drop is reported through
 * `onReorder` (the caller saves it). Tap Done — owned by the caller via
 * `editing` — to stop.
 *
 * Every cell is ABSOLUTELY positioned from a shared `slot` map, never by flex.
 * React's render order therefore never moves anything on screen, so the
 * re-render that follows a saved reorder cannot flicker — the cells are
 * already where the new order puts them.
 */
export function DragGrid<T extends { id: string }>({
  items,
  columns,
  cellHeight,
  editing,
  onEditingChange,
  onPress,
  onReorder,
  renderCell,
  accessibilityLabel,
  wiggle = true,
}: {
  items: readonly T[];
  columns: number;
  cellHeight: number;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** A tap outside arranging mode. Taps while arranging do nothing. */
  onPress?: (item: T) => void;
  onReorder: (orderedIds: string[]) => void;
  renderCell: (item: T) => React.ReactNode;
  accessibilityLabel: (item: T) => string;
  /** The arranging wiggle. Off for full-width rows, where it reads as a wobble. */
  wiggle?: boolean;
}) {
  const [width, setWidth] = useState(0);
  /*
   * A plain number, not a shared value: a JS-thread write to a shared value in
   * onLayout could leave the UI thread reading 0, drawing every cell 0pt wide.
   */
  const cellWidth = width / columns;
  const slots = useSharedValue<Record<string, number>>({});

  const idsKey = items.map((item) => item.id).join(',');
  /*
   * Re-seeded whenever the incoming order changes — an item added or removed,
   * a sync bringing another device's arrangement, or our own saved drop
   * echoing back (which writes exactly the slots already in place).
   */
  useEffect(() => {
    const next: Record<string, number> = {};
    idsKey.split(',').forEach((id, index) => {
      if (id) next[id] = index;
    });
    slots.value = next;
  }, [idsKey, slots]);

  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      setWidth(event.nativeEvent.layout.width);
    },
    [],
  );

  const rows = Math.max(1, Math.ceil(items.length / columns));
  const count = items.length;

  const commit = useCallback(
    (ordered: string[]) => {
      if (ordered.join(',') !== idsKey) onReorder(ordered);
    },
    [idsKey, onReorder],
  );

  const startEditing = useCallback(() => {
    if (!editing) onEditingChange(true);
  }, [editing, onEditingChange]);

  return (
    <View onLayout={onLayout} style={{ height: rows * cellHeight }}>
      {width > 0
        ? items.map((item, index) => (
            <Cell
              key={item.id}
              id={item.id}
              initialSlot={index}
              count={count}
              columns={columns}
              cellHeight={cellHeight}
              editing={editing}
              wiggle={wiggle}
              slots={slots}
              cellWidth={cellWidth}
              onTap={() => {
                if (!editing) onPress?.(item);
              }}
              onStart={startEditing}
              onCommit={commit}
              label={accessibilityLabel(item)}
            >
              {renderCell(item)}
            </Cell>
          ))
        : null}
    </View>
  );
}

function Cell({
  id,
  initialSlot,
  count,
  columns,
  cellHeight,
  editing,
  slots,
  cellWidth,
  wiggle: wiggles,
  onTap,
  onStart,
  onCommit,
  label,
  children,
}: {
  id: string;
  initialSlot: number;
  count: number;
  columns: number;
  cellHeight: number;
  editing: boolean;
  slots: SharedValue<Record<string, number>>;
  cellWidth: number;
  wiggle: boolean;
  onTap: () => void;
  onStart: () => void;
  onCommit: (ordered: string[]) => void;
  label: string;
  children: React.ReactNode;
}) {
  const x = useSharedValue((initialSlot % columns) * cellWidth);
  const y = useSharedValue(Math.floor(initialSlot / columns) * cellHeight);
  const active = useSharedValue(false);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const wiggle = useSharedValue(0);

  /* Glide to the slot whenever it changes — unless this is the held cell. */
  useAnimatedReaction(
    () => ({ slot: slots.value[id] ?? initialSlot, w: cellWidth }),
    (now, before) => {
      if (active.value) return;
      const tx = (now.slot % columns) * now.w;
      const ty = Math.floor(now.slot / columns) * cellHeight;
      // First paint and a width change (rotation) snap; a reorder slides.
      if (!before || before.w !== now.w) {
        x.value = tx;
        y.value = ty;
      } else if (before.slot !== now.slot) {
        x.value = withSpring(tx, SPRING);
        y.value = withSpring(ty, SPRING);
      }
    },
    [cellWidth, columns, cellHeight, initialSlot, id],
  );

  /* The arranging wiggle, offset per cell so they don't rock in unison. */
  useEffect(() => {
    if (editing && wiggles) {
      const phase = initialSlot % 2 === 0 ? 1 : -1;
      wiggle.value = withRepeat(
        withSequence(
          withTiming(1.6 * phase, { duration: 110 }),
          withTiming(-1.6 * phase, { duration: 110 }),
        ),
        -1,
        true,
      );
    } else {
      cancelAnimation(wiggle);
      wiggle.value = withTiming(0, { duration: 90 });
    }
  }, [editing, wiggles, wiggle, initialSlot]);

  const pan = Gesture.Pan()
    .enabled(count > 1)
    // Quicker to pick up once already arranging, like the home screen.
    .activateAfterLongPress(editing ? 120 : 350)
    .onStart(() => {
      active.value = true;
      startX.value = x.value;
      startY.value = y.value;
      runOnJS(onStart)();
    })
    .onUpdate((event) => {
      const w = cellWidth;
      const nx = startX.value + event.translationX;
      const ny = startY.value + event.translationY;
      x.value = nx;
      y.value = ny;

      const rowCount = Math.ceil(count / columns);
      const col = Math.min(columns - 1, Math.max(0, Math.round(nx / w)));
      const row = Math.min(rowCount - 1, Math.max(0, Math.round(ny / cellHeight)));
      const target = Math.min(count - 1, row * columns + col);

      const current = slots.value;
      const from = current[id];
      if (from === undefined || target === from) return;

      // Shift everything between the old and new slot by one, like iOS.
      slots.value = moveSlot(current, id, target);
    })
    .onFinalize(() => {
      if (!active.value) return;
      active.value = false;
      const slot = slots.value[id] ?? initialSlot;
      x.value = withSpring((slot % columns) * cellWidth, SPRING);
      y.value = withSpring(Math.floor(slot / columns) * cellHeight, SPRING);

      runOnJS(onCommit)(orderFromSlots(slots.value));
    });

  const tap = Gesture.Tap().onEnd((_event, success) => {
    if (success) runOnJS(onTap)();
  });

  const gesture = Gesture.Race(pan, tap);

  const style = useAnimatedStyle(() => ({
    position: 'absolute',
    left: 0,
    top: 0,
    width: cellWidth,
    height: cellHeight,
    zIndex: active.value ? 10 : 0,
    transform: [
      { translateX: x.value },
      { translateY: y.value },
      { scale: withTiming(active.value ? 1.12 : 1, { duration: 120 }) },
      { rotate: `${active.value ? 0 : wiggle.value}deg` },
    ],
    opacity: active.value ? 0.92 : 1,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={style}
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint="Hold to rearrange"
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={() => onTap()}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  );
}
