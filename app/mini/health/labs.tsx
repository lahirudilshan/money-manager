import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Empty, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { shadeHex, washFor } from '~/shared/theme';
import type { MetricRow } from '~/features/health/logic/healthMetrics';
import { usePersonHealth } from '~/features/health/components/usePersonHealth';
import { useAppStore } from '~/store/useAppStore';
import {
  isOutOfRange,
  searchLabResults,
  suggestedQuestions,
  type TestGroup,
} from '~/features/health/logic/labReports';
import { HealthChart } from '~/features/health/components/HealthChart';
import {
  AiDisclaimer,
  formatLabValue,
  labBand,
  LabStatusPill,
  labStatusStyle,
} from '~/features/health/components/LabUi';
import { categoryLook } from '~/features/health/components/healthCategory';
import { normalRangeText } from '~/features/health/logic/healthMetrics';
import { plainName, tidyValue } from '~/features/health/logic/plainTests';
import { AnalyseRunBanner } from '~/features/health/components/AnalyseRunBanner';
import { monthYear, trendStyle } from '~/features/health/components/TrendChip';
import { dayKey, latestTrend } from '~/features/health/logic/reportCompare';

/**
 * Ask about saved results — "what is my sugar level?" — answered offline.
 *
 * Nothing on this screen touches the network. The AI did its work when the
 * report was read; every answer here is a query over `health_lab_results`
 * (see `searchLabResults`), so it is instant, free, and can only ever show a
 * number that was actually printed on a report.
 *
 * An answer is a CARD per test — latest value, verdict, and the trend — rather
 * than a list of rows, because the question behind "what is my sugar?" is
 * almost always "and is it getting better?".
 */
