import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '~/shared/components/ui';
import { copyToClipboard } from '~/shared/lib/clipboard';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** How long the "Copied" state shows before the button returns to normal. */
const FEEDBACK_MS = 1600;

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Copy `text`, then say so IN the button: a green tick (or a red cross if
 * nothing could be copied) that turns back into the copy icon on its own.
 * Feedback stays where the thumb is — no toast, no alert.
 */
function useCopy(text: string): [CopyState, () => void] {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async () => {
    const ok = await copyToClipboard(text);
    setState(ok ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), FEEDBACK_MS);
  };
  return [state, () => void copy()];
}

/**
 * A round copy icon for one value — a row's trailing accessory.
 * `label` names what is copied, for VoiceOver ("Copy account number").
 */
export function CopyIconButton({ text, label, size = 32 }: { text: string; label: string; size?: number }) {
  const { colors } = useTheme();
  const [state, copy] = useCopy(text);
  const tint =
    state === 'copied' ? colors.completed : state === 'failed' ? colors.danger : colors.accentInk;
  const wash =
    state === 'copied' ? colors.completedSoft : state === 'failed' ? colors.dangerSoft : colors.surfaceSunken;
  return (
    <Pressable
      onPress={copy}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={state === 'copied' ? `${label}: copied` : label}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed && state === 'idle' ? colors.accentSoft : wash,
      })}
    >
      <Ionicons
        name={state === 'copied' ? 'checkmark' : state === 'failed' ? 'close' : 'copy-outline'}
        size={Math.round(size / 2)}
        color={tint}
      />
    </Pressable>
  );
}

/** A pill "Copy all" button, for copying a whole block at once. */
export function CopyPillButton({
  text,
  label,
  accessibilityLabel,
}: {
  text: string;
  label: string;
  accessibilityLabel: string;
}) {
  const { colors, space } = useTheme();
  const [state, copy] = useCopy(text);
  const tint =
    state === 'copied' ? colors.completed : state === 'failed' ? colors.danger : colors.accentInk;
  const wash =
    state === 'copied' ? colors.completedSoft : state === 'failed' ? colors.dangerSoft : colors.accentSoft;
  return (
    <Pressable
      onPress={copy}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={state === 'copied' ? `${accessibilityLabel}: copied` : accessibilityLabel}
      style={({ pressed }) => ({
        borderRadius: 999,
        paddingHorizontal: space.md,
        paddingVertical: 6,
        backgroundColor: wash,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons
          name={state === 'copied' ? 'checkmark' : state === 'failed' ? 'close' : 'copy-outline'}
          size={14}
          color={tint}
        />
        <Text variant="small" color={tint} style={{ fontWeight: '700' }}>
          {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : label}
        </Text>
      </View>
    </Pressable>
  );
}
