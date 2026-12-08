import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, View } from 'react-native';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { useBrand } from '~/shared/hooks/useBrand';
import type { Card } from '~/db/schema';
import { formatMoney } from '~/shared/lib/money';
import { Text } from '~/shared/components/ui';
import { readableOn, shadeHex, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * A credit card drawn as a card: bank-card proportions, the bank's colour,
 * the masked number, the name on it, and what it owes.
 *
 * Compact on purpose. The list shows cards in a swipeable row, and the old
 * tile — logo, name, full number and a separate owed block stacked down —
 * took most of a screen for one card. The full number is not shown here:
 * it lives behind the account screen's unlock, and the list only needs the
 * last four to tell cards apart.
 */
export function BankCardTile({
  card,
  onPress,
  owedMinor,
  currency,
}: {
  card: Card;
  onPress?: () => void;
  /** Kept for callers; the tile is always the compact size now. */
  compact?: boolean;
  owedMinor?: number;
  currency?: string;
}) {
  const { colors, mode, radius, space } = useTheme();

  const brand = useBrand({ bankId: card.bankId, bankName: card.bankName });
  const holderName = card.holderName?.trim();
  const face = washFor(brand.color, mode);
  const faceEnd = washFor(shadeHex(brand.color, -0.3), mode);
  const owedInk =
    owedMinor == null || owedMinor === 0
      ? colors.inkSecondary
      : readableOn(owedMinor > 0 ? colors.danger : colors.positive, face);
  const tail = card.last4 ? card.last4 : null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${card.nickname?.trim() || brand.name} card${tail ? ` ending ${tail}` : ''}`}
      style={({ pressed }) => ({
        aspectRatio: 1.75,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.hairline,
        overflow: 'hidden',
        padding: space.md,
        justifyContent: 'space-between',
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <LinearGradient
        colors={[face, faceEnd]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />

      {/* Bank and the card's own name. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <BankLogo brand={brand} size={26} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant="small" color={colors.ink} numberOfLines={1} style={{ fontWeight: '700' }}>
            {card.nickname?.trim() || brand.shortName || brand.name}
          </Text>
          {card.nickname?.trim() ? (
            <Text variant="caption" color={colors.inkSecondary} numberOfLines={1}>
              {brand.shortName || card.bankName || brand.name}
            </Text>
          ) : null}
        </View>
        <Ionicons name="wifi" size={16} color={colors.inkSecondary} style={{ transform: [{ rotate: '90deg' }] }} />
      </View>

      {/* Chip and masked number — what makes it read as a card. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View
          style={{
            width: 28,
            height: 20,
            borderRadius: 4,
            backgroundColor: '#D9B65C',
            opacity: 0.85,
          }}
        />
        <Text variant="figure" color={colors.ink} style={{ letterSpacing: 1.5 }}>
          {tail ? `••••  ${tail}` : '••••'}
        </Text>
      </View>

      {/* Name on card, and what it owes. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm }}>
        <Text
          variant="label"
          color={holderName ? colors.inkSecondary : colors.inkMuted}
          numberOfLines={1}
          style={{ flex: 1, textTransform: 'uppercase' }}
        >
          {holderName || 'Name not set'}
        </Text>
        {owedMinor == null ? null : (
          <View style={{ alignItems: 'flex-end' }}>
            <Text variant="label" color={colors.inkSecondary}>
              {owedMinor > 0 ? 'OWED' : owedMinor < 0 ? 'IN CREDIT' : 'BALANCE'}
            </Text>
            <Text variant="figure" color={owedInk} numberOfLines={1}>
              {owedMinor === 0
                ? 'Nothing owed'
                : formatMoney(Math.abs(owedMinor), { currency: currency ?? 'LKR', compact: true })}
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}
