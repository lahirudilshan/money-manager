import React, { useEffect } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { shadow } from '~/shared/theme';
import { useUndo } from '~/shared/lib/undo';

const VISIBLE_MS = 7000;

/**
 * The "Removed · Undo" bar. Mounted once at the root.
 *
 * Drawn in a FullWindowOverlay on iOS so it shows above native sheets too —
 * most removals happen inside one (the statement, a payment), and a bar under
 * the sheet would be invisible exactly when it is needed.
 */
export function UndoBar() {
  const offer = useUndo((s) => s.offer);
  const dismiss = useUndo((s) => s.dismiss);
  const undo = useUndo((s) => s.undo);
  const insets = useSafeAreaInsets();
  const { colors, space, radius, mode } = useTheme();

  useEffect(() => {
    if (!offer) return;
    const timer = setTimeout(dismiss, VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [offer?.key, dismiss]);

  if (!offer) return null;

  const bar = (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 84, alignItems: 'center' }}
    >
      <View
        accessibilityLiveRegion="polite"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          marginHorizontal: space.lg,
          padding: space.md,
          borderRadius: radius.lg,
          borderWidth: 1,
          // Lifted a step above everything around it — in dark mode the raised
          // surface alone sank into the cards behind, so the bar takes the
          // strong hairline tone, edged in the accent so it reads as an action.
          borderColor: offer.failed ? colors.danger : colors.accent,
          backgroundColor: mode === 'dark' ? colors.hairlineStrong : colors.surfaceRaised,
          maxWidth: 520,
          alignSelf: 'stretch',
          ...shadow.lifted,
        }}
      >
        {/* Soft tile, like every other icon in the app: pale wash, coloured glyph. */}
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: offer.failed ? colors.dangerSoft : colors.completedSoft,
          }}
        >
          <Ionicons name={offer.failed ? 'alert' : 'checkmark'} size={18} color={offer.failed ? colors.danger : colors.completed} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="small" style={{ fontWeight: '700' }} numberOfLines={2}>
            {offer.message}
          </Text>
          {offer.detail ? (
            <Text variant="caption" tone="secondary" numberOfLines={2}>
              {offer.detail}
            </Text>
          ) : null}
        </View>
        {offer.failed ? null : (
        <Pressable
          onPress={undo}
          accessibilityRole="button"
          accessibilityLabel={`Undo: ${offer.message}`}
          hitSlop={8}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: space.md,
            paddingVertical: space.sm,
            borderRadius: radius.pill,
            backgroundColor: colors.accentSoft,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Ionicons name="arrow-undo" size={15} color={colors.accent} />
          <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
            Undo
          </Text>
        </Pressable>
        )}
        <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={8} style={{ padding: 2 }}>
          <Ionicons name="close" size={18} color={colors.inkSecondary} />
        </Pressable>
      </View>
    </View>
  );

  return Platform.OS === 'ios' ? <FullWindowOverlay>{bar}</FullWindowOverlay> : bar;
}
