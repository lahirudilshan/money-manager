import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { formatPeriod, isSpend, monthlyAmountOf, periodToDate } from '~/features/budget/logic/planning';
import { isForeignLine } from '~/features/budget/logic/foreignPlan';
import type { DueLine } from '~/features/budget/logic/planInsights';
import { Field } from '~/shared/components/forms';
import { budgetAttention, dueWords, type Attention } from '~/features/budget/logic/budgetAttention';
import { categoryHint } from '~/features/budget/logic/trackOnly';
import type { CategoryHint } from '~/features/sms/logic/smsCategoryHints';
import { BottomSheet, Button, Divider, GradientButton, GradientCard, Label, Row, Surface, Text } from '~/shared/components/ui';
import { useAppStore } from '~/store/useAppStore';
import { formatAmountInput, formatMoney, parseAmount, toMajor, type Minor } from '~/shared/lib/money';
import { HEALTH_VISUALS, HERO_GRADIENTS, ON_GRADIENT } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { CategoryView } from '~/store/useAppStore';

/*
 * The Budget tab's building blocks.
 *
 * The tab used to be two views — "Budgets" (limits, spent, left) and "Bills"
 * (the funding board) — that showed the same categories twice with different
 * numbers on each. It is now one screen: this summary on top, then each
 * category once, carrying both its budget and its bills. The limit IS the
 * plan: a category's budget is what its bills plan for the month (a yearly
 * bill counts its monthly share) and spent is what was logged against them.
 */

export interface BudgetLine {
  id: string;
  name: string;
  /** Planned in a foreign currency (USD rent): edited on the bill itself. */
  foreign: boolean;
  /** Spent over the month (groceries), not paid on a day — what pace reads. */
  ongoing: boolean;
  plannedMinor: Minor;
  budgetMinor: Minor;
  spentMinor: Minor;
}

export interface BudgetRow {
  id: string;
  name: string;
  icon: string;
  color: string;
  budgetMinor: Minor;
  spentMinor: Minor;
  lines: BudgetLine[];
  /** Tracked, not budgeted; null = never asked. See logic/trackOnly.ts. */
  trackOnly: boolean | null;
  /** The kind of spending the category is, for the track-only question. */
  hint: CategoryHint | null;
}

/** A spending category's budget figures. Income categories are not budgets. */
export function budgetRowFor(view: CategoryView, fallbackColor: string): BudgetRow {
  return {
    id: view.category.id,
    name: view.category.name,
    icon: view.category.icon ?? 'albums-outline',
    color: view.category.color ?? fallbackColor,
    budgetMinor: view.summary.plannedTotalMinor,
    spentMinor: view.summary.actualTotalMinor,
    trackOnly: view.category.trackOnly ?? null,
    hint: categoryHint(
      view.category.name,
      view.subcategories.filter(isSpend).map((s) => s.name),
    ),
    lines: view.subcategories.filter(isSpend).map((s) => {
      const raw = view.rawSubcategories.find((r) => r.id === s.id);
      return {
        id: s.id,
        name: s.name,
        foreign: Boolean(raw && isForeignLine(raw)),
        ongoing: s.frequency === 'ongoing',
        plannedMinor: s.plannedMinor,
        budgetMinor: monthlyAmountOf(s, s.plannedMinor),
        spentMinor: monthlyAmountOf(s, s.actualMinor ?? 0),
      };
    }),
  };
}

export const usedPct = (a: Minor, b: Minor) => (b > 0 ? Math.round((a / b) * 100) : a > 0 ? 100 : 0);

/** Where today sits in the period: days left (counting today) and % gone. */
export function monthClock(period: string) {
  const start = periodToDate(period);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  const now = new Date();
  const running = now >= start && now < end;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysLeft = running ? Math.round((end.getTime() - today.getTime()) / 86_400_000) : 0;
  const daysIn = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const elapsedPct = running ? Math.round(((daysIn - daysLeft) / daysIn) * 100) : 100;
  return { running, daysLeft, elapsedPct };
}

/**
 * Over-budget ink: the app's red, already tuned for each mode. Overspending is
 * money out past the line, and money out is red everywhere else in the app
 * (statements, movements) — the magenta plan-health colour read as pink here.
 */
export function useOverInk() {
  const { colors } = useTheme();
  return colors.danger;
}

/**
 * The month in one card: what is left to spend (the headline), the bar with
 * today's marker, three facts, and — under a divider — how far through the
 * bills the month is, which opens the plan details.
 */
