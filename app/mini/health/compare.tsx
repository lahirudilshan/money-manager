import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Empty, Label, Row, Segmented, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { healthLabRepo } from '~/db/repositories';
import type { HealthLabResult } from '~/db/schema';
import { useAppStore } from '~/store/useAppStore';
import { compareTable, type CompareRow, type Trend } from '~/features/health/logic/reportCompare';
import { deriveStatus } from '~/features/health/logic/labReports';
import { canonicalKey, normalRangeText } from '~/features/health/logic/healthMetrics';
import { plainName, tidyValue } from '~/features/health/logic/plainTests';
import { labStatusStyle } from '~/features/health/components/LabUi';
import { monthYear, TrendCount, trendStyle } from '~/features/health/components/TrendChip';

/**
 * Every check-up side by side — the same tests, months apart.
 *
 *              NOV 26   JUN 26   FEB 26
 *   Blood sugar           Better
 *               101 ↑    120 ↑    130 ↑
 *   Haemoglobin           Worse
 *               12 ↓     14       14
 *
 * A column per check-up day (newest first, at most four so it fits a phone
 * without sideways scrolling), a row per test. Rows are grouped by how they
 * moved — worse, better, the same, only checked once — so the top of the
 * screen is what changed. Each cell is the value with its own low/high mark;
 * tap a row for the chart.
 */
const MAX_COLUMNS = 4;
type Filter = 'changed' | 'all';

const SECTIONS: { trend: Trend; title: string }[] = [
  { trend: 'worse', title: 'GOT WORSE' },
  { trend: 'better', title: 'GOT BETTER' },
  { trend: 'same', title: 'ABOUT THE SAME' },
  { trend: 'first', title: 'CHECKED ONCE' },
];

export default function CompareScreen() {
  const { colors, space } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ person?: string }>();
  const people = useAppStore((s) => s.healthPeople);
  const person = people.find((p) => p.id === params.person) ?? people[0];

  const results = useMemo(
    () =>
      person
        ? healthLabRepo.resultsByPerson(person.id).map((r) => ({
            ...r,
            status: deriveStatus(r.value, r.refLow, r.refHigh, r.status),
          }))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [person?.id, people],
  );
  const table = useMemo(() => compareTable(results, MAX_COLUMNS), [results]);
  const counts = useMemo(() => {
    const c: Record<Trend, number> = { better: 0, worse: 0, same: 0, first: 0 };
    for (const r of table.rows) c[r.trend] += 1;
    return c;
  }, [table]);
  const [filter, setFilter] = useState<Filter>(counts.better + counts.worse > 0 ? 'changed' : 'all');

  const title = 'Compare check-ups';
  if (!person) {
    return (
      <Screen title={title} onBack={() => router.back()}>
        <Text variant="body" tone="secondary">
          Add a person in Health first.
        </Text>
      </Screen>
    );
  }

  const openTest = (row: CompareRow<HealthLabResult>) =>
    router.push(`/mini/health/lab-test?person=${person.id}&key=${encodeURIComponent(row.testKey)}`);

  if (table.columns.length < 2) {
    return (
      <Screen title={title} onBack={() => router.back()}>
        <Empty
          icon="git-compare-outline"
          title="One check-up so far"
          message="When you scan the same kind of report again in a few months, every test is shown side by side here, with what got better or worse."
          actionLabel="Scan a report"
          onAction={() => router.push(`/mini/health/analyze?person=${person.id}`)}
        />
      </Screen>
    );
  }

  const oldest = table.columns[table.columns.length - 1].date;
  const sections = SECTIONS.filter(
    (s) => filter === 'all' || s.trend === 'better' || s.trend === 'worse',
  )
    .map((s) => ({ ...s, rows: table.rows.filter((r) => r.trend === s.trend) }))
    .filter((s) => s.rows.length > 0);

  return (
    <Screen title={title} onBack={() => router.back()}>
      <Surface>
        <View style={{ gap: space.md }}>
          <Text variant="small" tone="secondary">
            {`${table.columns.length} check-ups from ${monthYear(oldest)}. Each test is compared with the check-up before it.`}
          </Text>
          <Row gap={space.sm}>
            <TrendCount trend="better" n={counts.better} />
            <TrendCount trend="worse" n={counts.worse} />
            <TrendCount trend="same" n={counts.same} />
          </Row>
        </View>
      </Surface>

      <Segmented
        options={[
          { key: 'changed', label: `Changed · ${counts.better + counts.worse}`, icon: 'swap-vertical' },
          { key: 'all', label: `All tests · ${table.rows.length}`, icon: 'list' },
        ]}
        selectedKey={filter}
        onSelect={(k) => setFilter(k as Filter)}
      />

      {sections.length === 0 ? (
        <Surface>
          <Text variant="small" tone="secondary">
            Nothing moved enough to mention between your check-ups.
          </Text>
        </Surface>
      ) : null}

      {sections.map((section) => (
        <View key={section.trend} style={{ gap: space.sm }}>
          <Label>{`${section.title} · ${section.rows.length}`}</Label>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            <DateHeader columns={table.columns} />
            {section.rows.map((row) => (
              <TestRow key={row.testKey} row={row} onPress={() => openTest(row)} />
            ))}
          </Surface>
        </View>
      ))}

      <Row gap={6} style={{ justifyContent: 'center' }}>
        <Ionicons name="information-circle-outline" size={14} color={colors.inkMuted} />
        <Text variant="caption" tone="muted">
          Better means closer to the normal range.
        </Text>
      </Row>
    </Screen>
  );
}

