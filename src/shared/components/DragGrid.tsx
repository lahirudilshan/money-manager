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

const SPRING = { damping: 18, stiffness: 220, mass: 0.6 };

/**
 * An iPhone-style icon grid you hold to rearrange — "Your tools" on Home and
 * the category picker both use it.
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
}) {
  const [width, setWidth] = useState(0);
  const cellWidth = useSharedValue(0);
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
      const w = event.nativeEvent.layout.width;
      setWidth(w);
      cellWidth.value = w / columns;
    },
    [cellWidth, columns],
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
  cellWidth: SharedValue<number>;
  onTap: () => void;
  onStart: () => void;
  onCommit: (ordered: string[]) => void;
  label: string;
  children: React.ReactNode;
}) {
  const x = useSharedValue((initialSlot % columns) * cellWidth.value);
  const y = useSharedValue(Math.floor(initialSlot / columns) * cellHeight);
  const active = useSharedValue(false);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const wiggle = useSharedValue(0);

  /* Glide to the slot whenever it changes — unless this is the held cell. */
  useAnimatedReaction(
    () => ({ slot: slots.value[id] ?? initialSlot, w: cellWidth.value }),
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
  );

  /* The arranging wiggle, offset per cell so they don't rock in unison. */
  useEffect(() => {
    if (editing) {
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
  }, [editing, wiggle, initialSlot]);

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
      const w = cellWidth.value;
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
      const next: Record<string, number> = {};
      for (const key of Object.keys(current)) {
        const p = current[key];
        if (key === id) next[key] = target;
        else if (from < target && p > from && p <= target) next[key] = p - 1;
        else if (from > target && p >= target && p < from) next[key] = p + 1;
        else next[key] = p;
      }
      slots.value = next;
    })
    .onFinalize(() => {
      if (!active.value) return;
      active.value = false;
      const slot = slots.value[id] ?? initialSlot;
      x.value = withSpring((slot % columns) * cellWidth.value, SPRING);
      y.value = withSpring(Math.floor(slot / columns) * cellHeight, SPRING);

      const current = slots.value;
      const ordered: string[] = [];
      for (const key of Object.keys(current)) ordered[current[key]] = key;
      runOnJS(onCommit)(ordered.filter(Boolean));
    });

  const tap = Gesture.Tap().onEnd((_event, success) => {
    if (success) runOnJS(onTap)();
  });

  const gesture = Gesture.Race(pan, tap);

  const style = useAnimatedStyle(() => ({
    position: 'absolute',
    left: 0,
    top: 0,
    width: cellWidth.value,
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