export function BudgetSummaryCard({
  period,
  rows,
  bills,
  trackedMinor = 0,
  onOpenBills,
}: {
  period: string;
  rows: readonly BudgetRow[];
  /** Spent in track-only categories — shown, never counted against the budget. */
  trackedMinor?: Minor;
  bills: { paidPct: number; toPayCount: number; toPayMinor: Minor; overdueCount: number; total: number };
  onOpenBills: () => void;
}) {
  const { radius, space, mode } = useTheme();
  const { running, daysLeft, elapsedPct } = monthClock(period);

  const budgeted = rows.filter((r) => r.trackOnly !== true);
  const budget = budgeted.reduce((n, r) => n + r.budgetMinor, 0);
  const spent = budgeted.reduce((n, r) => n + r.spentMinor, 0);
  const left = budget - spent;
  const over = left < 0;
  // The card wears the Budget tab's own gradient, magenta once spending is past
  // the budget; the badge's word and icon always say the state too.
  const ahead = running && budget > 0 && usedPct(spent, budget) > elapsedPct + 10;
  const health = HEALTH_VISUALS[over ? 'overspent' : ahead ? 'critical' : 'healthy'];
  const gradient = over ? health.gradient : HERO_GRADIENTS.budget[mode];
  const healthWord = over ? 'Over budget' : ahead ? 'Spending fast' : 'On track';

  return (
    <GradientCard gradient={gradient} style={{ borderRadius: radius.lg }}>
      <View style={{ gap: space.md }}>
        <Row justify="space-between" align="center">
          <Label color={ON_GRADIENT.soft}>{`${formatPeriod(period).toUpperCase()}`}</Label>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingVertical: 3,
              paddingHorizontal: space.sm,
              borderRadius: radius.pill,
              backgroundColor: ON_GRADIENT.glass,
            }}
          >
            <Ionicons name={health.icon as never} size={12} color={ON_GRADIENT.ink} />
            <Text variant="caption" color={ON_GRADIENT.ink} style={{ fontWeight: '800' }}>
              {running ? `${healthWord} · ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left` : healthWord}
            </Text>
          </View>
        </Row>
        <View style={{ gap: 2 }}>
          <Text variant="caption" color={ON_GRADIENT.soft}>
            {over ? 'Over budget by' : 'Left to spend'}
          </Text>
          <Text
            variant="display"
            color={ON_GRADIENT.ink}
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {formatMoney(Math.abs(left))}
          </Text>
        </View>
        <BudgetBar
          spent={spent}
          budget={budget}
          marker={running ? elapsedPct : null}
          overInk={ON_GRADIENT.ink}
          color={ON_GRADIENT.ink}
          track={ON_GRADIENT.track}
          markerColor={ON_GRADIENT.ink}
          height={10}
        />
        <Row gap={space.sm}>
          <Fact label="Budget" icon="wallet-outline" value={formatMoney(budget, { compact: true })} />
          <Fact label="Spent" icon="cart-outline" value={formatMoney(spent, { compact: true })} />
          <Fact
            icon={running ? 'calendar-outline' : 'pie-chart-outline'}
            label={running ? 'Per day' : 'Used'}
            value={
              running
                ? over || daysLeft === 0
                  ? 'None left'
                  : formatMoney(Math.floor(left / daysLeft), { compact: true })
                : `${usedPct(spent, budget)}%`
            }
          />
        </Row>
        {trackedMinor > 0 ? (
          <Text variant="caption" color={ON_GRADIENT.soft}>
            {`+ ${formatMoney(trackedMinor, { compact: true })} tracked without a budget (bank fees and the like)`}
          </Text>
        ) : null}

        {bills.total > 0 ? (
          <Pressable
            onPress={onOpenBills}
            accessibilityRole="button"
            accessibilityLabel={`Bills ${bills.paidPct}% paid. ${bills.toPayCount} still to pay. Open plan details`}
            style={({ pressed }) => ({
              gap: 6,
              padding: space.md,
              borderRadius: radius.md,
              backgroundColor: pressed ? ON_GRADIENT.glassPressed : ON_GRADIENT.glass,
            })}
          >
            <Row justify="space-between" align="center">
              <Row gap={6} align="center">
                <Ionicons name="receipt-outline" size={15} color={ON_GRADIENT.ink} />
                <Text variant="small" color={ON_GRADIENT.ink} style={{ fontWeight: '700' }}>
                  Bills
                </Text>
              </Row>
              <Row gap={4} align="center">
                <Text variant="small" color={ON_GRADIENT.ink} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                  {`${bills.paidPct}% paid`}
                </Text>
                <Ionicons name="chevron-forward" size={14} color={ON_GRADIENT.soft} />
              </Row>
            </Row>
            <BudgetBar
              spent={bills.paidPct}
              budget={100}
              marker={null}
              overInk={ON_GRADIENT.ink}
              color={ON_GRADIENT.ink}
              track={ON_GRADIENT.track}
              height={6}
            />
            <Text variant="caption" color={ON_GRADIENT.soft}>
              {bills.toPayCount === 0
                ? 'Every bill is paid this month.'
                : `${formatMoney(bills.toPayMinor, { compact: true })} still to pay on ${bills.toPayCount} ${bills.toPayCount === 1 ? 'bill' : 'bills'}`}
              {bills.overdueCount > 0 ? (
                <Text variant="caption" color={ON_GRADIENT.ink} style={{ fontWeight: '800' }}>
                  {` · ${bills.overdueCount} overdue`}
                </Text>
              ) : null}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </GradientCard>
  );
}