export default function LabsScreen() {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ person?: string; focus?: string; q?: string; area?: string }>();
  const people = useAppStore((s) => s.healthPeople);
  const person = people.find((p) => p.id === params.person) ?? people[0];
  const [query, setQuery] = useState(params.q ?? '');
  /** Opened from one body area on the home card: show only that area. */
  const [area, setArea] = useState<string | null>(params.area ?? null);

  /*
   * Home readings AND lab results, merged per measure (see healthMetrics.ts),
   * so "what is my sugar level?" finds the glucometer readings too.
   */
  const health = usePersonHealth(person?.id, people);
  const rows = useMemo(() => health.series.flatMap((s) => s.history), [health]);
  const groups = health.series;
  const suggestions = useMemo(() => suggestedQuestions(groups), [groups]);
  const answers = useMemo(() => searchLabResults(query, rows), [query, rows]);
  const searching = query.trim().length > 0;
  const checkups = useMemo(
    () => new Set(rows.filter((r) => r.source === 'lab').map((r) => dayKey(r.measuredAt))).size,
    [rows],
  );

  const byCategory = useMemo(() => {
    const map = new Map<string, TestGroup<MetricRow>[]>();
    for (const group of groups)
      map.set(group.category, [...(map.get(group.category) ?? []), group]);
    /*
     * Groups with something off first, so the screen opens on what needs a
     * look; then alphabetical. Inside a group, off results lead.
     */
    const offCount = (list: TestGroup<MetricRow>[]) =>
      list.filter((g) => isOutOfRange(g.latest.status) && !goodHdl(g)).length;
    return [...map.entries()]
      .map(([category, list]) => {
        const sorted = [...list].sort(
          (x, y) =>
            Number(isOutOfRange(y.latest.status) && !goodHdl(y)) -
            Number(isOutOfRange(x.latest.status) && !goodHdl(x)),
        );
        return [category, sorted] as const;
      })
      .sort(([a, la], [b, lb]) => offCount(lb) - offCount(la) || a.localeCompare(b));
  }, [groups]);

  // A new link (home card → one body area) re-selects, even if this screen is already open.
  useEffect(() => {
    setArea(params.area ?? null);
  }, [params.area]);

  // Keep the selected body-area chip in view.
  const chipScroll = useRef<ScrollView>(null);
  const chipX = useRef(new Map<string, number>());
  useEffect(() => {
    const x = area ? chipX.current.get(area) : 0;
    if (x !== undefined) chipScroll.current?.scrollTo({ x: Math.max(0, x - 8), animated: true });
  }, [area]);

  const title = !person
    ? 'Test results'
    : people.length === 1 || /^(me|myself|i)$/i.test(person.name.trim())
      ? 'My test results'
      : `${person.name.trim().split(' ')[0]}’s test results`;

  if (!person) {
    return (
      <Screen title={title} onBack={() => router.back()}>
        <Text variant="body" tone="secondary">
          Add a person in Health first.
        </Text>
      </Screen>
    );
  }

  const openTest = (group: TestGroup) =>
    router.push(
      `/mini/health/lab-test?person=${person.id}&key=${encodeURIComponent(group.testKey)}`,
    );

  const offTotal = groups.filter((g) => isOutOfRange(g.latest.status) && !goodHdl(g)).length;
  // An area this person has no results in (or a mangled link) shows everything.
  const activeArea = area && byCategory.some(([category]) => category === area) ? area : null;
  const shownCategories = activeArea
    ? byCategory.filter(([category]) => category === activeArea)
    : byCategory;

  return (
    <Screen
      title={title}
      onBack={() => router.back()}
      footer={
        <GradientButton
          label="Scan a report"
          icon="scan"
          onPress={() => router.push(`/mini/health/analyze?person=${person.id}`)}
        />
      }
    >
      {/* Search, answered offline from saved results. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: space.lg,
          borderRadius: radius.pill,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: searching ? colors.accent : colors.hairline,
        }}
      >
        <Ionicons name="search" size={18} color={colors.inkSecondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          autoFocus={params.focus === '1'}
          placeholder={suggestions[0] ?? 'Search a test, like sugar'}
          placeholderTextColor={colors.inkFaint}
          returnKeyType="search"
          autoCorrect={false}
          style={{ flex: 1, paddingVertical: space.md, fontSize: 15, color: colors.ink }}
        />
        {searching ? (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear">
            <Ionicons name="close-circle" size={18} color={colors.inkMuted} />
          </Pressable>
        ) : null}
      </View>

      <AnalyseRunBanner personId={person.id} />

      {rows.length === 0 ? (
        <Empty
          icon="flask-outline"
          title="No test results yet"
          message="Scan a lab report and AI reads every result into here, or add a home reading. Then look up any of them, any time, even offline."
          actionLabel="Scan a report"
          onAction={() => router.push(`/mini/health/analyze?person=${person.id}`)}
        />
      ) : searching ? (
        answers.length === 0 ? (
          <Surface>
            <View style={{ gap: space.sm, alignItems: 'center', paddingVertical: space.md }}>
              <Ionicons name="search-outline" size={28} color={colors.inkMuted} />
              <Text variant="heading">{`Nothing found for “${query.trim()}”`}</Text>
              <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
                Try the test name or a simple word, like “sugar”, “cholesterol”, “kidney” or
                “haemoglobin”.
              </Text>
            </View>
          </Surface>
        ) : (
          <View style={{ gap: space.md }}>
            <Label>{`${answers.length} ${answers.length === 1 ? 'TEST' : 'TESTS'} FOUND`}</Label>
            {answers.map((group) => (
              <AnswerCard key={group.testKey} group={group} onPress={() => openTest(group)} />
            ))}
            <AiDisclaimer compact />
          </View>
        )
      ) : (
        <>
          {/* Body areas as filters. "All" stays pinned; the areas scroll beside it. */}
          <Row gap={space.sm} style={{ marginRight: -space.lg }}>
            <AreaChip
              label="All"
              count={groups.length}
              off={offTotal}
              selected={activeArea === null}
              onPress={() => setArea(null)}
            />
            <View style={{ width: 1, alignSelf: 'stretch', marginVertical: 6, backgroundColor: colors.hairline }} />
          <ScrollView
            ref={chipScroll}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}
          >
            {byCategory.map(([category, list]) => (
              <AreaChip
                key={category}
                onLayout={(x) => {
                  chipX.current.set(category, x);
                  if (category === area) chipScroll.current?.scrollTo({ x: Math.max(0, x - 8), animated: false });
                }}
                category={category}
                label={categoryLook(category).short}
                count={list.length}
                off={list.filter((g) => isOutOfRange(g.latest.status) && !goodHdl(g)).length}
                selected={activeArea === category}
                onPress={() => setArea(category)}
              />
            ))}
          </ScrollView>
          </Row>

          {/* The overview, only on "All". */}
          {activeArea === null ? (
            <Surface padded={false} style={{ overflow: 'hidden' }}>
              <Row style={{ padding: space.lg, gap: space.sm }}>
                <SummaryFigure value={groups.length - offTotal} label="Normal" icon="checkmark-circle" color={colors.completed} />
                <SummaryFigure value={offTotal} label="To check" icon="alert-circle" color={colors.pending} />
              </Row>
              {checkups >= 2 ? (
                <Pressable
                  onPress={() => router.push(`/mini/health/compare?person=${person.id}`)}
                  accessibilityRole="button"
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.sm,
                    paddingHorizontal: space.lg,
                    paddingVertical: space.md,
                    borderTopWidth: 1,
                    borderTopColor: colors.hairline,
                    backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <Ionicons name="git-compare-outline" size={18} color={colors.accent} />
                  <Text variant="bodyStrong" tone="accent" style={{ flex: 1 }}>
                    {`Compare ${checkups} check-ups`}
                  </Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.accent} />
                </Pressable>
              ) : null}
            </Surface>
          ) : null}

          <View style={{ gap: space.xl }}>
            {shownCategories.map(([category, list]) => (
              <AreaSection key={category} category={category} list={list} onOpen={openTest} />
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}

/** One body-area filter: coloured icon, short name, a dot when something is off. */
function AreaChip({
  category,
  onLayout,
  label,
  count,
  off,
  selected,
  onPress,
}: {
  category?: string;
  onLayout?: (x: number) => void;
  label: string;
  count: number;
  off: number;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const look = category ? categoryLook(category) : null;
  const hue = look ? (mode === 'dark' ? shadeHex(look.color, 0.25) : look.color) : colors.accent;
  return (
    <Pressable
      onPress={onPress}
      onLayout={(e) => onLayout?.(e.nativeEvent.layout.x)}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${label}, ${count} tests${off > 0 ? `, ${off} to check` : ''}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: selected ? hue : colors.hairline,
        backgroundColor: selected
          ? look
            ? washFor(look.color, mode)
            : colors.accentSoft
          : pressed
            ? colors.surfaceSunken
            : colors.surface,
      })}
    >
      {look ? <Ionicons name={look.icon} size={15} color={hue} /> : null}
      <Text variant="small" style={{ fontWeight: '700' }}>
        {label}
      </Text>
      {off > 0 ? (
        <View
          style={{
            minWidth: 18,
            height: 18,
            paddingHorizontal: 5,
            borderRadius: 9,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.pendingSoft,
          }}
        >
          <Text variant="caption" color={colors.pending} style={{ fontSize: 11, fontWeight: '800' }}>
            {String(off)}
          </Text>
        </View>
      ) : (
        <Ionicons name="checkmark-circle" size={15} color={colors.completed} />
      )}
    </Pressable>
  );
}

