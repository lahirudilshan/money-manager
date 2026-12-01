import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { formatPeriod, periodKey } from '~/features/budget/logic/planning';
import { computeCategoryInsights, tidyName } from '~/features/budget/logic/categoryInsights';
import { smsFromNote } from '~/features/accounts/logic/transactionSms';
import { isInterestTax } from '~/features/budget/logic/interestTax';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Months shown before "Show older". */
const MONTH_STEP = 3;

/**
 * Every payment ever logged against one category, newest first, grouped by
 * month — the "what happened here" answer the category screen was missing.
 *
 *   NOVEMBER 2026                                   Rs 12,400 out
 *   [icon]  Keells Super                                   4,200.00
 *           Groceries · 25 Nov, 2:14 PM · [SMS]
 *
 * Each row says what it was (the payment's name), which bill it went to, the
 * day and time, and whether a bank SMS is behind it. Tapping opens the full
 * payment with the SMS word for word. Money out is red with no minus; money in
 * is green with "+", the same as every statement row.
 *
 * Reads `history`, which holds every month and archived lines too — a bill
 * removed from the plan still paid what it paid.
 */
export function CategoryHistory({
  categoryId,
  income,
  planMinor,
  lineId,
}: {
  categoryId: string;
  income: boolean;
  /** The category's monthly plan — each month is compared against it. */
  planMinor: number;
  /**
   * Lock to one bill: the bill screen's "payment history" under its chart. No
   * chips, no summary card (the chart above already says it), no heading.
   */
  lineId?: string;
}) {
  const { colors, space, radius } = useTheme();
  const router = useRouter();
  const transactions = useAppSelector((s) => s.history?.transactions);
  const lines = useAppSelector((s) => s.history?.lines ?? s.subcategories);
  const [chosenLine, setLineFilter] = useState<string | null>(null);
  const lineFilter = lineId ?? chosenLine;
  /** Flat inside a host card: no own background, rows aligned to the card's padding. */
  const flatStyle = { backgroundColor: 'transparent', borderWidth: 0, shadowOpacity: 0, elevation: 0 } as const;
  const rowPad = lineId ? 0 : space.lg;
  const [monthsShown, setMonthsShown] = useState(MONTH_STEP);

  const categoryLines = useMemo(
    () => (lines ?? []).filter((line) => line.categoryId === categoryId),
    [lines, categoryId],
  );
  const lineById = useMemo(() => new Map(categoryLines.map((l) => [l.id, l])), [categoryLines]);

  const entries = useMemo(
    () =>
      (transactions ?? [])
        .filter((t) => lineById.has(t.subcategoryId))
        .sort((a, b) => +new Date(b.date) - +new Date(a.date)),
    [transactions, lineById],
  );
  // Only bills that actually have history get a chip.
  const linesWithHistory = useMemo(() => {
    const used = new Set(entries.map((t) => t.subcategoryId));
    return categoryLines.filter((l) => used.has(l.id));
  }, [entries, categoryLines]);

  const filtered = lineFilter ? entries.filter((t) => t.subcategoryId === lineFilter) : entries;
  // A bill chip compares against that bill's own plan, not the whole category's.
  const filterPlan = lineFilter ? (lineById.get(lineFilter)?.plannedMinor ?? 0) : planMinor;
  const insights = useMemo(
    () => computeCategoryInsights(filtered, { income, currentPeriod: periodKey(new Date()), planMinor: filterPlan }),
    [filtered, income, filterPlan],
  );
  const monthTotal = useMemo(() => new Map(insights.months.map((m) => [m.period, m.totalMinor])), [insights]);

  const months = useMemo(() => {
    const byMonth = new Map<string, typeof filtered>();
    for (const t of filtered) {
      const list = byMonth.get(t.period) ?? [];
      list.push(t);
      byMonth.set(t.period, list);
    }
    return [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  /** Money in: received on an income line, or a refund on a spending one. */
  const isIncoming = (amountMinor: number) => (income ? amountMinor > 0 : amountMinor < 0);
  const totalOut = filtered.reduce((sum, t) => sum + (isIncoming(t.amountMinor) ? 0 : Math.abs(t.amountMinor)), 0);
  const totalIn = filtered.reduce((sum, t) => sum + (isIncoming(t.amountMinor) ? Math.abs(t.amountMinor) : 0), 0);

  const chip = (key: string | null, label: string) => {
    const active = lineFilter === key;
    return (
      <Pressable
        key={key ?? 'all'}
        onPress={() => {
          setLineFilter(key);
          setMonthsShown(MONTH_STEP);
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        style={{
          paddingHorizontal: space.md,
          paddingVertical: 6,
          borderRadius: radius.pill,
          backgroundColor: active ? colors.accentSoft : colors.surfaceSunken,
        }}
      >
        <Text variant="caption" color={active ? colors.accentInk : colors.inkSecondary}>
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={{ gap: space.sm }}>
      {lineId ? null : (
      <Row justify="space-between" align="center">
        <Label>HISTORY</Label>
        {filtered.length > 0 ? (
          <Text variant="caption" tone="muted">
            {filtered.length} {filtered.length === 1 ? 'payment' : 'payments'}
            {income
              ? ` · +${formatMoney(totalIn, { compact: true })} in`
              : ` · ${formatMoney(totalOut, { compact: true })} out`}
          </Text>
        ) : null}
      </Row>
      )}

      {!lineId && linesWithHistory.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {chip(null, 'All')}
          {linesWithHistory.map((l) => chip(l.id, l.name))}
        </ScrollView>
      ) : null}

      {!lineId && filtered.length > 0 ? (
        <InsightsCard insights={insights} income={income} planMinor={filterPlan} />
      ) : null}

      {filtered.length === 0 ? (
        <Surface>
          <Row gap={space.md} align="center">
            <Ionicons name="time-outline" size={22} color={colors.inkMuted} />
            <Text variant="small" tone="secondary" style={{ flex: 1 }}>
              Nothing logged here yet. Payments you add, or confirm from a bank SMS, show up here with
              their date and message.
            </Text>
          </Row>
        </Surface>
      ) : (
        months.slice(0, monthsShown).map(([period, list]) => {
          const monthOut = list.reduce((s, t) => s + (isIncoming(t.amountMinor) ? 0 : Math.abs(t.amountMinor)), 0);
          const monthIn = list.reduce((s, t) => s + (isIncoming(t.amountMinor) ? Math.abs(t.amountMinor) : 0), 0);
          // Income reads NET: tax withheld on interest comes back off what arrived.
          const headline = income ? monthIn - monthOut : monthOut;
          const monthTax = list.reduce(
            (sum, t) => sum + (isInterestTax(t, lineById.get(t.subcategoryId)) ? -t.amountMinor : 0),
            0,
          );
          return (
            <View key={period} style={{ gap: space.xs }}>
              {/*
                Month header on two lines so nothing runs off the edge:
                  November 2026                         11.3K
                  5 payments                    75% under plan
              */}
              <View style={{ paddingHorizontal: lineId ? 0 : space.xs, paddingTop: space.sm, gap: 1 }}>
                <Row justify="space-between" align="center">
                  <Text variant="bodyStrong">{formatPeriod(period)}</Text>
                  <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                    {income ? '+' : ''}
                    {formatMoney(headline, { compact: true })}
                  </Text>
                </Row>
                <Row justify="space-between" align="center">
                  <Text variant="caption" tone="muted">
                    {list.length} {list.length === 1 ? 'payment' : 'payments'}
                    {!income && monthIn > 0 ? ` · +${formatMoney(monthIn, { compact: true })} back` : ''}
                    {monthTax > 0 ? ` · −${formatMoney(monthTax, { showDecimals: true })} tax` : ''}
                  </Text>
                  <PlanNote totalMinor={monthTotal.get(period) ?? 0} planMinor={filterPlan} income={income} />
                </Row>
              </View>
              {/* Inside the bill screen's card the rows sit flat — no card in a card. */}
              <Surface padded={false} style={lineId ? flatStyle : { overflow: 'hidden' }}>
                {list.map((txn, index) => {
                  const line = lineById.get(txn.subcategoryId);
                  const sms = smsFromNote(txn.note);
                  const incoming = isIncoming(txn.amountMinor);
                  const when = new Date(txn.date);
                  const hasTime = when.getHours() !== 0 || when.getMinutes() !== 0;
                  const day = when.getDate();
                  const weekday = when.toLocaleDateString(undefined, { weekday: 'short' });
                  const date = when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
                  const time = hasTime
                    ? when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
                    : null;
                  const minor = Math.abs(txn.amountMinor);
                  const amount = `${incoming ? '+' : ''}${formatMoney(minor, { showCurrency: false, showDecimals: minor % 100 !== 0 })}`;
                  const title = tidyName(txn.name);
                  const userNote = !sms && txn.note?.trim() ? txn.note.trim() : null;
                  // The bill name only helps on the category screen, where rows mix bills.
                  const sub = [lineId ? null : line?.name, time, userNote].filter(Boolean).join(' · ');
                  return (
                    <View key={txn.id}>
                      {index === 0 ? null : <Divider style={{ marginLeft: rowPad + 40 + space.md }} />}
                      <Pressable
                        onPress={() => router.push(`/transaction/view/${txn.id}`)}
                        accessibilityRole="button"
                        accessibilityLabel={`${title}, ${line?.name ?? ''}, ${date}${time ? ` ${time}` : ''}, ${incoming ? 'money in' : 'money out'} ${amount}${sms ? ', from bank SMS' : ''}. Open detail.`}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: space.md,
                          paddingHorizontal: rowPad,
                          paddingVertical: space.sm + 2,
                          opacity: pressed ? 0.6 : 1,
                        })}
                      >
                        {/* The date as a small calendar tile — the row's anchor. */}
                        <View
                          style={{
                            width: 40,
                            height: 40,
                            borderRadius: 10,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: colors.surfaceSunken,
                          }}
                        >
                          <Text variant="bodyStrong" style={{ fontSize: 15, lineHeight: 17 }}>
                            {day}
                          </Text>
                          <Text variant="caption" tone="muted" style={{ fontSize: 9, lineHeight: 11, fontWeight: '700' }}>
                            {weekday.toUpperCase()}
                          </Text>
                        </View>
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text variant="body" numberOfLines={1} style={{ fontWeight: '600' }}>
                            {title}
                          </Text>
                          <Row gap={5} align="center">
                            {sms ? (
                              <Ionicons name="chatbubble-ellipses" size={11} color={colors.accent} />
                            ) : null}
                            <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
                              {sub || (sms ? 'From bank SMS' : 'Added by hand')}
                            </Text>
                          </Row>
                        </View>
                        <Text
                          variant="bodyStrong"
                          color={incoming ? colors.completed : colors.danger}
                          style={{ fontVariant: ['tabular-nums'] }}
                        >
                          {amount}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </Surface>
            </View>
          );
        })
      )}

      {months.length > monthsShown ? (
        <Pressable
          onPress={() => setMonthsShown((n) => n + MONTH_STEP)}
          accessibilityRole="button"
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: space.md,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text variant="bodyStrong" color={colors.accentInk}>
            Show older months ({months.length - monthsShown} more)
          </Text>
          <Ionicons name="chevron-down" size={16} color={colors.accentInk} />
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Four plain answers above the list: what a usual month costs, how this month
 * compares, when money last moved here, and the single biggest payment.
 */
function InsightsCard({
  insights,
  income,
  planMinor,
}: {
  insights: ReturnType<typeof computeCategoryInsights>;
  income: boolean;
  planMinor: number;
}) {
  const { colors, space } = useTheme();
  const { averageMinor, averageOver, current, currentVsAverage, last, biggest, topPlace, overPlanMonths, months } =
    insights;
  const thisMonth = current?.totalMinor ?? 0;

  // "Higher than usual" is bad for spending, good for income.
  let compare: { text: string; color: string } | null = null;
  if (currentVsAverage != null) {
    const pct = Math.round(Math.abs(currentVsAverage) * 100);
    if (pct < 5) compare = { text: 'about usual', color: colors.inkSecondary };
    else {
      const up = currentVsAverage > 0;
      const good = income ? up : !up;
      compare = { text: `${pct}% ${up ? 'above' : 'below'} usual`, color: good ? colors.completed : colors.danger };
    }
  }

  const lastWhen = last
    ? last.daysAgo === 0
      ? 'today'
      : last.daysAgo === 1
        ? 'yesterday'
        : `${last.daysAgo} days ago`
    : null;

  const tile = (label: string, value: string, sub: React.ReactNode) => (
    <View style={{ flexBasis: '47%', flexGrow: 1, gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="bodyStrong" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
      {sub}
    </View>
  );
  const caption = (text: string, color?: string) => (
    <Text variant="caption" tone={color ? undefined : 'muted'} color={color} numberOfLines={1}>
      {text}
    </Text>
  );

  return (
    <Surface style={{ gap: space.md }}>
      <Row gap={space.md} style={{ flexWrap: 'wrap', rowGap: space.md }}>
        {tile(
          'USUAL MONTH',
          averageMinor != null ? formatMoney(averageMinor, { compact: true }) : '—',
          caption(
            averageMinor != null
              ? `avg of ${averageOver} ${averageOver === 1 ? 'month' : 'months'}`
              : 'needs a past month',
          ),
        )}
        {tile(
          'THIS MONTH',
          formatMoney(thisMonth, { compact: true }),
          compare ? caption(compare.text, compare.color) : caption(current ? 'first month' : 'nothing yet'),
        )}
        {tile(
          income ? 'LAST RECEIVED' : 'LAST PAYMENT',
          last ? formatMoney(Math.abs(last.txn.amountMinor), { compact: true }) : '—',
          last ? caption(`${last.txn.name} · ${lastWhen}`) : null,
        )}
        {tile(
          'BIGGEST',
          biggest ? formatMoney(biggest.amountMinor, { compact: true }) : '—',
          biggest
            ? caption(
                `${biggest.name} · ${new Date(biggest.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' })}`,
              )
            : null,
        )}
      </Row>
      {topPlace || (planMinor > 0 && months.length > 1) ? (
        <>
          <Divider />
          <View style={{ gap: 4 }}>
            {topPlace ? (
              <Row gap={6} align="center">
                <Ionicons name="storefront-outline" size={14} color={colors.inkMuted} />
                <Text variant="caption" tone="secondary" style={{ flex: 1 }} numberOfLines={1}>
                  {income ? 'Mostly from' : 'Most often'} {topPlace.name} — {topPlace.count}×,{' '}
                  {formatMoney(topPlace.totalMinor, { compact: true })}
                </Text>
              </Row>
            ) : null}
            {planMinor > 0 && months.length > 1 ? (
              <Row gap={6} align="center">
                <Ionicons name="flag-outline" size={14} color={colors.inkMuted} />
                <Text variant="caption" tone="secondary" style={{ flex: 1 }}>
                  {overPlanMonths === 0
                    ? `${income ? 'Reached' : 'Within'} the ${formatMoney(planMinor, { compact: true })} plan every month`
                    : `${income ? 'Short of' : 'Over'} the ${formatMoney(planMinor, { compact: true })} plan in ${overPlanMonths} of ${months.length} months`}
                </Text>
              </Row>
            ) : null}
          </View>
        </>
      ) : null}
    </Surface>
  );
}

/** "75% under plan" / "12% over plan", coloured by whether that's good. Silent within 5%. */
function PlanNote({ totalMinor, planMinor, income }: { totalMinor: number; planMinor: number; income: boolean }) {
  const { colors } = useTheme();
  if (planMinor <= 0 || totalMinor <= 0) return null;
  const diff = totalMinor / planMinor - 1;
  const pct = Math.round(Math.abs(diff) * 100);
  if (pct < 5) {
    return (
      <Text variant="caption" tone="muted">
        on plan
      </Text>
    );
  }
  const good = income ? diff > 0 : diff < 0;
  return (
    <Text variant="caption" color={good ? colors.completed : colors.danger} style={{ fontWeight: '600' }}>
      {pct}% {diff > 0 ? 'over' : 'under'} plan
    </Text>
  );
}
