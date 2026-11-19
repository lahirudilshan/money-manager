import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Text } from '~/shared/components/ui';
import { miniAppById, parseEnabled, type MiniAppId } from '~/shared/lib/miniApps';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Run an action that needs add-ons switched on. When any is off, ask once —
 * naming them — and switch them on before running it. Nothing is switched on
 * behind the user's back, and nothing they shared is dropped.
 */
export function useWithAddOns() {
  // Select the stored string, not a parsed Set: a new Set on every read
  // counts as a change, and the screen re-renders forever.
  const raw = useAppSelector((s) => s.miniApps);
  const enabled = useMemo(() => parseEnabled(raw), [raw]);
  const { setMiniAppEnabled } = useAppActions();
  const withAddOns = useCallback(
    (ids: readonly MiniAppId[], run: () => void) => {
      const off = ids.filter((id) => !enabled.has(id));
      if (off.length === 0) {
        run();
        return;
      }
      const names = off.map((id) => miniAppById(id)?.name ?? id).join(' and ');
      Alert.alert(`Turn on ${names}?`, 'You can turn it off again in Settings, under Add-ons.', [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Turn on',
          onPress: () => {
            off.forEach((id) => setMiniAppEnabled(id, true));
            run();
          },
        },
      ]);
    },
    [enabled, setMiniAppEnabled],
  );
  return withAddOns;
}

/** Whether an add-on is on — for the small "Off" mark on a choice. */
export function useAddOnOn(id: MiniAppId): boolean {
  const on = useAppSelector((s) => parseEnabled(s.miniApps).has(id));
  return on;
}

/**
 * One thing to do with what was shared: an icon in the add-on's colour, what
 * it does, and an "Off" mark when its add-on is not switched on yet.
 */
export function ShareChoice({
  icon,
  color,
  title,
  subtitle,
  off = false,
  ai = false,
  onPress,
}: {
  icon: IconName;
  color: string;
  title: string;
  subtitle: string;
  off?: boolean;
  ai?: boolean;
  onPress: () => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const wash = washFor(color, mode);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${subtitle}${off ? '. Turns on its add-on' : ''}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: space.md,
        borderRadius: radius.lg,
        backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
        borderWidth: 1,
        borderColor: colors.hairline,
      })}
    >
      <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={22} color={readableOn(color, wash)} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {title}
          </Text>
          {ai ? <Ionicons name="sparkles" size={13} color={colors.accentInk} accessibilityLabel="Uses AI" /> : null}
        </View>
        <Text variant="caption" tone="secondary" numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      {off ? (
        <View style={{ paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.surfaceSunken }}>
          <Text variant="label" tone="muted">
            OFF
          </Text>
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      )}
    </Pressable>
  );
}
