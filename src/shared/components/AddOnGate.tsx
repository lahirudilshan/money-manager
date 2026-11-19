import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, GradientButton, Text } from '~/shared/components/ui';
import { miniAppById, parseEnabled, type MiniAppId } from '~/shared/lib/miniApps';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Something arrived for an add-on that is switched off — a link shared from
 * Instagram while Saved links is off, a photo shared while Documents is off.
 *
 * Rather than drop it, or quietly switch the add-on on behind the user's
 * back, this asks once: here is what it is, turn it on? On yes the children
 * render — the add-on's own save screen, with the shared item still in hand.
 * On no, `onDecline` closes it and nothing is saved.
 */
export function AddOnGate({
  id,
  what,
  detail,
  onDecline,
  children,
}: {
  id: MiniAppId;
  /** What is waiting, in words: "this link", "3 photos". */
  what: string;
  /** The waiting item itself, in one line — "Galle Fort · maps.app.goo.gl". */
  detail?: string | null;
  onDecline: () => void;
  children: React.ReactNode;
}) {
  const { colors, radius, space } = useTheme();
  const enabled = useAppSelector((s) => parseEnabled(s.miniApps).has(id));
  const { setMiniAppEnabled } = useAppActions();
  const app = miniAppById(id);

  if (enabled || !app) return <>{children}</>;

  return (
    <BottomSheet
      visible
      asRoute
      onClose={onDecline}
      title={`Turn on ${app.name}`}
      eyebrow="Shared to Dayly"
      icon={app.icon}
      iconColor={app.color}
      footer={
        <View style={{ gap: space.sm }}>
          <GradientButton label={`Turn on ${app.name}`} icon="checkmark" onPress={() => setMiniAppEnabled(id, true)} />
          <Button label="Not now" variant="ghost" onPress={onDecline} />
        </View>
      }
    >
      <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.md }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: radius.lg,
            backgroundColor: app.color,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={app.icon} size={30} color="#FFFFFF" />
        </View>
        <Text variant="title" style={{ textAlign: 'center' }}>
          {`${app.name} is off`}
        </Text>
        {detail ? (
          <View
            style={{
              alignSelf: 'stretch',
              marginHorizontal: space.lg,
              padding: space.md,
              borderRadius: radius.md,
              backgroundColor: colors.surfaceSunken,
            }}
          >
            <Text variant="small" numberOfLines={2} style={{ textAlign: 'center' }}>
              {detail}
            </Text>
          </View>
        ) : null}
        <Text variant="body" tone="secondary" style={{ textAlign: 'center', paddingHorizontal: space.lg }}>
          {`To keep ${what}, switch on ${app.name}. ${app.description}`}
        </Text>
        <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
          You can turn it off again in Settings, under Add-ons.
        </Text>
      </View>
    </BottomSheet>
  );
}
