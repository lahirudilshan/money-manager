import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { isWallet } from '~/features/accounts/logic/wallets';
import { CategoryGridPicker } from '~/features/budget/components/CategoryGridPicker';
import {
  DEFAULT_EXPLORE,
  NO_ACCOUNT,
  type DayFilter,
  type ExploreFacets,
  type ExploreFlag,
  type ExplorePayee,
  type ExploreState,
  type TxnType,
} from '~/features/transactions/logic/explore';
import { Field } from '~/shared/components/forms';
import { BottomSheet, Button, Divider, GradientButton, Row, Surface, Text } from '~/shared/components/ui';
import type { DateSpan } from '~/shared/lib/period';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { formatAmountInput, formatMoney, getDisplayCurrency, parseAmount, toMajor, toMinor } from '~/shared/lib/money';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppSelector } from '~/store/useAppStore';

export const TYPES: { key: TxnType; label: string; icon: string }[] = [
  { key: 'all', label: 'All', icon: 'apps-outline' },
  { key: 'expense', label: 'Spent', icon: 'arrow-up-circle-outline' },
  { key: 'income', label: 'Received', icon: 'arrow-down-circle-outline' },
  { key: 'transfer', label: 'Transfers', icon: 'swap-horizontal-outline' },
];

export type ExploreSort = 'newest' | 'oldest' | 'largest' | 'smallest';
export const SORTS: { key: ExploreSort; label: string; icon: string }[] = [
  { key: 'newest', label: 'Newest', icon: 'arrow-down-outline' },
  { key: 'oldest', label: 'Oldest', icon: 'arrow-up-outline' },
  { key: 'largest', label: 'Largest', icon: 'trending-up-outline' },
  { key: 'smallest', label: 'Smallest', icon: 'trending-down-outline' },
];

/** Yes/no checks the explorer can carry (set from elsewhere); shown there as chips. */
export const QUICK: { key: ExploreFlag | Exclude<DayFilter, 'any'>; label: string; icon: string }[] = [
  { key: 'moneyBack', label: 'Money back', icon: 'return-down-back-outline' },
  { key: 'split', label: 'Split payments', icon: 'git-branch-outline' },
  { key: 'note', label: 'With a note', icon: 'document-text-outline' },
  { key: 'receipt', label: 'With a receipt', icon: 'image-outline' },
  { key: 'weekdays', label: 'Weekdays', icon: 'briefcase-outline' },
  { key: 'weekends', label: 'Weekends', icon: 'cafe-outline' },
];

/** Quick amount ranges, in major units. `null` = open end. */
const AMOUNT_PRESETS: { label: string; min: number | null; max: number | null }[] = [
  { label: 'Under 1K', min: null, max: 1_000 },
  { label: '1K – 10K', min: 1_000, max: 10_000 },
  { label: '10K – 50K', min: 10_000, max: 50_000 },
  { label: 'Over 50K', min: 50_000, max: null },
];

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w[0] ?? ''))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** A picked thing, shown in the section's own "picked" line; tap to drop it. */
interface Pick {
  key: string;
  label: string;
  onRemove: () => void;
}

/**
 * One filter block: icon + title, a Clear link, and a fixed-height line that
 * shows what is picked as blue pills (or "Any …" when nothing is). The line
 * never grows, so picking never pushes the rest of the sheet down.
 */
