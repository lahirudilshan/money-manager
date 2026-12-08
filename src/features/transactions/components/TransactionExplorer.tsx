import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  comparableSpan,
  spanFor,
  type DateSpan,
} from "~/features/budget/logic/rangeSpending";
import { ExploreCalendar } from "~/features/transactions/components/ExploreCalendar";
import {
  ExploreFilterSheet,
  QUICK,
  TYPES,
  type ExploreSort,
} from "~/features/transactions/components/ExploreFilterSheet";
import {
  PeriodFilter,
  periodTitle,
  periodTotals,
} from "~/shared/components/period/PeriodPicker";
import { ExploreStats } from "~/features/transactions/components/ExploreStats";
import {
  activeFilterCount,
  exploreFacets,
  payeeKey,
  DEFAULT_EXPLORE,
  isWholeMonth,
  NO_ACCOUNT,
  shiftSpan,
  spanHoldsToday,
  spanLabel,
  type ExploreDay,
  type ExploreRow,
  type ExploreState,
  type PartKind,
  type TxnFilter,
} from "~/features/transactions/logic/explore";
import { FilterChip, FilterRow } from "~/shared/components/FilterChip";
import {
  GradientCard,
  Label,
  Row,
  Segmented,
  Surface,
  Text,
} from "~/shared/components/ui";
import { accountName } from "~/shared/data/banks";
import { legCurrency } from "~/features/rates/logic/standardRate";
import { formatMoney } from "~/shared/lib/money";
import { HERO_GRADIENTS, washFor } from "~/shared/theme";
import { useTheme } from "~/shared/theme/ThemeProvider";
import {
  selectExplore,
  selectExploreTrend,
  useAppSelector,
  useAppStore,
} from "~/store/useAppStore";

/** Rows shown before "Show more" — a year of payments is thousands. */
const PAGE = 80;

const SORT_LABEL = {
  newest: "Newest first",
  oldest: "Oldest first",
  largest: "Largest first",
  smallest: "Smallest first",
} as const;
/** The short form on the Sort chip. */
const SORT_SHORT = {
  newest: "Newest",
  oldest: "Oldest",
  largest: "Largest",
  smallest: "Smallest",
} as const;

/** The Period dropdown in the filter row. */
const QUICK_PERIODS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "thisWeek", label: "This week" },
  { key: "thisMonth", label: "This month" },
  { key: "thisYear", label: "This year" },
] as const;

type ViewMode = "list" | "calendar" | "stats";

const KIND_LABEL: Partial<Record<PartKind, string>> = {
  refund: "Refund",
  reversal: "Taken back",
  transferIn: "Transfer in",
  cardPayment: "Card payment",
};

function toFilter(state: ExploreState, span: DateSpan): TxnFilter {
  return {
    span,
    type: state.type,
    categoryIds: state.categoryIds,
    lineIds: state.lineIds,
    accountIds: state.accountIds,
    minMinor: state.minMinor,
    maxMinor: state.maxMinor,
    payees: state.payees,
    flags: state.flags,
    days: state.days,
    houseIds: state.houseIds,
  };
}

function spanOf(state: ExploreState): DateSpan {
  return state.range === "custom" && state.custom
    ? state.custom
    : spanFor(state.range === "custom" ? "thisMonth" : state.range, new Date());
}

/**
 * The Transactions tab — every money movement, the way money apps show it.
 *
 *   ‹ December ›                 the period, stepped a month (or week, day) at a time
 *   Income · Expense · Balance   for exactly what the filters show
 *   List | Calendar | Stats      three ways to look at the same transactions
 *   Filter + active chips        type, accounts, categories, bills, amount
 *
 * Opened pre-filtered by other screens through route params (see
 * `stateFromParams`); the tab remounts this with a new `initial` when they
 * change.
 */
