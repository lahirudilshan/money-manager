import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { LayoutAnimation, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TransferSheet } from '~/features/accounts/components/TransferSheet';
import { formatRate, type FxConversion, type FxMonth } from '~/features/accounts/logic/conversions';
import { FilterChip, FilterRow } from '~/shared/components/FilterChip';
import { PeriodFilter } from '~/shared/components/period/PeriodPicker';
import { scaleSpan, type DateSpan } from '~/shared/lib/period';
import { AppHeader, Label, Row, SegmentBar, Surface, Text } from '~/shared/components/ui';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { selectFxCurrencies, selectFxHoldings, selectFxReport, useAppSelector, useAppStore } from '~/store/useAppStore';

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Salary & conversions — for a salary paid in a foreign currency and kept
 * there, converted to the home currency only as needed.
 *
 * Per month: what arrived, what was converted and at what rate (the rate
 * actually given, beside the bank's published rate that day when known, with
 * the difference in money), what was spent straight from the foreign
 * account, and what stayed. Tap a month for every receipt and conversion.
 */
export default function ConversionsScreen() {
  const { colors, radius, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ currency?: string }>();
  const history = useAppSelector((s) => s.history);
  const cards = useAppSelector((s) => s.cards);
  const bankRates = useAppSelector((s) => s.bankRatesByCurrency);
  const home = (useAppSelector((s) => s.currency) || 'LKR').toUpperCase();
  const currencies = useMemo(() => selectFxCurrencies(useAppStore.getState()), [history, cards]); // eslint-disable-line react-hooks/exhaustive-deps
  const [currency, setCurrency] = useState<string>(params.currency?.toUpperCase() ?? currencies[0] ?? 'USD');
  // The shared period filter; a year at a time by default — salary and conversions read best that way.
  const [span, setSpan] = useState<DateSpan>(() => scaleSpan('year', new Date()));
  const earliest = useMemo(() => {
    let min = Date.now();
    for (const t of history.transactions) min = Math.min(min, new Date(t.date).getTime());
    for (const m of history.moves ?? []) min = Math.min(min, new Date(m.date).getTime());
    return new Date(min);
  }, [history]);
  const [open, setOpen] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const report = useMemo(
    () => selectFxReport(useAppStore.getState(), currency, span.from, span.to),
    [history, cards, currency, span.from.getTime(), span.to.getTime()], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const holdings = useMemo(
    () => selectFxHoldings(useAppStore.getState(), currency),
    [history, cards, bankRates, currency], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const nameOf = (id: string | null) => {
    const c = id ? cards.find((x) => x.id === id) : undefined;
    return c ? accountName(c) : 'Not set';
  };
  const fx = (m: number) => formatMoney(m, { currency, showDecimals: true });
  const fxShort = (m: number) => formatMoney(m, { currency, compact: true });
  const homeFull = (m: number) => formatMoney(m, { currency: home });
  const homeShort = (m: number) => formatMoney(m, { currency: home, compact: true });
  const pct = (part: number) => (report.receivedMinor > 0 ? `${Math.round((part / report.receivedMinor) * 100)}%` : '');

  const todayRate = holdings.rate && holdings.rate.rate > 0 ? holdings.rate : null;
  const rateSource = !todayRate
    ? ''
    : todayRate.source === 'bank'
      ? (() => {
          const top = holdings.holdings[0] ? cards.find((c) => c.id === holdings.holdings[0].cardId) : undefined;
          return top ? resolveBrand({ bankId: top.bankId, bankName: top.bankName }).shortName : 'bank';
        })()
      : todayRate.source === 'average'
        ? 'bank average'
        : todayRate.source === 'market'
          ? 'market'
          : 'saved rate';
  // What the converted dollars would fetch today — did converting when you did pay off?
  const todayValueOfConverted = todayRate && report.convertedMinor > 0 ? Math.round(report.convertedMinor * todayRate.rate) : null;
  const vsToday = todayValueOfConverted != null ? report.gotMinor - todayValueOfConverted : null;
  const conversionCount = report.months.reduce((n, m) => n + m.conversions.length, 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <AppHeader
        title={`${currency} salary & savings`}
        onBack={() => router.back()}
        action={{ icon: 'swap-horizontal', label: 'Record a conversion', onPress: () => setConverting(true) }}
      />
      <ScrollView
        contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + space.xxl, gap: space.lg }}
        showsVerticalScrollIndicator={false}
      >
        {currencies.length > 1 ? (
          <FilterRow>
            {currencies.map((c) => (
              <FilterChip key={c} label={c} selected={c === currency} onPress={() => setCurrency(c)} />
            ))}
          </FilterRow>
        ) : null}

        {/* 1. The headline: what is saved in this currency right now, and what it is worth. */}
        <View style={{ gap: space.sm }}>
          <Label>{`Your ${currency} savings now`}</Label>
          <Surface>
            <View style={{ gap: space.md }}>
              <View style={{ gap: 2 }}>
                <Text variant="display" style={{ fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
                  {fx(holdings.totalMinor)}
                </Text>
                {holdings.homeMinor != null ? (
                  <Text variant="body" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                    {`≈ ${homeFull(holdings.homeMinor)} at today's rate`}
                  </Text>
                ) : (
                  <Text variant="small" tone="muted">
                    Today&apos;s rate is not known yet
                  </Text>
                )}
              </View>
              {todayRate ? (
                <Row gap={6} align="center" style={{ alignSelf: 'flex-start', backgroundColor: colors.accentSoft, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 4 }}>
                  <Ionicons name="trending-up-outline" size={14} color={colors.accentInk} />
                  <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                    {`1 ${currency} = ${formatRate(todayRate.rate)} ${home} · ${rateSource}`}
                  </Text>
                </Row>
              ) : null}
              {holdings.holdings.length > 0 ? (
                <View style={{ borderTopWidth: 1, borderTopColor: colors.hairline, paddingTop: space.sm, gap: space.xs }}>
                  {holdings.holdings.map((h) => {
                    const card = cards.find((c) => c.id === h.cardId);
                    return (
                      <Pressable
                        key={h.legId}
                        onPress={() => router.push(`/account/${h.cardId}`)}
                        accessibilityRole="button"
                        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                      >
                        <Row gap={space.sm} align="center" style={{ paddingVertical: 4 }}>
                          {card ? <BankLogo brand={resolveBrand({ bankId: card.bankId, bankName: card.bankName })} size={28} /> : null}
                          <Text variant="small" tone="secondary" style={{ flex: 1 }} numberOfLines={1}>
                            {nameOf(h.cardId)}
                          </Text>
                          <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                            {fx(h.balanceMinor)}
                          </Text>
                          <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
                        </Row>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text variant="small" tone="secondary">
                  {`No account holds ${currency} yet. Add one with ${currency} as its currency, or as a second currency, and its balance shows here.`}
                </Text>
              )}
            </View>
          </Surface>
        </View>

        <PeriodFilter span={span} onChange={setSpan} earliest={earliest} />

        {/* 2. Where the salary went in the period: one bar, three parts, plain words. */}
        <View style={{ gap: space.sm }}>
          <Label>Where your salary went</Label>
          <Surface>
            {report.receivedMinor === 0 && report.convertedMinor === 0 && report.spentMinor === 0 ? (
              <Text variant="small" tone="secondary">
                {`Nothing in ${currency} for this period. Salary credited in ${currency} and conversions to ${home} appear here — from bank SMS, or recorded with the ⇄ button above.`}
              </Text>
            ) : (
              <View style={{ gap: space.md }}>
                <Row justify="space-between" align="flex-end">
                  <View style={{ gap: 2 }}>
                    <Text variant="caption" tone="secondary">
                      Received
                    </Text>
                    <Text variant="title" color={colors.completed} style={{ fontVariant: ['tabular-nums'] }}>
                      {`+${fx(report.receivedMinor)}`}
                    </Text>
                  </View>
                  {report.receivedMinor > 0 ? (
                    <Text variant="caption" tone="secondary" style={{ textAlign: 'right' }}>
                      {`${report.months.filter((m) => m.receivedMinor > 0).length} ${report.months.filter((m) => m.receivedMinor > 0).length === 1 ? 'month' : 'months'} paid`}
                    </Text>
                  ) : null}
                </Row>
                <SegmentBar
                  height={12}
                  segments={[
                    { key: 'converted', value: report.convertedMinor, color: colors.transferred },
                    { key: 'spent', value: report.spentMinor, color: colors.danger },
                    { key: 'kept', value: Math.max(0, report.keptMinor), color: colors.completed },
                  ]}
                />
                <View style={{ gap: space.sm }}>
                  <Split
                    icon="swap-horizontal"
                    ink={colors.transferred}
                    title={`Converted to ${home}`}
                    detail={report.gotMinor > 0 ? `You got ${homeFull(report.gotMinor)}` : undefined}
                    amount={fx(report.convertedMinor)}
                    share={pct(report.convertedMinor)}
                  />
                  {report.spentMinor !== 0 ? (
                    <Split icon="card-outline" ink={colors.danger} title={`Spent in ${currency}`} amount={fx(report.spentMinor)} share={pct(report.spentMinor)} />
                  ) : null}
                  <Split
                    icon="wallet"
                    ink={colors.completed}
                    title={report.keptMinor >= 0 ? `Kept in ${currency}` : `Drew on older ${currency} savings`}
                    detail={todayRate && report.keptMinor > 0 ? `≈ ${homeShort(Math.round(report.keptMinor * todayRate.rate))} today` : undefined}
                    amount={fx(Math.abs(report.keptMinor))}
                    share={report.keptMinor >= 0 ? pct(report.keptMinor) : ''}
                  />
                </View>
              </View>
            )}
          </Surface>
        </View>

        {/* 3. Conversions: what you got, and whether the timing and rate paid off. */}
        {report.convertedMinor > 0 ? (
          <View style={{ gap: space.sm }}>
            <Label>Your conversions</Label>
            <Surface>
              <View style={{ gap: space.md }}>
                <View style={{ gap: 2 }}>
                  <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>
                    {`${fx(report.convertedMinor)} → ${homeFull(report.gotMinor)}`}
                  </Text>
                  <Text variant="caption" tone="secondary">
                    {`${conversionCount} ${conversionCount === 1 ? 'conversion' : 'conversions'} · average rate ${formatRate(report.averageRate)}`}
                  </Text>
                </View>
                <View style={{ borderTopWidth: 1, borderTopColor: colors.hairline }}>
                  <Compare
                    label="Bank's board rate at the time"
                    rate={report.averageStandardRate}
                    diff={report.averageStandardRate != null ? report.vsStandardMinor : null}
                    home={homeShort}
                    unknown="Saved from your next conversion"
                  />
                  <Compare label={`Today's rate (${rateSource || 'not known'})`} rate={todayRate?.rate ?? null} diff={vsToday} home={homeShort} unknown="Not known yet" />
                  {conversionCount > 1 ? (
                    <Row justify="space-between" style={{ paddingTop: space.sm }}>
                      <Text variant="caption" tone="secondary">
                        Best / worst rate
                      </Text>
                      <Text variant="caption" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                        {`${formatRate(report.bestRate)} / ${formatRate(report.worstRate)}`}
                      </Text>
                    </Row>
                  ) : null}
                </View>
              </View>
            </Surface>
          </View>
        ) : null}

        {/* 4. Month by month. */}
        {report.months.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Label>Month by month</Label>
            <Surface padded={false}>
              {report.months.map((m, i) => (
                <MonthRow
                  key={m.key}
                  m={m}
                  first={i === 0}
                  open={open === m.key}
                  currency={currency}
                  home={home}
                  nameOf={nameOf}
                  onToggle={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setOpen(open === m.key ? null : m.key);
                  }}
                  fx={fx}
                />
              ))}
            </Surface>
          </View>
        ) : null}
      </ScrollView>

      {converting ? (
        <TransferSheet visible onClose={() => setConverting(false)} onSaved={() => setConverting(false)} />
      ) : null}
    </View>
  );
}

/** One part of the salary: icon, what it is, amount, share of what arrived. */
function Split({
  icon,
  ink,
  title,
  detail,
  amount,
  share,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  ink: string;
  title: string;
  detail?: string;
  amount: string;
  share: string;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Row gap={space.md} align="center">
      <View style={{ width: 4, alignSelf: 'stretch', borderRadius: radius.pill, backgroundColor: ink }} />
      <Ionicons name={icon} size={18} color={ink} />
      <View style={{ flex: 1 }}>
        <Text variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
        {detail ? (
          <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text variant="figure" style={{ fontVariant: ['tabular-nums'] }}>
          {amount}
        </Text>
        {share ? (
          <Text variant="caption" color={colors.inkSecondary} style={{ fontVariant: ['tabular-nums'] }}>
            {share}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

/** "Bank's board 325.00 — you got LKR 9K more." */
function Compare({
  label,
  rate,
  diff,
  home,
  unknown,
}: {
  label: string;
  rate: number | null;
  diff: number | null;
  home: (minor: number) => string;
  unknown: string;
}) {
  const { colors, space } = useTheme();
  const good = diff != null && diff >= 0;
  const ink = diff == null ? colors.inkSecondary : good ? colors.completed : colors.danger;
  return (
    <Row gap={space.sm} align="center" style={{ paddingTop: space.sm }}>
      <View style={{ flex: 1 }}>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {label}
        </Text>
        <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
          {rate != null ? formatRate(rate) : unknown}
        </Text>
      </View>
      {diff != null ? (
        <Row gap={4} align="center">
          <Ionicons name={good ? 'trending-up' : 'trending-down'} size={16} color={ink} />
          <Text variant="small" color={ink} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
            {Math.abs(diff) < 100 ? 'Same' : `${good ? '+' : '−'}${home(Math.abs(diff))} ${good ? 'better' : 'worse'}`}
          </Text>
        </Row>
      ) : null}
    </Row>
  );
}

function MonthRow({
  m,
  first,
  open,
  currency,
  home,
  nameOf,
  onToggle,
  fx,
}: {
  m: FxMonth;
  first: boolean;
  open: boolean;
  currency: string;
  home: string;
  nameOf: (id: string | null) => string;
  onToggle: () => void;
  fx: (minor: number) => string;
}) {
  const { colors, radius, space } = useTheme();
  const short = (n: number, c: string) => formatMoney(n, { currency: c, compact: true });
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderTopColor: colors.hairline }}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => ({ paddingHorizontal: space.lg, paddingVertical: space.md, gap: 6, backgroundColor: pressed ? colors.surfaceSunken : 'transparent' })}
      >
        <Row justify="space-between" align="center">
          <Text variant="bodyStrong">{`${MONTH[m.from.getMonth()]} ${m.from.getFullYear()}`}</Text>
          <Row gap={6} align="center">
            {m.receivedMinor !== 0 ? (
              <Text variant="figure" color={colors.completed} style={{ fontVariant: ['tabular-nums'] }}>{`+${short(m.receivedMinor, currency)}`}</Text>
            ) : null}
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkMuted} />
          </Row>
        </Row>
        {m.receivedMinor > 0 ? (
          <SegmentBar
            height={6}
            segments={[
              { key: 'converted', value: m.convertedMinor, color: colors.transferred },
              { key: 'spent', value: m.spentMinor, color: colors.danger },
              { key: 'kept', value: Math.max(0, m.keptMinor), color: colors.completed },
            ]}
          />
        ) : null}
        <Text variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
          {[
            m.convertedMinor !== 0
              ? `Converted ${short(m.convertedMinor, currency)} → ${short(m.gotMinor, home)}${m.averageRate != null ? ` @ ${formatRate(m.averageRate)}` : ''}`
              : null,
            m.spentMinor !== 0 ? `spent ${short(m.spentMinor, currency)}` : null,
            m.keptMinor >= 0 ? `kept ${short(m.keptMinor, currency)}` : `used ${short(-m.keptMinor, currency)} of savings`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md, gap: space.xs }}>
          {m.receipts.map((r) => (
            <Event key={r.id} icon="arrow-down-circle" ink={colors.completed} title={r.name} detail={dateText(r.date)} amount={`+${fx(r.amountMinor)}`} />
          ))}
          {m.conversions.map((c) => (
            <ConversionEvent key={c.id} c={c} nameOf={nameOf} />
          ))}
          {m.spends.map((sp) => (
            <Event key={sp.id} icon="arrow-up-circle" ink={colors.danger} title={sp.name} detail={dateText(sp.date)} amount={fx(sp.amountMinor)} />
          ))}
          <View style={{ height: 1, backgroundColor: colors.hairline, marginVertical: 2, borderRadius: radius.pill }} />
          <Text variant="caption" tone="secondary">
            {`Left in ${currency} from this month: ${fx(m.keptMinor)}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Event({ icon, ink, title, detail, amount }: { icon: 'arrow-down-circle' | 'arrow-up-circle'; ink: string; title: string; detail: string; amount: string }) {
  const { space } = useTheme();
  return (
    <Row gap={space.sm} align="center" style={{ paddingVertical: 4 }}>
      <Ionicons name={icon} size={16} color={ink} />
      <View style={{ flex: 1 }}>
        <Text variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
          {title}
        </Text>
        <Text variant="caption" tone="muted">
          {detail}
        </Text>
      </View>
      <Text variant="small" color={ink} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
        {amount}
      </Text>
    </Row>
  );
}

function ConversionEvent({ c, nameOf }: { c: FxConversion; nameOf: (id: string | null) => string }) {
  const { colors, radius, space } = useTheme();
  const vsInk = c.vsStandardMinor == null ? colors.inkSecondary : c.vsStandardMinor >= 0 ? colors.completed : colors.danger;
  return (
    <View style={{ backgroundColor: colors.transferredSoft, borderRadius: radius.md, padding: space.sm, gap: 2 }}>
      <Row gap={space.sm} align="center">
        <Ionicons name="swap-horizontal" size={16} color={colors.transferred} />
        <Text variant="small" style={{ flex: 1, fontWeight: '700', fontVariant: ['tabular-nums'] }} numberOfLines={1}>
          {`${formatMoney(c.sentMinor, { currency: c.fromCurrency, showDecimals: true })} → ${formatMoney(c.receivedMinor, { currency: c.toCurrency, showDecimals: true })}`}
        </Text>
      </Row>
      <Text variant="caption" tone="secondary">
        {`${dateText(c.date)} · ${nameOf(c.fromCardId)} → ${nameOf(c.toCardId)}`}
      </Text>
      <Text variant="caption" color={vsInk} style={{ fontWeight: '700' }}>
        {c.standardRate != null
          ? `Rate ${formatRate(c.rate)} · bank board ${formatRate(c.standardRate)} · ${c.vsStandardMinor! >= 0 ? '+' : '−'}${formatMoney(Math.abs(c.vsStandardMinor!), { currency: c.toCurrency, compact: true })}`
          : `Rate ${formatRate(c.rate)}`}
      </Text>
    </View>
  );
}

function dateText(d: Date): string {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
