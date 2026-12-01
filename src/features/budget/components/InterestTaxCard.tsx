import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { View } from 'react-native';
import { Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { accountName } from '~/shared/data/banks';
import { formatPeriod } from '~/features/budget/logic/planning';
import { findInterestLine, summarizeInterestTax, type InterestFigures } from '~/features/budget/logic/interestTax';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Months listed on the line screen. */
const RECENT_MONTHS = 6;

/**
 * Interest earned, tax withheld and what actually arrived — see interestTax.ts.
 *
 *   TAX ON INTEREST · 2026/27
 *   Earned 564.83   Tax −56.48   Received 508.35
 *   NDB Online …6796           −25.83 of 258.29
 *   November 2026      258.29 · −25.83 · 232.46
 *
 * `lineId` scopes it to one interest line (the line screen, with months);
 * omitted it sums every interest line for the income tab and taps through to
 * the line. Renders nothing until a tax entry exists.
 */
export function InterestTaxCard({ lineId }: { lineId?: string }) {
  const { colors, space } = useTheme();
  const router = useRouter();
  const transactions = useAppSelector((s) => s.history?.transactions);
  const lines = useAppSelector((s) => s.history?.lines ?? s.subcategories);
  const cards = useAppSelector((s) => s.cards);

  const summary = useMemo(
    () => summarizeInterestTax(transactions ?? [], lines ?? [], { lineId }),
    [transactions, lines, lineId],
  );
  const target = lineId ?? findInterestLine(lines ?? [])?.id;
  if (!summary.hasTax) return null;

  const year = summary.years[0];
  const money = (minor: number) => formatMoney(minor, { showDecimals: true });
  const cardLabel = (cardId: string | null) => {
    const card = cardId ? cards.find((c) => c.id === cardId) : undefined;
    if (!card) return 'Account not set';
    const tail = card.last4 ? ` …${card.last4}` : '';
    return `${accountName(card)}${tail}`;
  };

  return (
    <View style={{ gap: space.sm }}>
      <Label>{`TAX ON INTEREST · ${year.label}`}</Label>
      <Surface
        style={{ gap: space.md }}
        onPress={!lineId && target ? () => router.push(`/subcategory/${target}`) : undefined}
      >
        <Figures figures={year} />
        <Text variant="caption" tone="muted">
          Your bank keeps part of the interest as tax. The tax year runs April to March.
        </Text>

        {year.accounts.length > 0 ? <Divider /> : null}
        {year.accounts.map((account) => (
          <Row key={account.cardId ?? 'none'} justify="space-between" align="center" gap={space.sm}>
            <Row gap={space.sm} align="center" style={{ flex: 1 }}>
              <Ionicons name="business-outline" size={16} color={colors.inkMuted} />
              <Text variant="small" numberOfLines={1} style={{ flex: 1 }}>
                {cardLabel(account.cardId)}
              </Text>
            </Row>
            <Text variant="small" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
              {account.taxMinor > 0 ? `−${money(account.taxMinor)} of ${money(account.earnedMinor)}` : 'No tax'}
            </Text>
          </Row>
        ))}

        {lineId ? (
          <>
            <Divider />
            <Label>BY MONTH</Label>
            {summary.months.slice(0, RECENT_MONTHS).map((month) => (
              <View key={month.period} style={{ gap: 2 }}>
                <Row justify="space-between" align="center">
                  <Text variant="bodyStrong">{formatPeriod(month.period)}</Text>
                  <Text variant="bodyStrong" color={colors.completed} style={{ fontVariant: ['tabular-nums'] }}>
                    +{money(month.receivedMinor)}
                  </Text>
                </Row>
                <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                  {month.taxMinor > 0
                    ? `Earned ${money(month.earnedMinor)} · tax −${money(month.taxMinor)}`
                    : `Earned ${money(month.earnedMinor)} · no tax recorded`}
                </Text>
              </View>
            ))}
          </>
        ) : (
          <Row justify="flex-end" gap={4} align="center">
            <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
              See by month
            </Text>
            <Ionicons name="chevron-forward" size={14} color={colors.accentInk} />
          </Row>
        )}
      </Surface>
    </View>
  );
}

function Figures({ figures }: { figures: InterestFigures }) {
  const { colors } = useTheme();
  const cell = (label: string, value: string, color: string, align: 'flex-start' | 'center' | 'flex-end') => (
    <View style={{ flex: 1, alignItems: align, gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="figure" color={color} numberOfLines={1} adjustsFontSizeToFit style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  );
  return (
    <Row>
      {cell('Earned', formatMoney(figures.earnedMinor, { showDecimals: true }), colors.ink, 'flex-start')}
      {cell('Tax', `−${formatMoney(figures.taxMinor, { showDecimals: true })}`, colors.ink, 'center')}
      {cell('Received', `+${formatMoney(figures.receivedMinor, { showDecimals: true })}`, colors.completed, 'flex-end')}
    </Row>
  );
}