function Section({
  icon,
  title,
  anyLabel,
  picks,
  onClear,
  children,
}: {
  icon: string;
  title: string;
  /** What the line says when nothing is picked. */
  anyLabel?: string;
  picks?: Pick[];
  onClear?: () => void;
  children: React.ReactNode;
}) {
  const { colors, radius, space } = useTheme();
  const has = (picks?.length ?? 0) > 0;
  return (
    <Surface style={{ gap: space.md }}>
      {/* Title + its one-line status read as one compact header block. */}
      <View style={{ gap: 0 }}>
      <Row justify="space-between" align="center" style={{ minHeight: 22 }}>
        <Row gap={space.sm} align="center">
          <Ionicons name={icon as never} size={16} color={colors.inkSecondary} />
          <Text variant="body" style={{ fontWeight: '700' }}>
            {title}
          </Text>
        </Row>
        {onClear ? (
          <Pressable
            onPress={onClear}
            disabled={!has}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${title.toLowerCase()}`}
            style={{ opacity: has ? 1 : 0 }}
          >
            <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
              Clear
            </Text>
          </Pressable>
        ) : null}
      </Row>
      {picks ? (
        // Indented under the title text (icon 16 + gap). The plain line sits tight under the
        // title; only the chips row needs the taller 28.
        <View style={{ height: has ? 28 : undefined, marginTop: has ? space.xs : 0, justifyContent: 'center', paddingLeft: has ? 0 : 16 + space.sm }}>
          {has ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: space.xs + 2, alignItems: 'center' }}
            >
              {picks.map((p) => (
                <Pressable
                  key={p.key}
                  onPress={p.onRemove}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${p.label}`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    height: 28,
                    paddingLeft: space.md,
                    paddingRight: space.sm,
                    borderRadius: radius.pill,
                    backgroundColor: colors.accent,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Text variant="caption" color={colors.inkInverse} style={{ fontWeight: '700' }} numberOfLines={1}>
                    {p.label}
                  </Text>
                  <Ionicons name="close" size={13} color={colors.inkInverse} />
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <Text variant="caption" tone="secondary" numberOfLines={1}>
              {anyLabel}
            </Text>
          )}
        </View>
      ) : null}
      </View>
      {children}
    </Surface>
  );
}

/**
 * Equal-width tiles in one row — the Show and Sort choices. The picked one is
 * solid blue; nothing changes size when it moves.
 */