/** The check-up dates over the value columns. */
function DateHeader({ columns }: { columns: { key: string; date: Date }[] }) {
  const { colors, space } = useTheme();
  return (
    <Row
      style={{
        paddingHorizontal: space.lg,
        paddingVertical: space.sm,
        backgroundColor: colors.surfaceSunken,
        gap: space.xs,
      }}
    >
      {columns.map((c, i) => (
        <Text
          key={c.key}
          variant="label"
          tone={i === 0 ? undefined : 'muted'}
          style={{ flex: 1, textAlign: 'center' }}
          numberOfLines={1}
        >
          {monthYear(c.date).toUpperCase()}
        </Text>
      ))}
    </Row>
  );
}

function TestRow({ row, onPress }: { row: CompareRow<HealthLabResult>; onPress: () => void }) {
  const { colors, space } = useTheme();
  const look = trendStyle(row.trend, colors);
  const latest = row.cells.find((c) => c !== null) ?? null;
  const normal = latest ? normalRangeText({ ...latest, testKey: row.testKey }) : null;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${plainName(row.testKey, row.testName, row.unit)}, ${look.word}`}
      style={({ pressed }) => ({
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        gap: space.sm,
        borderTopWidth: 1,
        borderTopColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Row gap={space.sm} style={{ alignItems: 'center' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {plainName(row.testKey, row.testName, row.unit)}
          </Text>
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {normal ? `Normal: ${normal}${row.unit ? ` ${row.unit}` : ''}` : (row.unit ?? 'No range printed')}
          </Text>
        </View>
        {row.trend !== 'first' ? (
          <Row gap={4} style={{ alignItems: 'center' }}>
            <Ionicons name={look.icon} size={14} color={look.fg} />
            <Text variant="caption" color={look.fg} style={{ fontWeight: '700' }}>
              {look.word}
            </Text>
          </Row>
        ) : null}
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      </Row>
      <Row gap={space.xs}>
        {row.cells.map((cell, i) => (
          <Cell key={i} cell={cell} latest={i === 0} />
        ))}
      </Row>
    </Pressable>
  );
}

/** One value: soft tint and an arrow when it was off that day. */
function Cell({ cell, latest }: { cell: HealthLabResult | null; latest: boolean }) {
  const { colors, radius } = useTheme();
  if (!cell) {
    return (
      <View style={{ flex: 1, alignItems: 'center', paddingVertical: 6 }}>
        <Text variant="caption" tone="muted">
          Not tested
        </Text>
      </View>
    );
  }
  const off = cell.status !== 'normal' && cell.status !== 'unknown' && !(canonicalKey(cell.testKey) === 'hdl_cholesterol' && cell.status === 'high');
  const status = labStatusStyle(cell.status, colors);
  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        paddingVertical: 6,
        borderRadius: radius.sm,
        backgroundColor: off ? status.bg : colors.surfaceSunken,
      }}
    >
      <Text
        variant={latest ? 'figure' : 'small'}
        tone={latest ? undefined : 'secondary'}
        style={{ fontVariant: ['tabular-nums'], fontWeight: latest ? '700' : '600' }}
        numberOfLines={1}
      >
        {tidyValue(cell.valueText)}
      </Text>
      {off ? <Ionicons name={status.icon} size={12} color={status.fg} /> : null}
    </View>
  );
}

