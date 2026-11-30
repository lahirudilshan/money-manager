import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { View } from 'react-native';
import { GradientCard, Label, Row, Text } from '~/shared/components/ui';
import { formatMoney, type Minor } from '~/shared/lib/money';
import type { AccountsSummary } from '~/features/accounts/logic/accountsSummary';
import { useTheme } from '~/shared/theme/ThemeProvider';

const WHITE = '#FFFFFF';
const WHITE_SOFT = 'rgba(255,255,255,0.78)';
const GLASS = 'rgba(255,255,255,0.16)';

/**
 * The Accounts screen's hero, read top to bottom:
 *
 *   TOTAL ACROSS ACCOUNTS                 [! ESTIMATED]
 *   LKR -102,063
 *   5 accounts · 2 currencies
 *   [LKR -938,087]  [USD 2,510.98 ≈ LKR 836K]
 *   [TO PAY THIS MONTH 336.4K] [LEFT AFTER BILLS -438.5K]
 *
 * One headline in the home currency; each currency's own total beside it, so
 * a USD balance is still visibly USD and the conversion can be checked; then
 * what this month still needs from that money. The pill says whether the
 * headline can be trusted — with its word, never colour alone.
 */
export function AccountsSummaryCard({
  summary,
  homeCurrency,
  accountCount,
}: {
  summary: AccountsSummary;
  homeCurrency: string;
  accountCount: number;
}) {
  const { space } = useTheme();
  const home = homeCurrency.toUpperCase();
  const compact = (minor: Minor, currency = home) => formatMoney(minor, { currency, compact: true });
  const exactMoney = (minor: Minor, currency = home) => formatMoney(minor, { currency, showDecimals: true });
  const noneSet = summary.totalMinor === null;
  const mixed = summary.byCurrency.length > 1;
  const exact = summary.notSet === 0;

  return (
    <GradientCard>
      <View style={{ gap: space.lg }}>
        <View style={{ gap: space.xs }}>
          <Row justify="space-between">
            <Label color="rgba(255,255,255,0.75)">TOTAL ACROSS ACCOUNTS</Label>
            <Pill icon={exact ? 'checkmark-circle' : 'alert-circle'} label={exact ? 'ALL SET' : noneSet ? 'NOT SET' : 'PARTLY SET'} />
          </Row>
          {noneSet ? (
            /* No guessed figure: a balance nobody set is records counted from zero. */
            <>
              <Text variant="title" color={WHITE}>
                Set your balances to see your total
              </Text>
              <Text variant="small" color={WHITE_SOFT}>
                Open each account and tap "Use bank's balance" or type what your banking app shows.
              </Text>
            </>
          ) : (
            <>
              <Text variant="hero" color={WHITE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                {formatMoney(summary.totalMinor!, { currency: home })}
              </Text>
              <Text variant="caption" color={WHITE_SOFT}>
                {exact
                  ? `${accountCount} account${accountCount === 1 ? '' : 's'}${mixed ? ` · ${summary.byCurrency.length} currencies` : ''}`
                  : `From ${summary.balances - summary.notSet} of ${summary.balances} balances · ${summary.notSet} not set yet, not counted`}
              </Text>
            </>
          )}
        </View>

        {/* Each currency on its own — the headline, checkable. */}
        {mixed ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {summary.byCurrency.map((c) => (
              <View
                key={c.currency}
                style={{
                  flexDirection: 'row',
                  alignItems: 'baseline',
                  gap: 6,
                  backgroundColor: GLASS,
                  borderRadius: 999,
                  paddingHorizontal: space.md,
                  paddingVertical: 6,
                }}
              >
                <Text variant="small" color={WHITE} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                  {exactMoney(c.totalMinor, c.currency)}
                </Text>
                {c.currency !== home ? (
                  <Text variant="caption" color={WHITE_SOFT} style={{ fontVariant: ['tabular-nums'] }}>
                    {c.rate == null ? 'no rate' : `≈ ${compact(Math.round(c.totalMinor * c.rate))}`}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        <Row gap={space.sm} align="stretch">
          <Tile icon="time-outline" label="TO PAY THIS MONTH" value={compact(summary.toPayMinor)} />
          <Tile
            icon="wallet-outline"
            label="LEFT AFTER BILLS"
            value={summary.afterBillsMinor === null ? 'Not set' : compact(summary.afterBillsMinor)}
          />
          {summary.cardsOwedMinor > 0 ? (
            <Tile icon="card-outline" label="CARDS OWE" value={compact(summary.cardsOwedMinor)} />
          ) : null}
        </Row>

        {summary.excluded > 0 ? (
          <Text variant="caption" color={WHITE_SOFT}>
            {`Leaves out ${summary.excluded} balance${summary.excluded === 1 ? '' : 's'} with no exchange rate`}
          </Text>
        ) : null}
      </View>
    </GradientCard>
  );
}

function Pill({ icon, label }: { icon: 'checkmark-circle' | 'alert-circle'; label: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: GLASS,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 4,
      }}
    >
      <Ionicons name={icon} size={13} color={WHITE} />
      <Text variant="label" color={WHITE}>
        {label}
      </Text>
    </View>
  );
}

function Tile({
  icon,
  label,
  value,
}: {
  icon: 'time-outline' | 'wallet-outline' | 'card-outline';
  label: string;
  value: string;
}) {
  const { radius, space } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        borderRadius: radius.md,
        backgroundColor: GLASS,
        padding: space.md,
        gap: space.xs,
      }}
    >
      <Row gap={6}>
        <Ionicons name={icon} size={13} color={WHITE_SOFT} />
        <Text
          variant="label"
          color={WHITE_SOFT}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          style={{ flex: 1 }}
        >
          {label}
        </Text>
      </Row>
      <Text variant="figureLarge" color={WHITE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
        {value}
      </Text>
    </View>
  );
}