function SummaryFigure({
  value,
  label,
  icon,
  color,
}: {
  value: number;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        gap: 2,
        alignItems: 'center',
        paddingVertical: space.md,
        borderRadius: radius.md,
        backgroundColor: colors.surfaceSunken,
      }}
    >
      <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }}>
        {String(value)}
      </Text>
      <Row gap={4} style={{ alignItems: 'center' }}>
        <Ionicons name={icon} size={13} color={color} />
        <Text variant="caption" tone="secondary" style={{ fontWeight: '700' }}>
          {label}
        </Text>
      </Row>
    </View>
  );
}

/** One test as an answer: the number, the verdict, the trend. */
function AnswerCard({
  group,
  onPress,
}: {
  group: TestGroup<MetricRow>;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();
  const latest = group.latest;
  const numeric = group.history.filter((r) => r.value !== null);
  const previous = numeric.length > 1 ? numeric[numeric.length - 2] : null;
  const change =
    previous && latest.value !== null ? latest.value - (previous.value as number) : null;

  return (
    <Surface onPress={onPress}>
      <View style={{ gap: space.md }}>
        <Row style={{ alignItems: 'flex-start', gap: space.md }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="caption" tone="secondary">
              {categoryLook(group.category).title}
            </Text>
            <Text variant="heading">{plainName(group.testKey, group.testName, group.latest.unit)}</Text>
          </View>
          <Ionicons
            name="chevron-forward"
            size={16}
            color={colors.inkMuted}
            style={{ marginTop: 4 }}
          />
        </Row>

        <Row style={{ alignItems: 'flex-end', gap: space.md }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="display" style={{ fontVariant: ['tabular-nums'] }}>
              {latest.valueText}
              {latest.unit ? (
                <Text variant="body" tone="secondary">{` ${latest.unit}`}</Text>
              ) : null}
            </Text>
            <Text variant="caption" tone="secondary">
              {`Last checked ${shortDate(latest.measuredAt)}`}
              {change !== null && previous
                ? ` · ${change === 0 ? 'same as' : change > 0 ? `up ${round(change)} from` : `down ${round(-change)} from`} ${shortDate(previous.measuredAt)}`
                : ''}
            </Text>
          </View>
          <LabStatusPill status={latest.status} />
        </Row>

        {numeric.length > 1 ? (
          <HealthChart
            points={numeric.map((r) => ({ at: r.measuredAt, value: r.value as number }))}
            band={labBand(latest)}
            height={96}
            color={colors.accent}
          />
        ) : null}
      </View>
    </Surface>
  );
}

function round(n: number): string {
  return String(Number(n.toFixed(2)));
}

function shortDate(date: Date): string {
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A high HDL is good news, not a result to flag. */
function goodHdl(group: TestGroup<MetricRow>): boolean {
  return group.testKey === 'hdl_cholesterol' && group.latest.status === 'high';
}

/**
 * One body area as a section going down the list:
 *
 *   ● Blood count                                   7 to check
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ ↑  Allergy cells (eosinophils) %               8 %       │
 *   │    Normal 1–6 · Better than Jun 2026                     │
 *   │ ✓  Haemoglobin                              13.4 g/dL    │
 *   └──────────────────────────────────────────────────────────┘
 *
 * Every test is the same simple row; the ones to check come first. The
 * range bar, the meaning and the chart are on the test's own page.
 */
function AreaSection({
  category,
  list,
  onOpen,
}: {
  category: string;
  list: readonly TestGroup<MetricRow>[];
  onOpen: (group: TestGroup) => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const look = categoryLook(category);
  const off = list.filter((g) => isOutOfRange(g.latest.status) && !goodHdl(g)).length;

  return (
    <Surface padded={false} style={{ overflow: 'hidden' }}>
      {/* The area's own header strip, tinted in its colour, so each group stands apart. */}
      <Row
        gap={space.md}
        style={{
          alignItems: 'center',
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          backgroundColor: washFor(look.color, mode),
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: look.color,
          }}
        >
          <Ionicons name={look.icon} size={18} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1, gap: 1 }}>
          <Text variant="heading" numberOfLines={1}>
            {look.title}
          </Text>
          <Text variant="caption" tone="secondary">
            {`${list.length} ${list.length === 1 ? 'test' : 'tests'}`}
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: space.sm,
            paddingVertical: 4,
            borderRadius: radius.pill,
            backgroundColor: colors.surface,
          }}
        >
          <Ionicons
            name={off > 0 ? 'alert-circle' : 'checkmark-circle'}
            size={14}
            color={off > 0 ? colors.pending : colors.completed}
          />
          <Text variant="caption" style={{ fontWeight: '700' }}>
            {off > 0 ? `${off} to check` : 'All normal'}
          </Text>
        </View>
      </Row>
      {list.map((group) => (
        <ResultLine key={group.testKey} group={group} first={false} onPress={() => onOpen(group)} />
      ))}
    </Surface>
  );
}

/**
 * One test, one calm row: a status icon, the everyday name with its normal
 * range under it, and the value on the right. A change since the last
 * check-up is added to the second line only when there is one.
 */
function ResultLine({
  group,
  first,
  onPress,
}: {
  group: TestGroup<MetricRow>;
  first: boolean;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();
  const latest = group.latest;
  const good = goodHdl(group);
  const off = isOutOfRange(latest.status) && !good;
  const status = labStatusStyle(good ? 'normal' : latest.status, colors);
  const name = plainName(group.testKey, group.testName, latest.unit);
  const normal = normalRangeText(latest);
  const trend = latestTrend(group.history);
  const moved = trend && (trend.trend === 'better' || trend.trend === 'worse') ? trend : null;
  const trendLook = moved ? trendStyle(moved.trend, colors) : null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${formatLabValue(latest)}, ${status.label}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Ionicons name={status.icon} size={20} color={status.fg} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" style={{ fontWeight: off ? '700' : '500' }} numberOfLines={2}>
          {name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {off ? (
            <Text variant="caption" style={{ fontWeight: '700' }}>{`${status.label} · `}</Text>
          ) : null}
          {normal ? `Normal ${normal}` : off ? '' : status.label}
          {moved && trendLook ? (
            <Text variant="caption" color={trendLook.fg} style={{ fontWeight: '700' }}>
              {` · ${trendLook.word} than ${shortMonth(moved.previous!.measuredAt)}`}
            </Text>
          ) : null}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text
          variant="figure"
          style={{ fontVariant: ['tabular-nums'] }}
          numberOfLines={1}
        >
          {tidyValue(latest.valueText)}
        </Text>
        {latest.unit ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {latest.unit}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** "Jun", or "Jun 2025" when it was another year. */
function shortMonth(date: Date): string {
  return date.getFullYear() === new Date().getFullYear()
    ? date.toLocaleDateString(undefined, { month: 'short' })
    : monthYear(date);
}
