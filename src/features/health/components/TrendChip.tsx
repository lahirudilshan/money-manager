import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { View } from 'react-native';
import { Row, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { Theme } from '~/shared/theme';
import type { Comparison, Trend } from '~/features/health/logic/reportCompare';
import { tidyValue } from '~/features/health/logic/plainTests';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Better / worse / same, always as a word plus an icon (design rule 3).
 * Better is green, worse amber — the same family as normal and high, so the
 * colours mean what they mean everywhere else in Health.
 */
export function trendStyle(
  trend: Trend,
  colors: Theme['colors'],
): { fg: string; bg: string; word: string; icon: IconName } {
  switch (trend) {
    case 'better':
      return { fg: colors.completed, bg: colors.completedSoft, word: 'Better', icon: 'thumbs-up' };
    case 'worse':
      return { fg: colors.pending, bg: colors.pendingSoft, word: 'Worse', icon: 'thumbs-down' };
    case 'same':
      return { fg: colors.inkSecondary, bg: colors.surfaceSunken, word: 'Same', icon: 'remove-circle-outline' };
    default:
      return { fg: colors.accent, bg: colors.accentSoft, word: 'First time', icon: 'sparkles-outline' };
  }
}

/** "Jun 2026" — check-ups months apart need the month, not the day. */
export function monthYear(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

/**
 * One line under a result: "↗ Better · was 120 in Jun 2026".
 * Nothing at all for a first-time result unless `showFirst`.
 */
export function TrendLine({
  comparison,
  showFirst = false,
}: {
  comparison: Comparison | null | undefined;
  showFirst?: boolean;
}) {
  const { colors } = useTheme();
  if (!comparison) return null;
  if (comparison.trend === 'first' && !showFirst) return null;
  const look = trendStyle(comparison.trend, colors);
  const previous = comparison.previous;
  const was = previous
    ? `was ${tidyValue(previous.valueText)} in ${monthYear(previous.measuredAt)}`
    : 'nothing to compare yet';
  return (
    <Row gap={4} style={{ alignItems: 'center' }}>
      <Ionicons name={look.icon} size={14} color={look.fg} />
      <Text variant="caption" color={look.fg} style={{ fontWeight: '700' }}>
        {look.word}
      </Text>
      <Text variant="caption" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
        {` · ${was}`}
      </Text>
    </Row>
  );
}

/** A small pill: icon + word, soft background. */
export function TrendPill({ trend }: { trend: Trend }) {
  const { colors, radius } = useTheme();
  const look = trendStyle(trend, colors);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: radius.pill,
        backgroundColor: look.bg,
      }}
    >
      <Ionicons name={look.icon} size={12} color={look.fg} />
      <Text variant="label" color={look.fg}>
        {look.word.toUpperCase()}
      </Text>
    </View>
  );
}

/** A count tile: "3 / ↗ Better". */
export function TrendCount({ trend, n }: { trend: Trend; n: number }) {
  const { colors, radius, space } = useTheme();
  const look = trendStyle(trend, colors);
  return (
    <View
      style={{
        flex: 1,
        gap: 2,
        paddingVertical: space.md,
        borderRadius: radius.md,
        backgroundColor: n > 0 ? look.bg : colors.surfaceSunken,
        alignItems: 'center',
      }}
    >
      <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }}>
        {String(n)}
      </Text>
      <Row gap={4} style={{ alignItems: 'center' }}>
        <Ionicons name={look.icon} size={13} color={look.fg} />
        <Text variant="caption" color={look.fg} style={{ fontWeight: '700' }}>
          {look.word}
        </Text>
      </Row>
    </View>
  );
}