function Tiles<K extends string>({
  options,
  selected,
  onSelect,
  tall = false,
}: {
  options: { key: K; label: string; icon: string; caption?: string; disabled?: boolean }[];
  selected: K;
  onSelect: (key: K) => void;
  /** Room for a caption line (the Show counts). */
  tall?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {options.map((o) => {
        const on = o.key === selected;
        const off = !!o.disabled && !on;
        return (
          <Pressable
            key={o.key}
            onPress={() => onSelect(o.key)}
            disabled={off}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: off }}
            accessibilityLabel={o.caption ? `${o.label}, ${o.caption}` : o.label}
            style={({ pressed }) => ({
              flex: 1,
              height: tall ? 76 : 58,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              borderRadius: radius.md,
              backgroundColor: on ? colors.accent : colors.surfaceSunken,
              opacity: off ? 0.4 : pressed ? 0.8 : 1,
            })}
          >
            <Ionicons name={o.icon as never} size={18} color={on ? colors.inkInverse : colors.inkSecondary} />
            <Text variant="caption" numberOfLines={1} color={on ? colors.inkInverse : colors.ink} style={{ fontWeight: '700' }}>
              {o.label}
            </Text>
            {tall ? (
              <Text
                variant="caption"
                numberOfLines={1}
                color={on ? colors.inkInverse : colors.inkSecondary}
                style={{ fontSize: 11, fontVariant: ['tabular-nums'] }}
              >
                {o.caption ?? ' '}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A list row you tick on and off: picked = pale blue row with blue name, no tick. */
function PickRow({
  leading,
  title,
  subtitle,
  trailing,
  trailingSub,
  selected,
  disabled,
  onPress,
}: {
  leading: React.ReactNode;
  title: string;
  subtitle?: string | null;
  trailing?: string;
  trailingSub?: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const off = !!disabled && !selected;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected, disabled: off }}
      accessibilityLabel={[title, subtitle, trailing].filter(Boolean).join(', ')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        height: 56,
        paddingHorizontal: space.sm,
        marginHorizontal: -space.sm,
        borderRadius: radius.md,
        backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
        opacity: off ? 0.4 : 1,
      })}
    >
      {leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodyStrong" numberOfLines={1} color={selected ? colors.accentInk : colors.ink}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ? (
        <View style={{ alignItems: 'flex-end' }}>
          <Text
            variant="small"
            color={selected ? colors.accentInk : colors.ink}
            style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}
          >
            {trailing}
          </Text>
          {trailingSub ? (
            <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
              {trailingSub}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

/** A merchant's usual category as its badge: pale category wash + coloured icon; solid blue when picked. */
function CategoryMedallion({
  color,
  icon,
  fallback,
  selected,
}: {
  color?: string | null;
  icon?: string | null;
  fallback: string;
  selected: boolean;
}) {
  const { colors, mode } = useTheme();
  if (!color) return <Medallion text={fallback} selected={selected} />;
  return (
    <View
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: selected ? colors.accent : washFor(color, mode),
      }}
    >
      <Ionicons
        name={(icon ?? 'pricetag-outline') as never}
        size={17}
        color={selected ? colors.inkInverse : readableOn(color, colors.surface, 3)}
      />
    </View>
  );
}

/**
 * The rounded-square tile of a bank logo, for the "No account set" row
 * (neutral wash + an icon). A cash wallet uses BankLogo like every account.
 */
function AccountTile({ symbol, icon, tone = 'money', size = 36 }: { symbol?: string; icon?: string; tone?: 'money' | 'neutral'; size?: number }) {
  const { colors, mode } = useTheme();
  const bg = tone === 'money' ? washFor(colors.positive, mode) : colors.surfaceSunken;
  const ink = tone === 'money' ? readableOn(colors.positive, bg, 4.5) : colors.inkSecondary;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 3.4,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: bg,
        borderWidth: 1,
        borderColor: tone === 'money' ? `${colors.positive}33` : colors.hairline,
      }}
    >
      {icon ? (
        <Ionicons name={icon as never} size={size * 0.5} color={ink} />
      ) : (
        <Text
          variant="label"
          color={ink}
          style={{ fontSize: Math.max(10, size * ((symbol?.length ?? 0) > 2 ? 0.26 : 0.36)), fontWeight: '800' }}
        >
          {symbol}
        </Text>
      )}
    </View>
  );
}

/** A plain round tile for rows without a bank logo (payees, "No account"). */
function Medallion({ text, icon, selected }: { text?: string; icon?: string; selected: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: selected ? colors.accent : colors.surfaceSunken,
      }}
    >
      {icon ? (
        <Ionicons name={icon as never} size={18} color={selected ? colors.inkInverse : colors.inkSecondary} />
      ) : (
        <Text variant="caption" color={selected ? colors.inkInverse : colors.inkSecondary} style={{ fontWeight: '800' }}>
          {text}
        </Text>
      )}
    </View>
  );
}

/**
 * Filter & sort. Every section is open — what kind of money, which category
 * (or just some of its bills, in the same grid used to file a payment), who
 * was paid or paid you, which account, how much, and the order.
 *
 * Built not to jump while you tap: what each list offers is fixed when the
 * sheet opens (this period's own transactions, busiest first), counts follow
 * your picks, a choice that would leave nothing dims instead of vanishing, and
 * every tile and row keeps its size whether picked or not. Nothing applies
 * until the button, which says how many will show.
 */
