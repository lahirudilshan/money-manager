import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Offer } from '~/db/schema';
import { BottomSheet, Button, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { BANKS } from '~/shared/data/banks';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { readableOn, washFor } from '~/shared/theme';
import { daysLeft, endsLabel } from '~/features/offers/logic/offerParser';


const bankShort = (id: string | null) => (id ? (BANKS.find((b) => b.id === id)?.shortName ?? null) : null);

/** One offer: soft tag tile, what and where, when it ends, a bell. */
export function OfferRow({
  offer,
  onPress,
  onToggleRemind,
}: {
  offer: Offer;
  onPress: () => void;
  onToggleRemind: () => void;
}) {
  const { colors, radius, space, mode } = useTheme();
  // The design system's amber — offers read as "worth a look", not money moving.
  const hue = colors.pending;
  const wash = washFor(hue, mode);
  const title = [offer.discount, offer.merchant ? `at ${offer.merchant}` : null].filter(Boolean).join(' ') || offer.headline;
  const soon = offer.validUntil !== null && daysLeft(offer.validUntil) <= 2;
  const bank = bankShort(offer.bankId);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${endsLabel(offer.validUntil)}.`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: space.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
      })}
    >
      <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="pricetag" size={17} color={readableOn(hue, wash, 3)} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="small" style={{ fontWeight: '700' }} numberOfLines={1}>
          {title}
        </Text>
        <Text variant="caption" tone="muted" numberOfLines={1}>
          {[bank ? `${bank} cards` : null, offer.forYou ? 'For you' : null].filter(Boolean).join(' · ') || offer.headline}
        </Text>
        <Text variant="caption" color={soon ? colors.danger : colors.inkSecondary} style={{ fontWeight: soon ? '700' : '500' }}>
          {endsLabel(offer.validUntil)}
        </Text>
      </View>
      <Pressable
        onPress={onToggleRemind}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={offer.savedAt ? 'Stop reminding me' : 'Remind me before it ends'}
        style={({ pressed }) => ({ padding: 4, opacity: pressed ? 0.6 : 1 })}
      >
        <Ionicons
          name={offer.savedAt ? 'notifications' : 'notifications-outline'}
          size={20}
          color={offer.savedAt ? colors.accent : colors.inkMuted}
        />
      </Pressable>
    </Pressable>
  );
}

/** The whole offer: its text, the code to copy, remind / hide. */
export function OfferSheet({
  offer,
  onClose,
  onToggleRemind,
  onHide,
}: {
  offer: Offer | null;
  onClose: () => void;
  onToggleRemind: (offer: Offer) => void;
  onHide: (offer: Offer) => void;
}) {
  const { colors, space } = useTheme();
  const [copied, setCopied] = useState(false);
  const last = React.useRef<Offer | null>(null);
  if (offer) last.current = offer;
  const shown = offer ?? last.current;
  if (!shown) return null;
  const bank = bankShort(shown.bankId);
  const title = [shown.discount, shown.merchant ? `at ${shown.merchant}` : null].filter(Boolean).join(' ') || 'Offer';

  return (
    <BottomSheet
      visible={offer !== null}
      onClose={() => {
        setCopied(false);
        onClose();
      }}
      icon="pricetag-outline"
      eyebrow={bank ? `${bank} cards` : 'Offer'}
      title={title}
      scroll
      footer={
        <GradientButton
          label={shown.savedAt ? 'Reminder on — turn off' : 'Remind me before it ends'}
          icon={shown.savedAt ? 'notifications-off-outline' : 'notifications-outline'}
          disabled={!shown.validUntil}
          onPress={() => onToggleRemind(shown)}
        />
      }
    >
      <Row gap={space.sm} align="center">
        <Ionicons name="time-outline" size={16} color={colors.inkSecondary} />
        <Text variant="bodyStrong">{endsLabel(shown.validUntil)}</Text>
        {shown.validFrom ? (
          <Text variant="caption" tone="muted">
            {`from ${new Date(`${shown.validFrom}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
          </Text>
        ) : null}
      </Row>

      {shown.code ? (
        <View style={{ gap: space.sm }}>
          <Label>CODE</Label>
          <Pressable
            onPress={() => {
              void Clipboard.setStringAsync(shown.code ?? '');
              setCopied(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Copy code ${shown.code}`}
          >
            <Surface>
              <Row justify="space-between" align="center">
                <Text variant="title" style={{ letterSpacing: 2 }}>
                  {shown.code}
                </Text>
                <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                  {copied ? 'Copied' : 'Copy'}
                </Text>
              </Row>
            </Surface>
          </Pressable>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>THE MESSAGE</Label>
        <Surface>
          <Text variant="small" tone="secondary">
            {shown.raw}
          </Text>
        </Surface>
      </View>

      {!shown.validUntil ? (
        <Text variant="caption" tone="muted">
          The message gives no end date, so there is nothing to remind you about.
        </Text>
      ) : null}

      <Button variant="ghost" size="sm" icon="eye-off-outline" label="Not interested — hide" onPress={() => onHide(shown)} />
    </BottomSheet>
  );
}
