import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { reportStory } from '~/features/health/logic/reportStory';
import { dayKey } from '~/features/health/logic/reportCompare';
import { categoryLook } from './healthCategory';
import type { PersonHealth } from './usePersonHealth';

/**
 * The health home's two summary blocks:
 *
 *   AskAiBar         — "I have a question" (answers anything)
 *   ReportStoryCard  — "What did my reports say?" — a score, one tile per
 *                      body area, and the way into the report and the
 *                      side-by-side comparison
 *
 * An overview only. Every number, range and explanation is one tap away on
 * the report or the test's own page, not repeated here.
 */

function shortDate(date: Date): string {
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/*
 * ---------------------------------------------------------------------------
 * Ask AI
 * ---------------------------------------------------------------------------
 */

export function AskAiBar({ personId, health }: { personId: string; health: PersonHealth }) {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const open = (q?: string) =>
    router.push(`/ask?scope=health&person=${personId}${q ? `&q=${encodeURIComponent(q)}` : ''}`);

  return (
    <View style={{ gap: space.sm }}>
      <Pressable
        onPress={() => open()}
        accessibilityRole="button"
        accessibilityLabel="Ask AI anything about your health"
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
      >
        {/* A gradient rim, so the one AI entry reads as the way in. */}
        <LinearGradient
          colors={[colors.gradientStart, colors.gradientEnd]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ borderRadius: radius.pill, padding: 1.5 }}
        >
          <Row
            gap={space.sm}
            style={{
              paddingLeft: space.md,
              paddingRight: 6,
              paddingVertical: 6,
              borderRadius: radius.pill,
              backgroundColor: colors.surface,
            }}
          >
            <Ionicons name="sparkles" size={18} color={colors.gradientStart} />
            <Text variant="body" tone="secondary" style={{ flex: 1 }} numberOfLines={1}>
              Ask AI anything about your health…
            </Text>
            <LinearGradient
              colors={[colors.gradientStart, colors.gradientEnd]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="arrow-up" size={18} color="#FFFFFF" />
            </LinearGradient>
          </Row>
        </LinearGradient>
      </Pressable>

    </View>
  );
}

/*
 * ---------------------------------------------------------------------------
 * What your reports say
 * ---------------------------------------------------------------------------
 */

export function ReportStoryCard({ personId, health }: { personId: string; health: PersonHealth }) {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const scan = () => router.push(`/mini/health/analyze?person=${personId}`);

  if (health.series.length === 0) {
    return (
      <View style={{ gap: space.sm }}>
        <Label>WHAT YOUR REPORTS SAY</Label>
        <Surface onPress={scan}>
          <Row style={{ gap: space.md, alignItems: 'flex-start' }}>
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: radius.md,
                backgroundColor: colors.accentSoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="scan-outline" size={22} color={colors.accent} />
            </View>
            <View style={{ flex: 1, gap: space.xs }}>
              <Text variant="heading">Scan a report to start</Text>
              <Text variant="small" tone="secondary">
                Take a photo of a lab report. Dayly tells you what it says in simple words, and gives
                you a plan for the week.
              </Text>
              <Row style={{ gap: 4, marginTop: space.xs }}>
                <Text variant="bodyStrong" tone="accent">
                  Scan a report
                </Text>
                <Ionicons name="arrow-forward" size={16} color={colors.accent} />
              </Row>
            </View>
          </Row>
        </Surface>
      </View>
    );
  }

  const story = reportStory(health.series);
  const total = health.series.length;
  const offCount = story.needsWork.length;
  const normalCount = total - offCount;
  const offAreas = story.areas.filter((a) => a.off > 0);
  const okAreas = story.areas.filter((a) => a.off === 0);

  return (
    <View style={{ gap: space.sm }}>
      <Label>WHAT YOUR REPORTS SAY</Label>
      <Surface padded={false} style={{ overflow: 'hidden' }}>
        <View style={{ padding: space.lg, gap: space.lg }}>
          {/* The score: one number and one bar, before any words. */}
          <View style={{ gap: space.sm }}>
            <Row style={{ alignItems: 'flex-end', gap: space.sm }}>
              <Text variant="display" style={{ fontVariant: ['tabular-nums'] }}>
                {`${normalCount}/${total}`}
              </Text>
              <Text variant="body" tone="secondary" style={{ paddingBottom: 5, flex: 1 }}>
                results normal
              </Text>
            </Row>
            <View
              style={{
                flexDirection: 'row',
                height: 10,
                gap: 3,
                borderRadius: radius.pill,
                overflow: 'hidden',
              }}
            >
              {normalCount > 0 ? <View style={{ flex: normalCount, backgroundColor: colors.completed }} /> : null}
              {offCount > 0 ? <View style={{ flex: offCount, backgroundColor: colors.pending }} /> : null}
            </View>
            {story.upTo ? (
              <Text variant="caption" tone="secondary">
                {`Up to ${shortDate(story.upTo)}`}
              </Text>
            ) : null}
          </View>

          {/* Body areas: the ones to check as rows, the normal ones as one line. */}
          {offAreas.length > 0 ? (
            <View style={{ gap: space.xs }}>
              {offAreas.map((area) => (
                <AreaRow
                  key={area.category}
                  category={area.category}
                  off={area.off}
                  onPress={() =>
                    router.push(
                      `/mini/health/labs?person=${personId}&area=${encodeURIComponent(area.category)}`,
                    )
                  }
                />
              ))}
            </View>
          ) : null}
          {okAreas.length > 0 ? (
            <Row gap={space.sm} style={{ alignItems: 'flex-start' }}>
              <Ionicons name="checkmark-circle" size={18} color={colors.completed} style={{ marginTop: 1 }} />
              <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                <Text variant="small" style={{ fontWeight: '700' }}>
                  {'All normal: '}
                </Text>
                {okAreas.map((a) => categoryLook(a.category).short).join(', ')}
              </Text>
            </Row>
          ) : null}
        </View>

        {checkupDays(health) >= 2 ? (
          <>
            <Divider />
            <Pressable
              onPress={() => router.push(`/mini/health/compare?person=${personId}`)}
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
                {`Compare ${checkupDays(health)} check-ups`}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.accent} />
            </Pressable>
          </>
        ) : null}
        {health.latestAnalysis ? (
          <>
            <Divider />
            <Pressable
              onPress={() => router.push(`/mini/health/analysis?id=${health.latestAnalysis!.id}`)}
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
              <Ionicons name="document-text-outline" size={18} color={colors.accent} />
              <Text variant="bodyStrong" tone="accent" style={{ flex: 1 }}>
                See the full report
              </Text>
              <Ionicons name="chevron-forward" size={16} color={colors.accent} />
            </Pressable>
          </>
        ) : null}
      </Surface>
    </View>
  );
}

/** How many different days lab results came from — one per check-up. */
function checkupDays(health: PersonHealth): number {
  const days = new Set<string>();
  for (const series of health.series)
    for (const row of series.history) if (row.source === 'lab') days.add(dayKey(row.measuredAt));
  return days.size;
}

/** A body area with something to check: icon, name, count, chevron. */
function AreaRow({ category, off, onPress }: { category: string; off: number; onPress: () => void }) {
  const { colors, radius, space } = useTheme();
  const look = categoryLook(category);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${look.title}: ${off} to check`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.sm,
        paddingHorizontal: space.md,
        borderRadius: radius.md,
        backgroundColor: pressed ? colors.hairline : colors.surfaceSunken,
      })}
    >
      <Ionicons name={look.icon} size={18} color={colors.accent} />
      <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
        {look.short}
      </Text>
      <Ionicons name="alert-circle" size={15} color={colors.pending} />
      <Text variant="caption" color={colors.pending} style={{ fontWeight: '700' }}>
        {`${off} to check`}
      </Text>
      <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
    </Pressable>
  );
}
