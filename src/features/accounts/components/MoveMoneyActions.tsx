import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import type { MoveRoute } from '~/features/accounts/components/TransferSheet';
import { Label, Row, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';

const ACTIONS: { route: MoveRoute; icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
  { route: 'between', icon: 'swap-horizontal', label: 'Transfer' },
  { route: 'withdraw', icon: 'cash-outline', label: 'Withdraw' },
  { route: 'deposit', icon: 'arrow-down-circle-outline', label: 'Deposit' },
  { route: 'payCard', icon: 'card-outline', label: 'Pay card' },
];

/**
 * One-tap starting points for the everyday moves on the Accounts tab:
 * account → account, bank → cash wallet, cash → bank, and paying a credit card.
 * Each opens the one Move money sheet with both ends already picked.
 *
 * Drawn exactly like the dashboard's quick actions — one surface tile per
 * action, an accent-wash icon square, a secondary caption — so the two rows of
 * shortcuts in the app read as the same control.
 */
export function MoveMoneyActions({
  hasWallet,
  hasCard,
  onPick,
}: {
  hasWallet: boolean;
  hasCard: boolean;
  onPick: (route: MoveRoute) => void;
}) {
  const { colors, space, radius } = useTheme();
  const actions = ACTIONS.filter(
    (a) => ((a.route !== 'withdraw' && a.route !== 'deposit') || hasWallet) && (a.route !== 'payCard' || hasCard),
  );
  return (
    <View style={{ gap: space.sm }}>
      <Label>MOVE MONEY</Label>
      <Row gap={space.sm}>
        {actions.map((a) => (
          <Pressable
            key={a.route}
            onPress={() => onPick(a.route)}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            style={({ pressed }) => ({
              flex: 1,
              alignItems: 'center',
              gap: 6,
              paddingVertical: space.md,
              borderRadius: radius.lg,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.hairline,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.accentSoft,
              }}
            >
              <Ionicons name={a.icon} size={19} color={colors.accent} />
            </View>
            <Text variant="caption" tone="secondary" numberOfLines={1} style={{ fontWeight: '600' }}>
              {a.label}
            </Text>
          </Pressable>
        ))}
      </Row>
    </View>
  );
}