export function TransactionExplorer({
  initial = DEFAULT_EXPLORE,
  bottomPadding = 0,
  scrollRef,
}: {
  initial?: ExploreState;
  bottomPadding?: number;
  scrollRef?: React.Ref<ScrollView>;
}) {
  const { colors, radius, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [state, setState] = useState<ExploreState>(initial);
  const [view, setView] = useState<ViewMode>("list");
  const [sheet, setSheet] = useState<null | "filter">(null);
  const [shown, setShown] = useState(PAGE);
  const [dayPicked, setDayPicked] = useState<string | null>(null);
  /** Newest first like a statement; Largest answers "where did the big money go". */
  const [sort, setSort] = useState<ExploreSort>("newest");

  const history = useAppSelector((s) => s.history);
  const cards = useAppSelector((s) => s.cards);

  const span = spanOf(state);
  const fromMs = span.from.getTime();
  const toMs = span.to.getTime();
  const key = JSON.stringify({ ...state, custom: null, fromMs, toMs });

  const result = useMemo(
    () =>
      selectExplore(
        useAppStore.getState(),
        toFilter(state, { from: new Date(fromMs), to: new Date(toMs) }),
      ),
    // `history` and `cards` are what it reads; the key is the filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, cards, key],
  );
  // The same filter one period earlier, cut to the same days while this one runs — "vs last month".
  const previous = useMemo(() => {
    const today = new Date();
    const span0 = { from: new Date(fromMs), to: new Date(toMs) };
    const prev = comparableSpan(shiftSpan(span0, -1), span0, today);
    return selectExplore(useAppStore.getState(), toFilter(state, prev), today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, cards, key]);
  const trend = useMemo(
    () =>
      view === "stats"
        ? selectExploreTrend(
            useAppStore.getState(),
            toFilter(state, span),
            new Date(toMs - 86_400_000),
            6,
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, cards, key, view],
  );

  useEffect(() => {
    setShown(PAGE);
    setDayPicked(null);
  }, [key]);

  const catById = useMemo(
    () => new Map(history.categories.map((c) => [c.id, c])),
    [history.categories],
  );
  const lineById = useMemo(
    () => new Map(history.lines.map((l) => [l.id, l])),
    [history.lines],
  );
  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const nameOfAccount = useCallback(
    (id: string | null) =>
      id == null || id === NO_ACCOUNT
        ? "No account"
        : cardById.get(id)
          ? accountName(cardById.get(id)!)
          : "Account",
    [cardById],
  );

  const home = (useAppSelector((s) => s.currency) || "LKR").toUpperCase();
  /** A move's end in its own currency — a USD → LKR conversion shows both sides. */
  const currencyOf = useCallback(
    (id: string | null, leg: string | null | undefined) =>
      legCurrency(id ? cardById.get(id) : undefined, leg, home) ?? home,
    [cardById, home],
  );
  const patch = (p: Partial<ExploreState>) => setState((s) => ({ ...s, ...p }));
  /** The quick period the current span is, if any — the Period chip's label. */
  const quickPeriod = QUICK_PERIODS.find((q) => {
    const qs = spanFor(q.key, new Date());
    return qs.from.getTime() === fromMs && qs.to.getTime() === toMs;
  });
  const filters = activeFilterCount(state);
  const balance = result.incomeMinor - result.expenseMinor;

  const countFor = useCallback(
    (draft: ExploreState) =>
      selectExplore(useAppStore.getState(), toFilter(draft, spanOf(draft)))
        .count,
    [],
  );
  /** What each filter choice would leave, so the sheet lists only what this period holds. */
  const facetsFor = useCallback(
    (draft: ExploreState) =>
      exploreFacets(draft, (s) =>
        selectExplore(
          useAppStore.getState(),
          toFilter(s, spanOf(s)),
        ).dayGroups.flatMap((d) => d.rows),
      ),
    [],
  );

  /**
   * Money per day under the current filters, for the period sheet — built only
   * when it opens (one pass over all history), so every figure in it is a lookup.
   */
  const filterKey = JSON.stringify({ ...state, range: null, custom: null });
  const periodTotalsNow = useCallback(
    () =>
      periodTotals(
        selectExplore(
          useAppStore.getState(),
          toFilter(state, {
            from: new Date(1970, 0, 1),
            to: new Date(2200, 0, 1),
          }),
        ).dayGroups.map((d) => ({
          date: d.date,
          out: d.expenseMinor,
          in: d.incomeMinor,
        })),
      ),
    // `history` and `cards` are what it reads; the key is the filter without its period.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [history, cards, filterKey],
  );
  /** Where "All time" starts: the oldest thing recorded. */
  const earliest = useMemo(() => {
    let min = Date.now();
    for (const t of history.transactions)
      min = Math.min(min, new Date(t.date).getTime());
    return new Date(min);
  }, [history.transactions]);

  const houses = useAppSelector((s) => s.houses);
  /** A payee key back to the name as written on a transaction. */
  const payeeLabel = (k: string) =>
    history.transactions.find((t) => payeeKey(t.name) === k)?.name.trim() ?? k;

  // The removable chips, one per thing filtered on.
  const active: {
    key: string;
    label: string;
    icon: string;
    remove: () => void;
  }[] = [];
  if (state.type !== "all") {
    const t = TYPES.find((x) => x.key === state.type)!;
    active.push({
      key: "type",
      label: t.label,
      icon: t.icon,
      remove: () => patch({ type: "all" }),
    });
  }
  for (const id of state.accountIds)
    active.push({
      key: `a${id}`,
      label: nameOfAccount(id),
      icon: "wallet-outline",
      remove: () =>
        patch({ accountIds: state.accountIds.filter((x) => x !== id) }),
    });
  for (const id of state.categoryIds)
    active.push({
      key: `c${id}`,
      label: catById.get(id)?.name ?? "Category",
      icon: catById.get(id)?.icon ?? "albums-outline",
      remove: () =>
        patch({ categoryIds: state.categoryIds.filter((x) => x !== id) }),
    });
  for (const id of state.lineIds)
    active.push({
      key: `l${id}`,
      label: lineById.get(id)?.name ?? "Bill",
      icon: "receipt-outline",
      remove: () => patch({ lineIds: state.lineIds.filter((x) => x !== id) }),
    });
  for (const q of QUICK) {
    const on =
      q.key === "weekdays" || q.key === "weekends"
        ? state.days === q.key
        : state.flags.includes(q.key);
    if (!on) continue;
    active.push({
      key: `q${q.key}`,
      label: q.label,
      icon: q.icon,
      remove: () =>
        q.key === "weekdays" || q.key === "weekends"
          ? patch({ days: "any" })
          : patch({ flags: state.flags.filter((x) => x !== q.key) }),
    });
  }
  for (const k of state.payees)
    active.push({
      key: `p${k}`,
      label: payeeLabel(k),
      icon: "storefront-outline",
      remove: () => patch({ payees: state.payees.filter((x) => x !== k) }),
    });
  for (const id of state.houseIds)
    active.push({
      key: `h${id}`,
      label: houses.find((h) => h.id === id)?.name ?? "House",
      icon: "home-outline",
      remove: () => patch({ houseIds: state.houseIds.filter((x) => x !== id) }),
    });
  if (state.minMinor != null || state.maxMinor != null) {
    const lo =
      state.minMinor != null
        ? formatMoney(state.minMinor, { compact: true })
        : null;
    const hi =
      state.maxMinor != null
        ? formatMoney(state.maxMinor, { compact: true })
        : null;
    active.push({
      key: "amt",
      label: lo && hi ? `${lo} – ${hi}` : lo ? `${lo} or more` : `Up to ${hi}`,
      icon: "cash-outline",
      remove: () => patch({ minMinor: null, maxMinor: null }),
    });
  }

  const visibleDays = useMemo(() => {
    let left = shown;
    const out: ExploreDay[] = [];
    // Largest: one list, biggest first, no day headings (a day says nothing about size).
    if (sort === "largest" || sort === "smallest") {
      const dir = sort === "largest" ? -1 : 1;
      const rows = result.dayGroups
        .flatMap((d) => d.rows)
        .sort((a, b) => dir * (a.amountMinor - b.amountMinor))
        .slice(0, shown);
      return rows.length > 0
        ? [
            {
              key: sort,
              date: new Date(0),
              expenseMinor: 0,
              incomeMinor: 0,
              rows,
            },
          ]
        : [];
    }
    const groups =
      sort === "oldest"
        ? [...result.dayGroups]
            .reverse()
            .map((d) => ({ ...d, rows: [...d.rows].reverse() }))
        : result.dayGroups;
    for (const day of groups) {
      if (left <= 0) break;
      out.push(
        left >= day.rows.length
          ? day
          : { ...day, rows: day.rows.slice(0, left) },
      );
      left -= day.rows.length;
    }
    return out;
  }, [result, shown, sort]);
  const totalRows = result.count;

  const openRow = (row: ExploreRow) => {
    if (row.source === "transaction")
      router.push(`/transaction/view/${row.id}`);
    else if (row.fromLeg === "foreign" || row.toLeg === "foreign")
      router.push("/conversions");
    else if (row.toAccountId) router.push(`/account/${row.toAccountId}`);
  };
  /** Hold a row: the quick things people do to a payment, without opening it. */
  const rowActions = (row: ExploreRow) => {
    if (row.source !== "transaction") return;
    const txn = history.transactions.find((t) => t.id === row.id);
    Alert.alert(
      row.name,
      `${formatMoney(row.amountMinor)} · ${row.lineNames.join(", ")}`,
      [
        { text: "Open", onPress: () => openRow(row) },
        ...(txn
          ? [
              {
                text: "Add again",
                onPress: () =>
                  router.push({
                    pathname: "/transaction/new",
                    params: {
                      amount: String(Math.abs(txn.amountMinor)),
                      subcategoryId: txn.subcategoryId,
                      direction: row.incoming ? "in" : "out",
                      ...(txn.cardId ? { cardId: txn.cardId } : {}),
                    },
                  }),
              },
              {
                text: "Show only this bill",
                onPress: () => {
                  patch({ lineIds: [txn.subcategoryId] });
                },
              },
              {
                text: "Delete",
                style: "destructive" as const,
                onPress: () =>
                  Alert.alert(
                    `Delete “${row.name}”?`,
                    "You can undo right after.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Delete",
                        style: "destructive",
                        onPress: () =>
                          useAppStore.getState().deleteTransaction(txn.id),
                      },
                    ],
                  ),
              },
            ]
          : []),
        { text: "Cancel", style: "cancel" },
      ],
    );
  };

  const dayList = (days: readonly ExploreDay[]) =>
    days.map((day) => (
      <Surface key={day.key} padded={false} style={{ overflow: "hidden" }}>
        {day.key === "largest" ? null : <DayHeader day={day} />}
        <View>
          {day.rows.map((row, i) => (
            <TxnRow
              key={`${row.source}${row.id}`}
              row={row}
              first={i === 0}
              category={
                row.categoryId ? catById.get(row.categoryId) : undefined
              }
              nameOfAccount={nameOfAccount}
              currencyOf={currencyOf}
              showDate={day.key === "largest"}
              onPress={() => openRow(row)}
              onLongPress={() => rowActions(row)}
            />
          ))}
        </View>
      </Surface>
    ));

  const pickedDay = dayPicked
    ? result.dayGroups.find((d) => d.key === dayPicked)
    : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      {/* Pinned: title, and the period you are looking at. */}
      <View
        style={{
          paddingTop: insets.top + space.sm,
          paddingBottom: space.sm,
          paddingHorizontal: space.lg,
          borderBottomWidth: 1,
          borderBottomColor: colors.hairline,
          backgroundColor: colors.canvas,
        }}
      >
        <PeriodFilter
          span={span}
          onChange={(next) => patch({ range: "custom", custom: next })}
          earliest={earliest}
          totals={periodTotalsNow}
          leading={
            <IconButton
              icon="search-outline"
              label="Search transactions"
              onPress={() =>
                router.push({
                  pathname: "/search",
                  params: { only: "transactions" },
                })
              }
            />
          }
        />
      </View>

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: space.lg,
          paddingBottom: bottomPadding + space.lg,
          paddingHorizontal: space.lg,
          gap: space.xl,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* The period at a glance: net on top, income and expense as two tappable tiles. */}
        <SummaryCard
          incomeMinor={result.incomeMinor}
          expenseMinor={result.expenseMinor}
          balance={balance}
          type={state.type}
          onType={(t) => patch({ type: state.type === t ? "all" : t })}
          change={
            previous.expenseMinor > 0 &&
            result.expenseMinor > 0 &&
            state.type !== "income" &&
            state.type !== "transfer"
              ? (result.expenseMinor - previous.expenseMinor) /
                previous.expenseMinor
              : null
          }
          ongoing={spanHoldsToday(span)}
          facts={[
            `${result.count} ${result.count === 1 ? "transaction" : "transactions"}`,
            result.expenseMinor > 0
              ? `${formatMoney(result.perDayMinor, { compact: true })} a day`
              : null,
            // What the period before spent over the same days — the figure the % badge compares with.
            // ("Moved" is not shown: it adds transfers in different currencies together.)
            previous.expenseMinor > 0 &&
            state.type !== "income" &&
            state.type !== "transfer"
              ? `${periodTitle(shiftSpan(span, -1))}${spanHoldsToday(span) ? " by now" : ""}: ${formatMoney(previous.expenseMinor, { compact: true })}`
              : null,
          ]}
        />

        {/* How to look at it, and what it is narrowed to. */}
        <View style={{ gap: space.md }}>
          <Segmented
            options={[
              { key: "list", label: "List", icon: "list-outline" },
              { key: "calendar", label: "Calendar", icon: "calendar-outline" },
              { key: "stats", label: "Stats", icon: "pie-chart-outline" },
            ]}
            selectedKey={view}
            onSelect={(k) => setView(k as ViewMode)}
          />
          {/* The three controls stay put on their own line; what they switched on goes below. */}
          <FilterRow wrap="fill">
            <FilterChip
              fill
              icon="options-outline"
              label="Filters"
              count={filters > 0 ? filters : undefined}
              selected={filters > 0}
              dropdown
              onPress={() => setSheet("filter")}
            />
            <FilterChip
              fill
              icon="swap-vertical"
              label={SORT_SHORT[sort]}
              selected={sort !== "newest"}
              dropdown
              onPress={() =>
                Alert.alert("Sort by", undefined, [
                  ...(["newest", "oldest", "largest", "smallest"] as const).map(
                    (k) => ({
                      text: `${SORT_LABEL[k]}${sort === k ? "  ✓" : ""}`,
                      onPress: () => setSort(k),
                    }),
                  ),
                  { text: "Cancel", style: "cancel" as const },
                ])
              }
            />
            <FilterChip
              fill
              icon="calendar-outline"
              label={quickPeriod?.label ?? "Period"}
              selected={quickPeriod != null && quickPeriod.key !== "thisMonth"}
              dropdown
              onPress={() =>
                Alert.alert("Show", undefined, [
                  ...QUICK_PERIODS.map((q) => ({
                    text: `${q.label}${quickPeriod?.key === q.key ? "  ✓" : ""}`,
                    onPress: () => patch({ range: q.key, custom: null }),
                  })),
                  { text: "Cancel", style: "cancel" as const },
                ])
              }
            />
          </FilterRow>

          {active.length > 0 ? (
            <FilterRow wrap>
              {active.map((a) => (
                <Pressable
                  key={a.key}
                  onPress={a.remove}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove filter ${a.label}`}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingVertical: 8,
                    paddingLeft: space.md,
                    paddingRight: space.sm + 2,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: colors.accent,
                    backgroundColor: colors.accentSoft,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Ionicons
                    name={a.icon as never}
                    size={14}
                    color={colors.accentInk}
                  />
                  <Text
                    variant="small"
                    color={colors.accentInk}
                    style={{ fontWeight: "700" }}
                    numberOfLines={1}
                  >
                    {a.label}
                  </Text>
                  <Ionicons
                    name="close-circle"
                    size={16}
                    color={colors.accentInk}
                  />
                </Pressable>
              ))}
              {active.length > 1 ? (
                <Pressable
                  onPress={() =>
                    setState({
                      ...DEFAULT_EXPLORE,
                      range: state.range,
                      custom: state.custom,
                    })
                  }
                  accessibilityRole="button"
                  hitSlop={8}
                  style={({ pressed }) => ({
                    justifyContent: "center",
                    paddingHorizontal: space.xs,
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <Text
                    variant="small"
                    color={colors.accent}
                    style={{ fontWeight: "700" }}
                  >
                    Clear all
                  </Text>
                </Pressable>
              ) : null}
            </FilterRow>
          ) : null}
        </View>

        {view === "list" && totalRows > 0 ? (
          <Row align="center" style={{ marginBottom: -space.sm }}>
            <Label>{`${totalRows} ${totalRows === 1 ? "transaction" : "transactions"}`}</Label>
          </Row>
        ) : null}

        {view === "stats" ? (
          <ExploreStats
            result={result}
            trend={trend}
            onPickCategory={(id) => patch({ categoryIds: [id], lineIds: [] })}
            onPickAccount={(id) => patch({ accountIds: [id] })}
          />
        ) : view === "calendar" ? (
          isWholeMonth(span) ? (
            <View style={{ gap: space.md }}>
              <ExploreCalendar
                year={span.from.getFullYear()}
                month={span.from.getMonth()}
                dayGroups={result.dayGroups}
                selectedKey={dayPicked}
                onSelect={setDayPicked}
              />
              {pickedDay ? (
                dayList([pickedDay])
              ) : (
                <Text
                  variant="small"
                  tone="secondary"
                  style={{ textAlign: "center" }}
                >
                  {dayPicked
                    ? "Nothing on this day."
                    : "Tap a day to see its transactions."}
                </Text>
              )}
            </View>
          ) : (
            <Surface>
              <View style={{ alignItems: "center", gap: space.sm }}>
                <Ionicons
                  name="calendar-outline"
                  size={22}
                  color={colors.inkMuted}
                />
                <Text
                  variant="small"
                  tone="secondary"
                  style={{ textAlign: "center" }}
                >
                  The calendar shows one month at a time.
                </Text>
                <Pressable
                  onPress={() =>
                    patch({
                      range: "custom",
                      custom: {
                        from: new Date(
                          span.from.getFullYear(),
                          span.from.getMonth(),
                          1,
                        ),
                        to: new Date(
                          span.from.getFullYear(),
                          span.from.getMonth() + 1,
                          1,
                        ),
                      },
                    })
                  }
                  accessibilityRole="button"
                  hitSlop={8}
                >
                  <Text variant="bodyStrong" color={colors.accent}>
                    Show the whole month
                  </Text>
                </Pressable>
              </View>
            </Surface>
          )
        ) : totalRows === 0 ? (
          <Surface>
            <View
              style={{
                alignItems: "center",
                gap: space.sm,
                paddingVertical: space.md,
              }}
            >
              <Ionicons
                name="receipt-outline"
                size={24}
                color={colors.inkMuted}
              />
              <Text variant="bodyStrong">No transactions</Text>
              <Text
                variant="small"
                tone="secondary"
                style={{ textAlign: "center" }}
              >
                {filters > 0
                  ? "Nothing matches these filters. Remove one, or try another period."
                  : "Nothing was recorded in this period."}
              </Text>
            </View>
          </Surface>
        ) : (
          <View style={{ gap: space.lg }}>
            {dayList(visibleDays)}
            {totalRows > shown ? (
              <Pressable
                onPress={() => setShown((n) => n + PAGE)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  alignItems: "center",
                  paddingVertical: space.md,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Text variant="bodyStrong" color={colors.accent}>
                  {`Show ${Math.min(PAGE, totalRows - shown)} more`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </ScrollView>

      {sheet === "filter" ? (
        <ExploreFilterSheet
          initial={state}
          initialSort={sort}
          countFor={countFor}
          facetsFor={facetsFor}
          periodName={periodTitle(span)}
          allTime={{
            from: new Date(
              earliest.getFullYear(),
              earliest.getMonth(),
              earliest.getDate(),
            ),
            to: new Date(
              new Date().getFullYear(),
              new Date().getMonth(),
              new Date().getDate() + 1,
            ),
          }}
          onClose={() => setSheet(null)}
          onApply={(next, nextSort) => {
            setState(next);
            setSort(nextSort);
            setSheet(null);
          }}
        />
      ) : null}
    </View>
  );
}

function IconButton({
  icon,
  label,
  onPress,
}: {
  icon: "chevron-back" | "chevron-forward" | "search-outline";
  label: string;
  onPress: () => void;
}) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        // Same height and edge as the period pill beside it.
        width: 42,
        height: 42,
        borderRadius: radius.pill,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.ink} />
    </Pressable>
  );
}

/**
 * The period at a glance, on a dark slate gradient:
 *
 *   NET THIS PERIOD                    [↗ 47% more spent]
 *   −LKR 93.6K                         (green when ahead, red when behind)
 *   20 transactions · 13.4K a day · November by now: 63.7K
 *
 * With money on one side only the headline says SPENT / RECEIVED THIS PERIOD
 * (a "net" of −93.6K beside Money out 93.6K says the same thing twice), and an
 * empty side reads "None yet".
 *   ┌ ↓ Money in ──┐ ┌ ↑ Money out ─┐
 *   │ +LKR 0       │ │ LKR 93.6K    │   green / red; tap one to show only it
 *
 * The card is always dark, so it uses the dark-theme green and red in both themes.
 */
const SUMMARY_GREEN = "#3FD79A";
const SUMMARY_RED = "#F0645F";
const SUMMARY_SOFT = "rgba(255,255,255,0.72)";

function SummaryCard({
  incomeMinor,
  expenseMinor,
  balance,
  type,
  onType,
  change,
  facts,
  ongoing,
}: {
  incomeMinor: number;
  expenseMinor: number;
  balance: number;
  /** The period holds today — an empty side is "None yet", not "None". */
  ongoing: boolean;
  type: ExploreState["type"];
  onType: (t: "income" | "expense") => void;
  /** Spending against the same days of the period before, as a fraction; null when there is nothing to compare. */
  change: number | null;
  facts: (string | null)[];
}) {
  const { radius, space, mode } = useTheme();
  const pct = change == null ? 0 : Math.round(Math.abs(change) * 100);
  const more = (change ?? 0) > 0;
  const trend = more ? SUMMARY_RED : SUMMARY_GREEN;
  // With money on one side only, "net" is just that side with a sign — say what it is instead.
  const headline =
    incomeMinor > 0 && expenseMinor > 0
      ? {
          label: "Net this period",
          value: `${balance < 0 ? "−" : balance > 0 ? "+" : ""}${formatMoney(Math.abs(balance), { compact: true })}`,
          color:
            balance < 0 ? SUMMARY_RED : balance > 0 ? SUMMARY_GREEN : "#FFFFFF",
        }
      : expenseMinor > 0
        ? {
            label: "Spent this period",
            value: formatMoney(expenseMinor, { compact: true }),
            color: "#FFFFFF",
          }
        : incomeMinor > 0
          ? {
              label: "Received this period",
              value: `+${formatMoney(incomeMinor, { compact: true })}`,
              color: SUMMARY_GREEN,
            }
          : {
              label: "This period",
              value: formatMoney(0, { compact: true }),
              color: "rgba(255,255,255,0.6)",
            };
  const none = ongoing ? "None yet" : "None";
  return (
    <GradientCard
      gradient={HERO_GRADIENTS.activity[mode]}
      style={{
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.08)",
      }}
    >
      <View style={{ gap: space.lg }}>
        <View style={{ gap: space.xs }}>
          <Row justify="space-between" align="center">
            <Label color={SUMMARY_SOFT}>{headline.label}</Label>
            {pct > 0 ? (
              <Row
                gap={4}
                align="center"
                style={{
                  paddingVertical: 3,
                  paddingHorizontal: space.sm,
                  borderRadius: radius.pill,
                  backgroundColor: more
                    ? "rgba(240,100,95,0.16)"
                    : "rgba(63,215,154,0.16)",
                }}
              >
                <Ionicons
                  name={more ? "trending-up" : "trending-down"}
                  size={13}
                  color={trend}
                />
                <Text
                  variant="caption"
                  color={trend}
                  style={{ fontWeight: "700" }}
                >
                  {`${pct}% ${more ? "more" : "less"} spent`}
                </Text>
              </Row>
            ) : null}
          </Row>
          <Text
            variant="display"
            color={headline.color}
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {headline.value}
          </Text>
          <Text variant="caption" color={SUMMARY_SOFT} numberOfLines={1}>
            {facts.filter(Boolean).join("  ·  ")}
          </Text>
        </View>
        <Row gap={space.sm}>
          <TypeTile
            label="Money in"
            icon="arrow-down"
            value={
              incomeMinor > 0
                ? `+${formatMoney(incomeMinor, { compact: true })}`
                : none
            }
            color={SUMMARY_GREEN}
            tint="rgba(63,215,154,0.12)"
            muted={incomeMinor === 0}
            active={type === "income"}
            onPress={() => onType("income")}
          />
          <TypeTile
            label="Money out"
            icon="arrow-up"
            value={
              expenseMinor > 0
                ? formatMoney(expenseMinor, { compact: true })
                : none
            }
            color={SUMMARY_RED}
            tint="rgba(240,100,95,0.12)"
            muted={expenseMinor === 0}
            active={type === "expense"}
            onPress={() => onType("expense")}
          />
        </Row>
      </View>
    </GradientCard>
  );
}

/** Money in or out on the summary: a soft tinted panel, the figure in its colour. Tap to show only it. */
function TypeTile({
  label,
  icon,
  value,
  color,
  tint,
  muted,
  onPress,
  active,
}: {
  label: string;
  icon: "arrow-down" | "arrow-up";
  value: string;
  color: string;
  tint: string;
  muted: boolean;
  onPress: () => void;
  active: boolean;
}) {
  const { radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label} ${value}. ${active ? "Show all" : `Show only ${label.toLowerCase()}`}`}
      style={({ pressed }) => ({
        flex: 1,
        gap: space.sm,
        padding: space.md,
        borderRadius: radius.md,
        borderWidth: 1.5,
        borderColor: active ? color : "transparent",
        backgroundColor: tint,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Row gap={space.sm} align="center">
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: radius.pill,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "rgba(255,255,255,0.08)",
          }}
        >
          <Ionicons name={icon} size={14} color={color} />
        </View>
        <Text
          variant="small"
          color={SUMMARY_SOFT}
          style={{ fontWeight: "700", flex: 1 }}
          numberOfLines={1}
        >
          {label}
        </Text>
        {active ? (
          <Ionicons name="checkmark-circle" size={16} color={color} />
        ) : null}
      </Row>
      <Text
        variant="figureLarge"
        color={muted ? "rgba(255,255,255,0.45)" : color}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {value}
      </Text>
    </Pressable>
  );
}

const WEEKDAY = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTH = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** The top of a day's card: a date tile, the weekday, and the day's in / out. */
function DayHeader({ day }: { day: ExploreDay }) {
  const { colors, radius, space } = useTheme();
  const d = day.date;
  const now = new Date();
  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const isToday = d.getTime() === today;
  const rel = isToday
    ? "Today"
    : d.getTime() === today - 86_400_000
      ? "Yesterday"
      : WEEKDAY[d.getDay()];
  return (
    <Row
      justify="space-between"
      align="center"
      gap={space.md}
      style={{
        paddingHorizontal: space.md,
        paddingVertical: space.sm + 2,
        backgroundColor: colors.surfaceSunken,
        borderBottomWidth: 1,
        borderBottomColor: colors.hairline,
      }}
    >
      <Row gap={space.md} align="center" style={{ flex: 1 }}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: radius.md,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: isToday ? colors.accentSoft : colors.surface,
            borderWidth: 1,
            borderColor: isToday ? colors.accent : colors.hairline,
          }}
        >
          <Text
            variant="bodyStrong"
            color={isToday ? colors.accentInk : colors.ink}
            style={{ fontVariant: ["tabular-nums"], lineHeight: 18 }}
          >
            {d.getDate()}
          </Text>
          <Text
            variant="caption"
            color={isToday ? colors.accentInk : colors.inkMuted}
            style={{ fontSize: 10, lineHeight: 12, fontWeight: "700" }}
          >
            {MONTH[d.getMonth()].toUpperCase()}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {rel}
          </Text>
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {`${day.rows.length} ${day.rows.length === 1 ? "item" : "items"}${d.getFullYear() !== now.getFullYear() ? ` · ${d.getFullYear()}` : ""}`}
          </Text>
        </View>
      </Row>
      <View style={{ alignItems: "flex-end", gap: 1 }}>
        {day.incomeMinor !== 0 ? (
          <Text
            variant="small"
            color={colors.completed}
            style={{ fontWeight: "700", fontVariant: ["tabular-nums"] }}
          >
            {`+${formatMoney(day.incomeMinor, { compact: true })}`}
          </Text>
        ) : null}
        {day.expenseMinor !== 0 ? (
          <Text
            variant="small"
            color={colors.danger}
            style={{ fontWeight: "700", fontVariant: ["tabular-nums"] }}
          >
            {formatMoney(day.expenseMinor, { compact: true })}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

function TxnRow({
  row,
  first,
  category,
  nameOfAccount,
  currencyOf,
  showDate = false,
  onPress,
  onLongPress,
}: {
  row: ExploreRow;
  first: boolean;
  category?: { name: string; icon?: string | null; color?: string | null };
  nameOfAccount: (id: string | null) => string;
  currencyOf: (id: string | null, leg: string | null | undefined) => string;
  /** When rows are not under a day heading (sorted by size). */
  showDate?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const transfer = row.type === "transfer";
  const tint = category?.color ?? colors.accent;
  const icon = transfer
    ? "swap-horizontal"
    : (category?.icon ?? "receipt-outline");
  const where = transfer
    ? `${row.accountId ? nameOfAccount(row.accountId) : "Outside"} → ${row.toAccountId ? nameOfAccount(row.toAccountId) : "Not set"}`
    : row.accountId
      ? nameOfAccount(row.accountId)
      : null;
  const what = [
    showDate ? `${row.date.getDate()} ${MONTH[row.date.getMonth()]}` : null,
    KIND_LABEL[row.kind],
    transfer ? null : row.lineNames.join(", ") || category?.name,
    where,
  ]
    .filter(Boolean)
    .join(" · ");
  const amountColor = transfer
    ? colors.ink
    : row.incoming
      ? colors.completed
      : colors.danger;
  // A conversion between currencies: what left, what arrived, and the rate got.
  const fromCur =
    row.source === "move" ? currencyOf(row.accountId, row.fromLeg) : null;
  const toCur =
    row.source === "move" ? currencyOf(row.toAccountId, row.toLeg) : null;
  const conversion =
    row.source === "move" &&
    fromCur !== toCur &&
    row.sentMinor != null &&
    row.sentMinor > 0;
  const rateNote = conversion
    ? `${formatMoney(row.sentMinor!, { currency: fromCur!, showDecimals: true })} at ${(row.amountMinor / row.sentMinor!).toFixed(2)}`
    : null;
  const amount = transfer
    ? formatMoney(row.amountMinor, { currency: toCur ?? undefined })
    : row.incoming
      ? `+${formatMoney(row.amountMinor)}`
      : formatMoney(row.amountMinor);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityHint="Hold for quick actions"
      accessibilityLabel={`${row.name}, ${transfer ? "transfer" : row.incoming ? "in" : "out"} ${formatMoney(row.amountMinor)}, ${what}`}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: space.md,
        paddingHorizontal: space.md,
        paddingVertical: space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : "transparent",
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: radius.md,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: transfer ? colors.accentSoft : washFor(tint, mode),
        }}
      >
        <Ionicons
          name={icon as never}
          size={18}
          color={transfer ? colors.accentInk : tint}
        />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {row.name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {what}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end", gap: 2 }}>
        <Text
          variant="bodyStrong"
          color={amountColor}
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {amount}
        </Text>
        {rateNote ? (
          <Text
            variant="caption"
            tone="muted"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {rateNote}
          </Text>
        ) : row.partial ? (
          <Text
            variant="caption"
            tone="muted"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {`of ${formatMoney(row.wholeMinor, { compact: true })}`}
          </Text>
        ) : row.split ? (
          <Text variant="caption" tone="muted">
            Split
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