/**
 * NEEDS YOU on the Budget tab — the same look as Home's: a count, then one row
 * per thing, each saying what it is, why it needs you and the figure that
 * matters. Worst first: late bills, bills due in the next few days, categories
 * already over, then ones whose day-to-day spending will run out early (with
 * what is left to spend per day). Hidden when nothing needs the user.
 */
export function NeedsYouCard({
  period,
  rows,
  dueLines,
  crowdHints,
  onOpenBill,
  onOpenCategory,
}: {
  period: string;
  rows: readonly BudgetRow[];
  /** Every unpaid line (the plan insights' `dueLines`). */
  dueLines: readonly DueLine[];
  /** Kinds of spending most people track without a budget. */
  crowdHints: ReadonlySet<string>;
  onOpenBill: (id: string) => void;
  onOpenCategory: (id: string) => void;
}) {
  const { colors, radius, space } = useTheme();
  const overInk = useOverInk();
  const [showAll, setShowAll] = useState(false);
  const [asking, setAsking] = useState<Extract<Attention, { kind: 'track' }> | null>(null);
  const clock = monthClock(period);
  const items = budgetAttention({ dueLines, categories: rows, clock, crowdHints });
  if (items.length === 0 && !asking) return null;

  const shown = showAll ? items : items.slice(0, NEEDS_SHOW);
  const lateMinor = items.reduce((n, a) => (a.kind === 'overdue' ? n + a.amountMinor : n), 0);
  const lateCount = items.filter((a) => a.kind === 'overdue').length;
  const tile = (icon: string, ink: string, wash: string) => (
    <View
      style={{
        width: NEEDS_TILE,
        height: NEEDS_TILE,
        borderRadius: radius.md,
        backgroundColor: wash,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Ionicons name={icon as never} size={16} color={ink} />
    </View>
  );

  return (
    <View style={{ gap: space.sm }}>
      <Row justify="space-between" align="center">
        <Row gap={space.sm} align="center">
          <Label>NEEDS YOU</Label>
          <View
            style={{
              minWidth: 20,
              height: 20,
              paddingHorizontal: 6,
              borderRadius: radius.pill,
              backgroundColor: lateCount > 0 ? colors.dangerSoft : colors.pendingSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text variant="label" color={lateCount > 0 ? colors.danger : colors.pending} style={{ letterSpacing: 0 }}>
              {String(items.length)}
            </Text>
          </View>
        </Row>
        {lateCount > 0 ? (
          <Text variant="caption" color={colors.danger} style={{ fontWeight: '700' }}>
            {`${formatMoney(lateMinor, { compact: true })} late`}
          </Text>
        ) : null}
      </Row>
      <Surface padded={false} style={{ overflow: 'hidden' }}>
        {shown.map((a, i) => {
          const divider = i > 0 ? <Divider style={{ marginLeft: space.lg + NEEDS_TILE + space.sm + 4 }} /> : null;
          if (a.kind === 'overdue' || a.kind === 'dueSoon') {
            const late = a.kind === 'overdue';
            const ink = late ? colors.danger : colors.pending;
            return (
              <React.Fragment key={`${a.kind}-${a.id}`}>
                {divider}
                <AttentionRow
                  onPress={() => onOpenBill(a.id)}
                  accessibilityLabel={`${a.name}, ${dueWords(a.days)}, ${formatMoney(a.amountMinor)} to pay. Open the bill.`}
                  leading={tile(a.icon, ink, late ? colors.dangerSoft : colors.pendingSoft)}
                  title={a.name}
                  subtitle={`${dueWords(a.days)} · ${a.categoryName}`}
                  subtitleColor={ink}
                  figure={formatMoney(a.amountMinor, { compact: true })}
                  figureColor={late ? colors.danger : colors.ink}
                  figureNote="to pay"
                />
              </React.Fragment>
            );
          }
          if (a.kind === 'track') {
            return (
              <React.Fragment key={`track-${a.id}`}>
                {divider}
                <AttentionRow
                  onPress={() => setAsking(a)}
                  accessibilityLabel={`${a.name}: track it without a budget? Open to choose.`}
                  leading={tile(a.icon, colors.accentInk, colors.accentSoft)}
                  title={a.name}
                  subtitle={
                    a.reason === 'crowd'
                      ? 'Most people track this without a budget'
                      : `${formatMoney(a.spentMinor, { compact: true })} spent, nothing budgeted`
                  }
                  subtitleColor={colors.accentInk}
                  figure="Track only?"
                  figureColor={colors.accentInk}
                  figureNote={`${formatMoney(a.spentMinor, { compact: true })} spent`}
                />
              </React.Fragment>
            );
          }
          if (a.kind === 'over') {
            const noBudget = a.budgetMinor <= 0;
            return (
              <React.Fragment key={`over-${a.id}`}>
                {divider}
                <AttentionRow
                  onPress={() => onOpenCategory(a.id)}
                  accessibilityLabel={`${a.name} is over budget by ${formatMoney(a.spentMinor - a.budgetMinor)}. Open the category.`}
                  leading={tile(a.icon, overInk, colors.dangerSoft)}
                  title={a.name}
                  subtitle={
                    noBudget
                      ? `${formatMoney(a.spentMinor, { compact: true })} spent · no budget set`
                      : `${formatMoney(a.spentMinor, { compact: true })} of ${formatMoney(a.budgetMinor, { compact: true })} spent`
                  }
                  subtitleColor={overInk}
                  figure={formatMoney(a.spentMinor - a.budgetMinor, { compact: true })}
                  figureColor={overInk}
                  figureNote="over"
                  bar={noBudget ? null : <BudgetBar spent={a.spentMinor} budget={a.budgetMinor} marker={null} overInk={overInk} height={4} />}
                />
              </React.Fragment>
            );
          }
          return (
            <React.Fragment key={`pace-${a.id}`}>
              {divider}
              <AttentionRow
                onPress={() => onOpenCategory(a.id)}
                accessibilityLabel={`${a.name} is spending fast: on pace for ${formatMoney(a.projectedMinor)} against ${formatMoney(a.budgetMinor)}. Keep to ${formatMoney(a.perDayMinor)} a day.`}
                leading={tile(a.icon, colors.pending, colors.pendingSoft)}
                title={a.name}
                subtitle={`Spending fast · keep to ${formatMoney(a.perDayMinor, { compact: true })}/day`}
                subtitleColor={colors.pending}
                figure={`~${formatMoney(a.projectedMinor - a.budgetMinor, { compact: true })}`}
                figureColor={colors.pending}
                figureNote="over by month end"
                bar={
                  <BudgetBar
                    spent={a.spentMinor}
                    budget={a.budgetMinor}
                    marker={clock.elapsedPct}
                    overInk={overInk}
                    color={colors.pending}
                    height={4}
                  />
                }
              />
            </React.Fragment>
          );
        })}
        {items.length > NEEDS_SHOW ? (
          <>
            <Divider />
            <Pressable
              onPress={() => setShowAll((v) => !v)}
              accessibilityRole="button"
              style={({ pressed }) => ({
                paddingVertical: space.sm + 2,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <Row gap={space.xs} align="center" justify="center">
                <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
                  {showAll ? 'Show fewer' : `Show all ${items.length}`}
                </Text>
                <Ionicons name={showAll ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accentInk} />
              </Row>
            </Pressable>
          </>
        ) : null}
      </Surface>
      <TrackOnlySheet ask={asking} onClose={() => setAsking(null)} />
    </View>
  );
}

/**
 * "Track it without a budget?" — what it means, and both answers. Either is
 * kept, so the question never comes back for this category.
 */
function TrackOnlySheet({
  ask,
  onClose,
}: {
  ask: Extract<Attention, { kind: 'track' }> | null;
  onClose: () => void;
}) {
  const { space } = useTheme();
  const last = React.useRef(ask);
  if (ask) last.current = ask;
  const a = ask ?? last.current;
  if (!a) return null;
  const decide = (trackOnly: boolean) => {
    useAppStore.getState().setCategoryTrackOnly(a.id, trackOnly);
    onClose();
  };
  return (
    <BottomSheet
      visible={ask !== null}
      onClose={onClose}
      eyebrow="NEEDS YOU"
      title={`Budget ${a.name}?`}
      icon={a.icon as never}
      footer={<GradientButton label="Track it, no budget" icon="eye-outline" onPress={() => decide(true)} />}
    >
      <View style={{ gap: space.md }}>
        <Text variant="body" tone="secondary">
          {a.reason === 'crowd'
            ? `Most people don't budget this kind of spending — it goes out whether or not it is planned. Track it instead: Dayly keeps showing what was spent, but leaves it out of "left to spend" and never calls it over budget.`
            : `${formatMoney(a.spentMinor)} went out here this month with nothing budgeted. If this is money you can't plan (bank fees, taxes), track it instead: Dayly keeps showing what was spent, but leaves it out of "left to spend" and never calls it over budget.`}
        </Text>
        <Button variant="ghost" label="No, I'll budget it" icon="wallet-outline" onPress={() => decide(false)} />
        <Text variant="caption" tone="muted">
          Change it any time from Edit budget. With sharing on, only the kind of spending and your answer are shared —
          never the category's name or amounts.
        </Text>
      </View>
    </BottomSheet>
  );
}

const NEEDS_SHOW = 4;
const NEEDS_TILE = 32;

function AttentionRow({
  leading,
  title,
  subtitle,
  subtitleColor,
  figure,
  figureColor,
  figureNote,
  bar,
  onPress,
  accessibilityLabel,
}: {
  leading: React.ReactNode;
  title: string;
  subtitle: string;
  subtitleColor: string;
  figure: string;
  figureColor: string;
  figureNote: string;
  /** A thin spent-vs-budget bar under the reason, for the category rows. */
  bar?: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const { colors, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => ({
        paddingHorizontal: space.lg,
        paddingVertical: space.sm + 2,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Row gap={space.sm + 4} align="center">
        {leading}
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {title}
          </Text>
          <Text variant="caption" color={subtitleColor} style={{ fontWeight: '600' }} numberOfLines={1}>
            {subtitle}
          </Text>
          {bar ? <View style={{ marginTop: 4 }}>{bar}</View> : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text variant="bodyStrong" color={figureColor} style={{ fontVariant: ['tabular-nums'] }}>
            {figure}
          </Text>
          <Text variant="caption" tone="muted">
            {figureNote}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      </Row>
    </Pressable>
  );
}

/**
 * Change a category's budget in one place: each bill's monthly amount, with
 * the new total live at the top. A bill planned in another currency is
 * changed on the bill itself (it needs its currency and rate).
 */
export function EditBudgetSheet({ row, onClose }: { row: BudgetRow; onClose: () => void }) {
  const { colors, space } = useTheme();
  const router = useRouter();
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(row.lines.map((l) => [l.id, formatAmountInput(String(toMajor(l.plannedMinor)))])),
  );
  const parsed = row.lines.map((l) => ({ line: l, minor: l.foreign ? l.plannedMinor : (parseAmount(amounts[l.id] ?? '') ?? 0) }));
  const total = parsed.reduce((n, p) => n + p.minor, 0);
  const changed = parsed.filter((p) => !p.line.foreign && p.minor !== p.line.plannedMinor);
  return (
    <BottomSheet
      visible
      scroll
      onClose={onClose}
      title={row.name}
      eyebrow="Monthly budget"
      icon={row.icon as never}
      iconColor={row.color}
      footer={
        <GradientButton
          label={changed.length === 0 ? 'No changes' : 'Save budget'}
          icon="checkmark"
          disabled={changed.length === 0}
          onPress={() => {
            const store = useAppStore.getState();
            for (const p of changed) store.updateSubcategory(p.line.id, { plannedMinor: p.minor });
            onClose();
          }}
        />
      }
    >
      <Row justify="space-between" align="center">
        <Text variant="small" tone="secondary">
          New monthly total
        </Text>
        <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }}>
          {formatMoney(total)}
        </Text>
      </Row>
      <Pressable
        onPress={() => {
          useAppStore.getState().setCategoryTrackOnly(row.id, row.trackOnly !== true);
          onClose();
        }}
        accessibilityRole="switch"
        accessibilityState={{ checked: row.trackOnly === true }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          padding: space.md,
          borderRadius: 12,
          backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
          borderWidth: 1,
          borderColor: colors.hairline,
        })}
      >
        <Ionicons name="eye-outline" size={18} color={colors.accentInk} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">Track without a budget</Text>
          <Text variant="caption" tone="secondary">
            For money you can't plan, like bank fees. Shows what was spent; never counts as over budget.
          </Text>
        </View>
        <Switch
          value={row.trackOnly === true}
          onValueChange={(on) => {
            useAppStore.getState().setCategoryTrackOnly(row.id, on);
            onClose();
          }}
        />
      </Pressable>
      {row.trackOnly === true ? null : row.lines.length === 0 ? (
        <Text variant="small" tone="secondary">
          Nothing to budget yet. Add a bill to this category first.
        </Text>
      ) : null}
      {(row.trackOnly === true ? [] : row.lines).map((l) =>
        l.foreign ? (
          <Pressable
            key={l.id}
            onPress={() => {
              onClose();
              router.push(`/subcategory/${l.id}`);
            }}
            accessibilityRole="button"
          >
            <Row justify="space-between" align="center" style={{ paddingVertical: space.sm }}>
              <Text variant="bodyStrong">{l.name}</Text>
              <Text variant="small" color={colors.accent} style={{ fontWeight: '700' }}>
                Set on the bill (foreign currency)
              </Text>
            </Row>
          </Pressable>
        ) : (
          <Field
            key={l.id}
            label={l.name}
            value={amounts[l.id] ?? ''}
            onChangeText={(t) => setAmounts((a) => ({ ...a, [l.id]: t }))}
            keyboardType="decimal-pad"
            money
          />
        ),
      )}
    </BottomSheet>
  );
}

function Fact({ label, value, icon }: { label: string; value: string; icon: string }) {
  const { radius, space } = useTheme();
  return (
    <View
      style={{
        flex: 1,
        borderRadius: radius.md,
        backgroundColor: ON_GRADIENT.glass,
        paddingVertical: space.sm,
        paddingHorizontal: space.md,
        gap: 4,
      }}
    >
      <Row gap={5} align="center">
        <Ionicons name={icon as never} size={12} color={ON_GRADIENT.soft} />
        <Text variant="caption" color={ON_GRADIENT.soft}>
          {label}
        </Text>
      </Row>
      <Text
        variant="bodyStrong"
        color={ON_GRADIENT.ink}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {value}
      </Text>
    </View>
  );
}

/**
 * Spent against budget, clamped to the track; over budget fills the bar in
 * the overspent colour (the word "over" says it too — never colour alone).
 * `marker` is how far through the month today is, as a thin line.
 */
export function BudgetBar({
  spent,
  budget,
  marker,
  overInk,
  color,
  height = 8,
  track,
  markerColor,
}: {
  spent: Minor;
  budget: Minor;
  marker: number | null;
  overInk: string;
  color?: string;
  height?: number;
  /** Track colour; defaults to surfaceSunken. */
  track?: string;
  /** Today's marker colour; defaults to ink. */
  markerColor?: string;
}) {
  const { colors, radius } = useTheme();
  const over = spent > budget;
  const pct = budget > 0 ? Math.min(100, Math.max(0, (spent / budget) * 100)) : spent > 0 ? 100 : 0;
  return (
    <View style={{ height, borderRadius: radius.pill, backgroundColor: track ?? colors.surfaceSunken, overflow: 'hidden' }}>
      <View
        style={{
          width: `${pct}%`,
          height: '100%',
          borderRadius: radius.pill,
          backgroundColor: over ? overInk : (color ?? colors.accent),
        }}
      />
      {marker != null ? (
        <View
          style={{
            position: 'absolute',
            left: `${Math.min(99, Math.max(0, marker))}%`,
            top: 0,
            bottom: 0,
            width: 2,
            backgroundColor: markerColor ?? colors.ink,
            opacity: markerColor ? 0.6 : 0.35,
          }}
        />
      ) : null}
    </View>
  );
}
