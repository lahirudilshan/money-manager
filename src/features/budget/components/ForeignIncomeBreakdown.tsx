import React from 'react';
import { View } from 'react-native';
import { describeIncomeRate } from '~/features/rates/logic/incomeRate';
import { formatRate } from '~/features/rates/logic/bankRates';
import { Divider, Row, Text } from '~/shared/components/ui';
import { resolveBrand } from '~/shared/data/banks';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppSelector } from '~/store/useAppStore';

const shortDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/**
 * What a foreign income is worth, part by part: each conversion at the rate the
 * user actually got, and what is still held at today's bank rate. Nothing for a
 * home-currency line or a month it has not arrived in.
 */
export function ForeignIncomeBreakdown({ lineId, cardId }: { lineId: string; cardId: string | null }) {
  const { colors, space } = useTheme();
  const value = useAppSelector((s) => s.foreignIncome.get(lineId));
  const home = useAppSelector((s) => (s.currency || 'LKR').toUpperCase());
  const card = useAppSelector((s) => (cardId ? s.cards.find((c) => c.id === cardId) : undefined));
  if (!value) return null;

  const cur = value.currency;
  const foreign = (minor: number) => formatMoney(minor, { currency: cur, showDecimals: minor % 100 !== 0 });
  const brand = card ? resolveBrand(card) : null;
  const heldCaption = value.heldRate
    ? describeIncomeRate(value.heldRate, brand && brand.id !== 'other' ? brand.shortName : null)
    : 'At the rate it landed';
  const heldRate = value.heldForeign > 0 ? value.heldHome / value.heldForeign : 0;
  const hasParts = value.converted.length > 0 || value.heldForeign > 0;

  return (
    <View style={{ gap: space.sm }}>
      <Divider />
      <Text variant="caption" tone="muted" style={{ fontWeight: '700', letterSpacing: 0.6 }}>
        THIS MONTH
      </Text>

      {/* The real figure first — what actually arrived, in its own currency. */}
      <Row justify="space-between" align="center">
        <Text variant="body">Received</Text>
        <Text variant="figure" style={{ fontVariant: ['tabular-nums'] }}>
          {foreign(value.receivedForeign)}
        </Text>
      </Row>

      {value.converted.map((part) => {
        const gain =
          part.standardRate && part.standardRate > 0
            ? part.homeMinor - Math.round(part.foreignMinor * part.standardRate)
            : 0;
        return (
          <Row key={part.moveId} justify="space-between" align="flex-start" gap={space.md} style={{ paddingLeft: space.md }}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">{`Converted ${foreign(part.foreignMinor)}`}</Text>
              <Text variant="caption" tone="secondary">
                {`${shortDate(part.date)} · at your rate ${formatRate(part.rate)}`}
                {gain !== 0 ? (
                  <Text variant="caption" color={gain > 0 ? colors.completed : colors.danger}>
                    {` · ${gain > 0 ? '+' : '−'}${formatMoney(Math.abs(gain), { compact: true })} vs bank ${formatRate(part.standardRate!)}`}
                  </Text>
                ) : null}
              </Text>
            </View>
            <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
              {formatMoney(part.homeMinor)}
            </Text>
          </Row>
        );
      })}

      {value.heldForeign > 0 ? (
        <Row justify="space-between" align="flex-start" gap={space.md} style={{ paddingLeft: space.md }}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">{`Still in ${cur} · ${foreign(value.heldForeign)}`}</Text>
            <Text variant="caption" tone="secondary">
              {`${heldCaption} · ${formatRate(heldRate)}`}
            </Text>
          </View>
          <Text variant="bodyStrong" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
            {`≈ ${formatMoney(value.heldHome)}`}
          </Text>
        </Row>
      ) : null}

      {hasParts ? (
        <Row justify="space-between" align="center">
          <Text variant="small" style={{ fontWeight: '700' }}>
            {`Worth in ${home}`}
          </Text>
          <Text variant="figure" color={colors.completed} style={{ fontVariant: ['tabular-nums'] }}>
            {formatMoney(value.totalHome)}
          </Text>
        </Row>
      ) : null}
    </View>
  );
}
