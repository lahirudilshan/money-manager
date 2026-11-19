import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { HealthLabResult } from '~/db/schema';
import type { ReportComparison } from '~/features/health/logic/reportCompare';
import { plainName, tidyValue } from '~/features/health/logic/plainTests';
import { monthYear, TrendCount, trendStyle } from './TrendChip';

/**
 * The second report's first question: is it better than last time?
 *
 *   SINCE YOUR LAST CHECK-UP · JUN 2026
 *   ┌──────────┬──────────┬──────────┐
 *   │ 3 better │ 2 worse  │ 14 same  │
 *   └──────────┴──────────┴──────────┘
 *   ↘ Blood sugar        120 → 101 mg/dL   Better
 *   ↗ Haemoglobin         14 → 12 g/dL     Worse
 *   See every check-up side by side  ›
 *
 * Only tests that MOVED are listed; "the same" is a count, not a list. With
 * nothing earlier to compare, the card says when it will be useful instead.
 */
export function SinceLastCard({
  comparison,
  onOpenTest,
  onSideBySide,
}: {
  comparison: ReportComparison<HealthLabResult>;
  onOpenTest: (result: HealthLabResult) => void;
  onSideBySide: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const [all, setAll] = useState(false);

  if (!comparison.previousDate) {
    return (
      <View style={{ gap: space.sm }}>
        <Label>SINCE YOUR LAST CHECK-UP</Label>
        <Surface>
          <Row gap={space.md} style={{ alignItems: 'flex-start' }}>
            <Ionicons name="git-compare-outline" size={20} color={colors.accent} style={{ marginTop: 2 }} />
            <Text variant="small" tone="secondary" style={{ flex: 1 }}>
              This is the first report with these tests. Scan your next one in a few months and
              Dayly shows what got better or worse.
            </Text>
          </Row>
        </Surface>
      </View>
    );
  }

  const moved = comparison.items.filter((i) => i.trend === 'better' || i.trend === 'worse');
  const shown = all ? moved : moved.slice(0, 5);

  return (
    <View style={{ gap: space.sm }}>
      <Label>{`SINCE YOUR LAST CHECK-UP · ${monthYear(comparison.previousDate).toUpperCase()}`}</Label>
      <Surface padded={false} style={{ overflow: 'hidden' }}>
        <View style={{ padding: space.lg, gap: space.md }}>
          <Row gap={space.sm}>
            <TrendCount trend="better" n={comparison.better} />
            <TrendCount trend="worse" n={comparison.worse} />
            <TrendCount trend="same" n={comparison.same} />
          </Row>
          {comparison.first > 0 ? (
            <Text variant="caption" tone="secondary">
              {`${comparison.first} ${comparison.first === 1 ? 'test is' : 'tests are'} new this time.`}
            </Text>
          ) : null}
          {moved.length === 0 ? (
            <Text variant="small" tone="secondary">
              Nothing moved enough to mention. Your results look like last time.
            </Text>
          ) : null}
        </View>

        {shown.map((item) => {
          const look = trendStyle(item.trend, colors);
          const r = item.current;
          return (
            <Pressable
              key={r.id}
              onPress={() => onOpenTest(r)}
              accessibilityRole="button"
              accessibilityLabel={`${plainName(item.testKey, r.testName, r.unit)}: ${look.word}, from ${item.previous?.valueText} to ${r.valueText}`}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                paddingHorizontal: space.lg,
                paddingVertical: space.md,
                borderTopWidth: 1,
                borderTopColor: colors.hairline,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: radius.pill,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: look.bg,
                }}
              >
                <Ionicons name={look.icon} size={16} color={look.fg} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong" numberOfLines={2}>
                  {plainName(item.testKey, r.testName, r.unit)}
                </Text>
                <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                  {`${tidyValue(item.previous?.valueText ?? '')} → ${tidyValue(r.valueText)}${r.unit ? ` ${r.unit}` : ''}`}
                </Text>
              </View>
              <Text variant="caption" color={look.fg} style={{ fontWeight: '700' }}>
                {look.word}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
            </Pressable>
          );
        })}

        {moved.length > shown.length || all ? (
          <Pressable
            onPress={() => setAll((v) => !v)}
            accessibilityRole="button"
            style={({ pressed }) => ({
              paddingHorizontal: space.lg,
              paddingVertical: space.md,
              borderTopWidth: 1,
              borderTopColor: colors.hairline,
              backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
            })}
          >
            <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
              {all ? 'Show fewer' : `Show all ${moved.length} changes`}
            </Text>
          </Pressable>
        ) : null}

        <Divider />
        <Pressable
          onPress={onSideBySide}
          accessibilityRole="button"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            paddingHorizontal: space.lg,
            paddingVertical: space.md,
            backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
          })}
        >
          <Ionicons name="git-compare-outline" size={18} color={colors.accent} />
          <Text variant="bodyStrong" tone="accent" style={{ flex: 1 }}>
            See every check-up side by side
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.accent} />
        </Pressable>
      </Surface>
    </View>
  );
}

