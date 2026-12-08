import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import type { ExploreBucket, ExploreResult } from '~/features/transactions/logic/explore';
import { Label, Row, Segmented, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { groupColors, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

export interface TrendPoint {
  from: Date;
  expenseMinor: number;
  incomeMinor: number;
}

const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

/** Category colour, or a palette colour by position when a category has none. */
function colorOf(b: ExploreBucket, i: number): string {
  return b.color ?? groupColors[i % groupColors.length];
}

/**
 * Stats: where the money went (or came from) as a donut and a ranked list,
 * then the same filter month by month. Tapping a category narrows the whole
 * tab to it — the list, the calendar and these figures.
 */
export function ExploreStats({
  result,
  trend,
  onPickCategory,
  onPickAccount,
}: {
  result: ExploreResult;
  trend: TrendPoint[];
  onPickCategory: (id: string) => void;
  onPickAccount: (id: string) => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const [side, setSide] = useState<'expense' | 'income'>('expense');
  const [by, setBy] = useState<'category' | 'account'>('category');
  const buckets = side === 'income' ? result.incomeByCategory : by === 'account' ? result.expenseByAccount : result.expenseByCategory;
  const total = side === 'income' ? result.incomeMinor : result.expenseMinor;
  const sum = buckets.reduce((n, b) => n + b.amountMinor, 0);

  // Donut: one arc per bucket, drawn as dashed strokes on a circle.
  const size = 168;
  const stroke = 22;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;

  const maxTrend = Math.max(1, ...trend.map((t) => (side === 'income' ? t.incomeMinor : t.expenseMinor)));
  const avg =
    trend.length > 0 ? Math.round(trend.reduce((n, t) => n + (side === 'income' ? t.incomeMinor : t.expenseMinor), 0) / trend.length) : 0;

  return (
    <View style={{ gap: space.md }}>
      <Segmented
        options={[
          { key: 'expense', label: 'Expense', icon: 'arrow-up-circle-outline' },
          { key: 'income', label: 'Income', icon: 'arrow-down-circle-outline' },
        ]}
        selectedKey={side}
        onSelect={(k) => setSide(k as 'expense' | 'income')}
      />

      <Surface>
        {buckets.length === 0 ? (
          <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.lg }}>
            <Ionicons name="pie-chart-outline" size={26} color={colors.inkMuted} />
            <Text variant="small" tone="secondary">
              {side === 'income' ? 'Nothing came in for this filter.' : 'Nothing spent for this filter.'}
            </Text>
          </View>
        ) : (
          <View style={{ gap: space.lg }}>
            <View style={{ alignItems: 'center', justifyContent: 'center' }}>
              <Svg width={size} height={size}>
                <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
                  <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.surfaceSunken} strokeWidth={stroke} fill="none" />
                  {buckets.map((b, i) => {
                    const len = sum > 0 ? (b.amountMinor / sum) * c : 0;
                    const gap = buckets.length > 1 ? Math.min(2, len / 2) : 0;
                    const el = (
                      <Circle
                        key={b.id}
                        cx={size / 2}
                        cy={size / 2}
                        r={r}
                        stroke={colorOf(b, i)}
                        strokeWidth={stroke}
                        fill="none"
                        strokeDasharray={`${Math.max(0, len - gap)} ${c}`}
                        strokeDashoffset={-offset}
                      />
                    );
                    offset += len;
                    return el;
                  })}
                </G>
              </Svg>
              <View style={{ position: 'absolute', alignItems: 'center' }}>
                <Text variant="caption" tone="secondary">
                  {side === 'income' ? 'Income' : 'Expense'}
                </Text>
                <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }}>
                  {formatMoney(total, { compact: true })}
                </Text>
              </View>
            </View>

            {side === 'expense' ? (
              <Segmented
                options={[
                  { key: 'category', label: 'By category', icon: 'albums-outline' },
                  { key: 'account', label: 'By account', icon: 'wallet-outline' },
                ]}
                selectedKey={by}
                onSelect={(k) => setBy(k as 'category' | 'account')}
              />
            ) : null}

            <View>
              {buckets.map((b, i) => {
                const pct = sum > 0 ? Math.round((b.amountMinor / sum) * 100) : 0;
                const tint = colorOf(b, i);
                const isAccount = side === 'expense' && by === 'account';
                return (
                  <Pressable
                    key={b.id}
                    onPress={() => (isAccount ? onPickAccount(b.id) : onPickCategory(b.id))}
                    accessibilityRole="button"
                    accessibilityLabel={`${b.name}, ${formatMoney(b.amountMinor)}, ${pct}%. Show only this`}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: space.md,
                      paddingVertical: space.sm + 2,
                      borderTopWidth: i === 0 ? 0 : 1,
                      borderTopColor: colors.hairline,
                      opacity: pressed ? 0.6 : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: radius.sm,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: washFor(tint, mode),
                      }}
                    >
                      <Ionicons name={(b.icon ?? (isAccount ? 'wallet-outline' : 'albums-outline')) as never} size={16} color={tint} />
                    </View>
                    <View style={{ flex: 1, gap: 4 }}>
                      <Row justify="space-between" gap={space.sm}>
                        <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
                          {b.name}
                        </Text>
                        <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                          {formatMoney(b.amountMinor)}
                        </Text>
                      </Row>
                      <Row gap={space.sm} align="center">
                        <View
                          style={{
                            flex: 1,
                            height: 6,
                            borderRadius: radius.pill,
                            backgroundColor: colors.surfaceSunken,
                            overflow: 'hidden',
                          }}
                        >
                          <View
                            style={{ width: `${Math.max(2, pct)}%`, height: '100%', borderRadius: radius.pill, backgroundColor: tint }}
                          />
                        </View>
                        <Text variant="caption" tone="secondary" style={{ width: 64, textAlign: 'right', fontVariant: ['tabular-nums'] }}>
                          {`${pct}% · ${b.count}`}
                        </Text>
                      </Row>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <Text variant="caption" tone="muted">
              Tap one to see only its transactions. The number after % is how many.
            </Text>
          </View>
        )}
      </Surface>

      {trend.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between" align="center">
            <Label>{side === 'income' ? 'INCOME BY MONTH' : 'SPENDING BY MONTH'}</Label>
            <Text variant="caption" tone="secondary">{`Average ${formatMoney(avg, { compact: true })}`}</Text>
          </Row>
          <Surface>
            <Row align="flex-end" gap={space.sm} style={{ height: 140 }}>
              {trend.map((t, i) => {
                const v = side === 'income' ? t.incomeMinor : t.expenseMinor;
                const last = i === trend.length - 1;
                const h = Math.max(2, (Math.max(0, v) / maxTrend) * 100);
                return (
                  <View key={t.from.getTime()} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                    <Text
                      variant="caption"
                      tone={last ? 'ink' : 'muted'}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {v > 0 ? formatMoney(v, { compact: true, showCurrency: false }) : ''}
                    </Text>
                    <View
                      style={{
                        width: '70%',
                        height: h,
                        borderRadius: radius.sm,
                        backgroundColor: last ? (side === 'income' ? colors.completed : colors.accent) : colors.hairlineStrong,
                      }}
                    />
                    <Text variant="caption" tone={last ? 'ink' : 'muted'} style={{ fontWeight: last ? '700' : '500' }}>
                      {MONTHS[t.from.getMonth()]}
                    </Text>
                  </View>
                );
              })}
            </Row>
          </Surface>
        </View>
      ) : null}
    </View>
  );
}