export function ExploreFilterSheet({
  initial,
  initialSort,
  countFor,
  facetsFor,
  periodName,
  allTime,
  onClose,
  onApply,
}: {
  /** Everything ever recorded — merchants are listed from it, and a merchant with nothing in this period widens to it. */
  allTime: DateSpan;
  initial: ExploreState;
  initialSort: ExploreSort;
  /** How many rows a draft would show — the live count on the button. */
  countFor: (draft: ExploreState) => number;
  /** What each choice would leave under a draft. */
  facetsFor: (draft: ExploreState) => ExploreFacets;
  /** The period being filtered, e.g. "December". */
  periodName: string;
  onClose: () => void;
  onApply: (state: ExploreState, sort: ExploreSort) => void;
}) {
  const { colors, space, radius } = useTheme();
  const cards = useAppSelector((s) => s.cards);
  const categories = useAppSelector((s) => s.categories);
  const subcategories = useAppSelector((s) => s.subcategories);
  const [draft, setDraft] = useState<ExploreState>(initial);
  const [sort, setSort] = useState<ExploreSort>(initialSort);
  const [min, setMin] = useState(initial.minMinor != null ? formatAmountInput(String(toMajor(initial.minMinor))) : '');
  const [max, setMax] = useState(initial.maxMinor != null ? formatAmountInput(String(toMajor(initial.maxMinor))) : '');
  const [otherMerchants, setOtherMerchants] = useState(false);

  const final: ExploreState = {
    ...draft,
    minMinor: min.trim() ? (parseAmount(min) ?? null) : null,
    maxMinor: max.trim() ? (parseAmount(max) ?? null) : null,
  };
  const finalKey = JSON.stringify(final);
  const count = useMemo(() => countFor(final), [countFor, finalKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A merchant picked from outside this period: offer the same filter over all time instead of "Nothing matches".
  const wider: ExploreState = { ...final, range: 'custom', custom: allTime };
  const widerCount = useMemo(
    () => (count === 0 && final.payees.length > 0 ? countFor(wider) : 0),
    [countFor, finalKey, count], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const facets = useMemo(() => facetsFor(final), [facetsFor, finalKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the lists offer: the period alone, fixed for the life of the sheet so nothing comes and goes.
  const base = useMemo(() => {
    const period = { ...DEFAULT_EXPLORE, range: initial.range, custom: initial.custom };
    const f = facetsFor(period);
    const has = (m: Map<string, number>, id: string) => (m.get(id) ?? 0) > 0;
    return {
      total: countFor(period),
      accounts: cards
        .filter((c) => has(f.accounts, c.id) || initial.accountIds.includes(c.id))
        .sort((a, b) => (f.accounts.get(b.id) ?? 0) - (f.accounts.get(a.id) ?? 0)),
      noAccount: has(f.accounts, NO_ACCOUNT) || initial.accountIds.includes(NO_ACCOUNT),
      bills: subcategories.filter((l) => has(f.lines, l.id) || initial.lineIds.includes(l.id)),
      // Every merchant ever paid: this period's first (biggest money first), then the rest by how often.
      payees: (() => {
        const ever = facetsFor({ ...DEFAULT_EXPLORE, range: 'custom', custom: allTime }).payees;
        const byMoney = (a: [string, ExplorePayee], b: [string, ExplorePayee]) =>
          b[1].outMinor + b[1].inMinor - (a[1].outMinor + a[1].inMinor) || b[1].count - a[1].count;
        const here = [...f.payees.entries()].sort(byMoney);
        const earlier = [...ever.entries()].filter(([k]) => !f.payees.has(k)).sort((a, b) => b[1].count - a[1].count || byMoney(a, b));
        return [...here, ...earlier].map(([key, v]) => ({
          key,
          name: v.name,
          categoryIds: v.categoryIds,
          lineIds: v.lineIds,
          inPeriod: f.payees.has(key),
          everCount: ever.get(key)?.count ?? v.count,
        }));
      })(),
      amounts: f.amounts.length,
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const clearAmount = () => {
    setMin('');
    setMax('');
  };
  const resetAll = () => {
    setDraft({ ...DEFAULT_EXPLORE, range: draft.range, custom: draft.custom });
    clearAmount();
    setSort('newest');
  };
  const toggleIn = (k: 'accountIds' | 'payees', id: string) =>
    setDraft((d) => ({ ...d, [k]: d[k].includes(id) ? d[k].filter((x) => x !== id) : [...d[k], id] }));

  // ── Category grid: a whole category, or some of its bills ──
  const billsIn = (categoryId: string) => base.bills.filter((b) => b.categoryId === categoryId).map((b) => b.id);
  const toggleCategory = (categoryId: string) =>
    setDraft((d) =>
      d.categoryIds.includes(categoryId)
        ? { ...d, categoryIds: d.categoryIds.filter((x) => x !== categoryId) }
        : {
            ...d,
            categoryIds: [...d.categoryIds, categoryId],
            lineIds: d.lineIds.filter((id) => !billsIn(categoryId).includes(id)),
          },
    );
  const toggleBill = (billId: string, categoryId: string) =>
    setDraft((d) => {
      // Tapping one bill of a wholly-picked category keeps the others: whole → all but this one.
      if (d.categoryIds.includes(categoryId))
        return {
          ...d,
          categoryIds: d.categoryIds.filter((x) => x !== categoryId),
          lineIds: [...d.lineIds, ...billsIn(categoryId).filter((id) => id !== billId)],
        };
      const lineIds = d.lineIds.includes(billId) ? d.lineIds.filter((x) => x !== billId) : [...d.lineIds, billId];
      // Every bill picked one by one is the whole category.
      const all = billsIn(categoryId);
      if (all.length > 1 && all.every((id) => lineIds.includes(id)))
        return { ...d, categoryIds: [...d.categoryIds, categoryId], lineIds: lineIds.filter((id) => !all.includes(id)) };
      return { ...d, lineIds };
    });
  const gridCategories = useMemo(() => categories.filter((c) => base.bills.some((b) => b.categoryId === c.id)), [categories, base.bills]);
  const gridBills = base.bills.map((l) => {
    const n = facets.lines.get(l.id) ?? 0;
    return {
      id: l.id,
      name: l.name,
      categoryId: l.categoryId,
      plannedMinor: 0,
      caption: n === 0 ? 'None' : plural(n, 'payment', 'payments'),
    };
  });

  // ── What each section shows as picked ──
  const transferOnly = draft.type === 'transfer';
  const categoryPicks: Pick[] = [
    ...draft.categoryIds.map((id) => ({
      key: `c${id}`,
      label: categories.find((c) => c.id === id)?.name ?? 'Category',
      onRemove: () => toggleCategory(id),
    })),
    ...draft.lineIds.map((id) => ({
      key: `l${id}`,
      label: subcategories.find((l) => l.id === id)?.name ?? 'Bill',
      onRemove: () => setDraft((d) => ({ ...d, lineIds: d.lineIds.filter((x) => x !== id) })),
    })),
  ];
  const payeePicks: Pick[] = draft.payees.map((k) => ({
    key: k,
    label: base.payees.find((p) => p.key === k)?.name ?? k,
    onRemove: () => toggleIn('payees', k),
  }));
  const cardTitle = (id: string) => {
    if (id === NO_ACCOUNT) return 'No account';
    const c = cards.find((x) => x.id === id);
    return c ? accountName(c) : 'Account';
  };
  const accountPicks: Pick[] = draft.accountIds.map((id) => ({
    key: id,
    label: cardTitle(id),
    onRemove: () => toggleIn('accountIds', id),
  }));
  const amountLabel =
    final.minMinor == null && final.maxMinor == null
      ? null
      : final.minMinor != null && final.maxMinor != null
        ? `${formatMoney(final.minMinor, { compact: true })} – ${formatMoney(final.maxMinor, { compact: true, showCurrency: false })}`
        : final.minMinor != null
          ? `${formatMoney(final.minMinor, { compact: true })} or more`
          : `Up to ${formatMoney(final.maxMinor!, { compact: true })}`;
  const amountPicks: Pick[] = amountLabel ? [{ key: 'amt', label: amountLabel, onRemove: clearAmount }] : [];
  const dirty =
    draft.type !== 'all' ||
    categoryPicks.length + payeePicks.length + accountPicks.length + amountPicks.length > 0 ||
    draft.flags.length > 0 ||
    draft.days !== 'any' ||
    draft.houseIds.length > 0 ||
    sort !== 'newest';

  const typeCount = (k: TxnType) =>
    k === 'all' ? facets.types.expense + facets.types.income + facets.types.transfer : facets.types[k as Exclude<TxnType, 'all'>];
  const presetOn = (p: (typeof AMOUNT_PRESETS)[number]) =>
    final.minMinor === (p.min == null ? null : toMinor(p.min)) && final.maxMinor === (p.max == null ? null : toMinor(p.max));

  // Merchants: all of this period's, or — once categories or bills are picked — the ones
  // filed under them first ("suggested"), with the rest one tap away.
  const narrowing = !transferOnly && draft.categoryIds.length + draft.lineIds.length > 0;
  const suggested = narrowing
    ? base.payees.filter(
        (p) =>
          draft.payees.includes(p.key) ||
          p.categoryIds.some((c) => draft.categoryIds.includes(c)) ||
          p.lineIds.some((l) => draft.lineIds.includes(l)),
      )
    : base.payees;
  // One plain list, most used first (the picked categories' merchants ahead of the rest);
  // the top 6 plus anything already picked, the others behind "Show more".
  const uses = (p: (typeof base.payees)[number]) => facets.payees.get(p.key)?.count ?? 0;
  const byUse = (a: (typeof base.payees)[number], b: (typeof base.payees)[number]) =>
    uses(b) - uses(a) || b.everCount - a.everCount;
  const ranked = narrowing
    ? [...[...suggested].sort(byUse), ...base.payees.filter((p) => !suggested.includes(p)).sort(byUse)]
    : [...base.payees].sort(byUse);
  const MERCHANTS_SHOWN = 6;
  const merchants = otherMerchants
    ? ranked
    : ranked.filter((p, i) => i < MERCHANTS_SHOWN || draft.payees.includes(p.key));
  const hiddenMerchants = ranked.length - merchants.length;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const merchantRow = (p: (typeof base.payees)[number], i: number) => {
    const f = facets.payees.get(p.key);
    const n = f?.count ?? 0;
    const on = draft.payees.includes(p.key);
    const net = (f?.inMinor ?? 0) - (f?.outMinor ?? 0);
    const cat = catById.get(p.categoryIds[0] ?? '');
    return (
      <React.Fragment key={p.key}>
        {i > 0 ? <Divider /> : null}
        <PickRow
          leading={<CategoryMedallion color={cat?.color} icon={cat?.icon} fallback={initials(p.name)} selected={on} />}
          title={p.name}
          subtitle={[
            cat?.name,
            n > 0
              ? plural(n, 'payment', 'payments')
              : p.inPeriod
                ? 'none under these filters'
                : `${plural(p.everCount, 'payment', 'payments')} before`,
          ]
            .filter(Boolean)
            .join(' · ')}
          trailing={n === 0 ? undefined : net > 0 ? `+${formatMoney(net, { compact: true })}` : formatMoney(-net, { compact: true })}
          trailingSub={n === 0 ? undefined : net > 0 ? 'received' : 'spent'}
          selected={on}
          disabled={n === 0 && p.inPeriod && !on}
          onPress={() => toggleIn('payees', p.key)}
        />
      </React.Fragment>
    );
  };

  return (
    <BottomSheet
      visible
      scroll
      onClose={onClose}
      eyebrow={periodName}
      title="Filter & sort"
      icon="options-outline"
      footer={
        <Row gap={space.md}>
          {/* Always there (dimmed when there is nothing to reset), so the main button never changes width. */}
          <Button variant="secondary" label="Reset" icon="refresh-outline" disabled={!dirty} onPress={resetAll} />
          {count === 0 && widerCount > 0 ? (
            <GradientButton
              style={{ flex: 1 }}
              label={`Show all time · ${widerCount}`}
              icon="time-outline"
              onPress={() => onApply(wider, sort)}
            />
          ) : (
            <GradientButton
              style={{ flex: 1 }}
              label={count === 0 ? 'Nothing matches' : count === 1 ? 'Show 1 transaction' : `Show ${count} transactions`}
              icon={count === 0 ? 'alert-circle-outline' : 'checkmark'}
              disabled={count === 0}
              onPress={() => onApply(final, sort)}
            />
          )}
        </Row>
      }
    >
      {base.total === 0 ? (
        <Surface style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xxl }}>
          <Ionicons name="calendar-clear-outline" size={28} color={colors.inkSecondary} />
          <Text variant="bodyStrong">Nothing recorded in {periodName}</Text>
          <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
            Pick another period first, then filter what is in it.
          </Text>
        </Surface>
      ) : (
        <>
          <Section icon="eye-outline" title="Show">
            <Tiles
              tall
              options={TYPES.map((t) => {
                const n = typeCount(t.key);
                return { key: t.key, label: t.label, icon: t.icon, caption: String(n), disabled: n === 0 };
              })}
              selected={draft.type}
              onSelect={(k) => setDraft((d) => ({ ...d, type: k }))}
            />
          </Section>

          {gridCategories.length > 0 ? (
            <Section
              icon="grid-outline"
              title="Category"
              anyLabel={transferOnly ? 'Transfers have no category' : 'Any category · tap one to see its bills'}
              picks={transferOnly ? [] : categoryPicks}
              onClear={() => setDraft((d) => ({ ...d, categoryIds: [], lineIds: [] }))}
            >
              <View pointerEvents={transferOnly ? 'none' : 'auto'} style={{ opacity: transferOnly ? 0.4 : 1 }}>
                <CategoryGridPicker
                  categories={gridCategories}
                  destinations={gridBills}
                  selectedId={null}
                  onSelect={() => {}}
                  multi={{
                    categoryIds: draft.categoryIds,
                    billIds: draft.lineIds,
                    onToggleCategory: toggleCategory,
                    onToggleBill: toggleBill,
                  }}
                />
              </View>
            </Section>
          ) : null}

          {base.payees.length > 1 ? (
            <Section
              icon="storefront-outline"
              title="Merchant"
              anyLabel={`Any merchant · ${plural(base.payees.length, 'merchant', 'merchants')}`}
              picks={payeePicks}
              onClear={() => setDraft((d) => ({ ...d, payees: [] }))}
            >
              <View>{merchants.map((p, i) => merchantRow(p, i))}</View>
              {hiddenMerchants > 0 || otherMerchants ? (
                <Pressable
                  onPress={() => setOtherMerchants((v) => !v)}
                  hitSlop={8}
                  accessibilityRole="button"
                  style={{ alignSelf: 'flex-start' }}
                >
                  <Row gap={4} align="center">
                    <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
                      {otherMerchants ? 'Show less' : `Show more (${hiddenMerchants})`}
                    </Text>
                    <Ionicons name={otherMerchants ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accent} />
                  </Row>
                </Pressable>
              ) : null}
            </Section>
          ) : null}

          {base.accounts.length + (base.noAccount ? 1 : 0) > 1 || initial.accountIds.length > 0 ? (
            <Section
              icon="wallet-outline"
              title="Account"
              anyLabel="Any account"
              picks={accountPicks}
              onClear={() => setDraft((d) => ({ ...d, accountIds: [] }))}
            >
              <View>
                {base.accounts.map((c, i) => {
                  const n = facets.accounts.get(c.id) ?? 0;
                  const on = draft.accountIds.includes(c.id);
                  const brand = resolveBrand({ bankId: c.bankId, bankName: c.bankName });
                  const wallet = isWallet(c);
                  // Name, then the bank's short name and the full account number (a card keeps its masked last 4).
                  const number = c.isCard ? (c.last4 ? `•••• ${c.last4}` : null) : (c.accountNumber?.trim() || (c.last4 ? `•••• ${c.last4}` : null));
                  const detail = wallet
                    ? `Cash in hand · ${c.currency ?? getDisplayCurrency()}`
                    : [brand.id !== 'other' ? brand.shortName : c.bankName, number].filter(Boolean).join(' · ') || null;
                  return (
                    <React.Fragment key={c.id}>
                      {i > 0 ? <Divider /> : null}
                      <PickRow
                        leading={
                          <BankLogo brand={brand} size={36} />
                        }
                        title={accountName(c)}
                        subtitle={detail}
                        trailing={String(n)}
                        trailingSub={n === 1 ? 'item' : 'items'}
                        selected={on}
                        disabled={n === 0}
                        onPress={() => toggleIn('accountIds', c.id)}
                      />
                    </React.Fragment>
                  );
                })}
                {base.noAccount ? (
                  <>
                    {base.accounts.length > 0 ? <Divider /> : null}
                    <PickRow
                      leading={<AccountTile icon="help-outline" tone="neutral" />}
                      title="No account set"
                      subtitle="Recorded without an account"
                      trailing={String(facets.accounts.get(NO_ACCOUNT) ?? 0)}
                      trailingSub="items"
                      selected={draft.accountIds.includes(NO_ACCOUNT)}
                      disabled={(facets.accounts.get(NO_ACCOUNT) ?? 0) === 0}
                      onPress={() => toggleIn('accountIds', NO_ACCOUNT)}
                    />
                  </>
                ) : null}
              </View>
            </Section>
          ) : null}

          {base.amounts > 1 || amountLabel ? (
            <Section icon="cash-outline" title="Amount" anyLabel="Any amount" picks={amountPicks} onClear={clearAmount}>
              {/* A fixed 2 × 2 grid: counts change, the tiles do not move. */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {AMOUNT_PRESETS.map((p) => {
                  const on = presetOn(p);
                  const n = facets.amounts.filter(
                    (a) => (p.min == null || a >= toMinor(p.min)) && (p.max == null || a <= toMinor(p.max)),
                  ).length;
                  const off = n === 0 && !on;
                  return (
                    <Pressable
                      key={p.label}
                      disabled={off}
                      onPress={() => {
                        if (on) return clearAmount();
                        setMin(p.min == null ? '' : formatAmountInput(String(p.min)));
                        setMax(p.max == null ? '' : formatAmountInput(String(p.max)));
                      }}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on, disabled: off }}
                      accessibilityLabel={`${p.label}, ${n}`}
                      style={({ pressed }) => ({
                        // Basis under half + grow: two per row whatever the sheet width
                        // (a fixed 48.8% plus the gap overflowed narrow sheets into one column).
                        flexBasis: '40%',
                        flexGrow: 1,
                        height: 52,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingHorizontal: space.md,
                        borderRadius: radius.md,
                        backgroundColor: on ? colors.accent : colors.surfaceSunken,
                        opacity: off ? 0.4 : pressed ? 0.8 : 1,
                      })}
                    >
                      <Text variant="small" color={on ? colors.inkInverse : colors.ink} style={{ fontWeight: '700' }}>
                        {p.label}
                      </Text>
                      <Text
                        variant="caption"
                        color={on ? colors.inkInverse : colors.inkSecondary}
                        style={{ fontVariant: ['tabular-nums'] }}
                      >
                        {n}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Row gap={space.md} align="flex-end">
                <View style={{ flex: 1 }}>
                  <Field label="At least" value={min} onChangeText={setMin} keyboardType="decimal-pad" money placeholder="Any" />
                </View>
                <View style={{ flex: 1 }}>
                  <Field label="At most" value={max} onChangeText={setMax} keyboardType="decimal-pad" money placeholder="Any" />
                </View>
              </Row>
            </Section>
          ) : null}

          <Section icon="swap-vertical-outline" title="Sort by">
            <Tiles options={SORTS} selected={sort} onSelect={setSort} />
          </Section>
        </>
      )}
    </BottomSheet>
  );
}
