import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * THE filter chip. One shape for every filter row: pill, optional icon,
 * label, optional count, optional chevron when it opens a picker.
 *
 * `tone` colours the icon (and the count when unselected) so a status filter
 * reads at a glance — red for overdue, amber for due soon — without the chip
 * itself shouting. Selected is always the accent wash, so "which one is on"
 * never depends on the tone.
 */
export function FilterChip({
  label,
  selected,
  onPress,
  icon,
  tone,
  count,
  dropdown = false,
  fill = false,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: string;
  tone?: string;
  count?: number;
  dropdown?: boolean;
  /** Share a fixed row equally with its siblings (no chevron, label truncates). */
  fill?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const ink = selected ? colors.accentInk : colors.ink;
  const iconInk = selected ? colors.accentInk : (tone ?? colors.inkSecondary);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count != null ? `${label}, ${count}` : label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 8,
        paddingHorizontal: fill ? space.sm : space.md,
        ...(fill ? { flex: 1, minWidth: 0, justifyContent: 'center' as const } : null),
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.hairline,
        backgroundColor: selected ? colors.accentSoft : colors.surface,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {icon ? <Ionicons name={icon as never} size={14} color={iconInk} /> : null}
      <Text
        variant="small"
        color={ink}
        numberOfLines={1}
        style={{ fontWeight: selected ? '700' : '600', flexShrink: fill ? 1 : 0 }}
      >
        {label}
      </Text>
      {count != null ? (
        <View
          style={{
            minWidth: 20,
            paddingHorizontal: 6,
            paddingVertical: 1,
            borderRadius: radius.pill,
            alignItems: 'center',
            backgroundColor: selected ? colors.surface : colors.surfaceSunken,
          }}
        >
          <Text
            variant="caption"
            color={selected ? colors.accentInk : colors.inkSecondary}
            style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}
          >
            {count}
          </Text>
        </View>
      ) : null}
      {dropdown && !fill ? <Ionicons name="chevron-down" size={13} color={iconInk} /> : null}
    </Pressable>
  );
}

/**
 * A horizontally scrolling row of chips that bleeds to the screen edge.
 * `wrap` lays them out in lines instead, so every chip stays in view —
 * use it where chips are things the user switched on (active filters).
 * `wrap="fill"` is one fixed line whose `fill` chips split the width equally.
 */
export function FilterRow({ children, wrap = false }: { children: React.ReactNode; wrap?: boolean | 'fill' }) {
  const { space } = useTheme();
  if (wrap === 'fill') {
    return <View style={{ flexDirection: 'row', gap: space.sm }}>{children}</View>;
  }
  if (wrap) {
    return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>;
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -space.lg, flexGrow: 0 }}
      contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }}
    >
      {children}
    </ScrollView>
  );
}
