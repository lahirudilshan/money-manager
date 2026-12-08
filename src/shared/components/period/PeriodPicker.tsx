import { Ionicons } from '@expo/vector-icons';
import React, { startTransition, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { scaleSpan, shiftSpan, spanHoldsToday, spanLabel, spanScale, type DateSpan } from '~/shared/lib/period';
import { BottomSheet, GradientButton, Label, Row, Segmented, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { FilterChip } from '~/shared/components/FilterChip';
import { useTheme } from '~/shared/theme/ThemeProvider';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const same = (a: DateSpan, b: DateSpan) => a.from.getTime() === b.from.getTime() && a.to.getTime() === b.to.getTime();

/** The period in words, sized to its unit: "Mon 7 Dec", "1 – 7 Dec", "December 2026", "2026". */
export function periodTitle(span: DateSpan, now = new Date()): string {
  const scale = spanScale(span);
  if (scale === 'day') {
    const d = span.from;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (d.getTime() === today) return 'Today';
    if (d.getTime() === today - 86_400_000) return 'Yesterday';
    return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
  }
  if (scale === 'month') {
    const long = span.from.toLocaleDateString('en-GB', { month: 'long' });
    return span.from.getFullYear() !== now.getFullYear() ? `${long} ${span.from.getFullYear()}` : long;
  }
  return spanLabel(span, now);
}

/**
 * The period bar, the way the dashboard shows its month:
 *
 *   [leading]           [Today] ( ‹  December ▾  › )
 *
 * The arrows step one unit (day, week, month, year, or the span's own length);
 * the title opens Choose period, which picks every kind of period. Today shows
 * only away from now and jumps back to the same unit around today.
 */
export function PeriodBar({
  span,
  onChange,
  onOpenPicker,
  leading,
  trailing,
}: {
  span: DateSpan;
  onChange: (span: DateSpan) => void;
  onOpenPicker: () => void;
  /** Left of the pill (e.g. a search button). Without it the pill is centred. */
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const { colors, radius, space } = useTheme();
  const scale = spanScale(span);
  const now = new Date();
  const holdsToday = spanHoldsToday(span, now);
  const step = (dir: -1 | 1) => onChange(shiftSpan(span, dir));
  // Never step into a period that has not started yet — nothing can be in it.
  const canForward = shiftSpan(span, 1).from.getTime() <= now.getTime();

  return (
    <View>
      <Row align="center" justify={leading || trailing ? 'space-between' : 'center'} gap={space.md}>
        {leading}
        <Row align="center" gap={space.sm} style={{ flexShrink: 1 }}>
          {holdsToday ? null : (
            <Pressable
              onPress={() => onChange(scaleSpan(scale === 'custom' ? 'month' : scale, now))}
              accessibilityRole="button"
              accessibilityLabel="Back to today"
              hitSlop={6}
              style={({ pressed }) => ({
                height: 42,
                justifyContent: 'center',
                paddingHorizontal: space.md,
                borderRadius: radius.pill,
                backgroundColor: colors.accentSoft,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
                Today
              </Text>
            </Pressable>
          )}
          <Row
            align="center"
            gap={2}
            style={{
              flexShrink: 1,
              backgroundColor: colors.surface,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: colors.hairline,
              padding: 3,
            }}
          >
            <PillStep icon="chevron-back" label="Earlier" onPress={() => step(-1)} />
            <Pressable
              onPress={onOpenPicker}
              accessibilityRole="button"
              accessibilityLabel={`Period: ${periodTitle(span)}. Choose another`}
              hitSlop={4}
              style={({ pressed }) => ({
                minWidth: 108,
                flexShrink: 1,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                paddingHorizontal: space.xs,
                height: 34,
                borderRadius: radius.pill,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                {periodTitle(span)}
              </Text>
              <Ionicons name="chevron-down" size={14} color={colors.inkSecondary} />
            </Pressable>
            <PillStep icon="chevron-forward" label="Later" disabled={!canForward} onPress={() => step(1)} />
          </Row>
        </Row>
        {trailing}
      </Row>
    </View>
  );
}

/** An arrow inside the period pill — the dashboard's month-switcher arrow. */
function PillStep({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: 'chevron-back' | 'chevron-forward';
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
        opacity: disabled ? 0.3 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.inkSecondary} />
    </Pressable>
  );
}

function StepButton({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: 'chevron-back' | 'chevron-forward';
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 36,
        height: 36,
        borderRadius: radius.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surfaceSunken,
        opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.ink} />
    </Pressable>
  );
}

type Tab = 'quick' | 'calendar' | 'months';

const DAY_MS = 86_400_000;
const at = (d: Date, plus = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus);
const mondayOf = (d: Date) => at(d, -((d.getDay() + 6) % 7));

interface Preset {
  key: string;
  label: string;
  span: (today: Date, earliest: Date) => DateSpan;
}

/** Calendar periods, one tap each — the first group in Recent. Weeks start Monday. */
const CALENDAR_PRESETS: Preset[] = [
  { key: 'today', label: 'Today', span: (t) => ({ from: at(t), to: at(t, 1) }) },
  { key: 'yesterday', label: 'Yesterday', span: (t) => ({ from: at(t, -1), to: at(t) }) },
  { key: 'thisWeek', label: 'This week', span: (t) => ({ from: mondayOf(t), to: at(mondayOf(t), 7) }) },
  { key: 'lastWeek', label: 'Last week', span: (t) => ({ from: at(mondayOf(t), -7), to: mondayOf(t) }) },
  {
    key: 'thisMonth',
    label: 'This month',
    span: (t) => ({ from: new Date(t.getFullYear(), t.getMonth(), 1), to: new Date(t.getFullYear(), t.getMonth() + 1, 1) }),
  },
  {
    key: 'lastMonth',
    label: 'Last month',
    span: (t) => ({ from: new Date(t.getFullYear(), t.getMonth() - 1, 1), to: new Date(t.getFullYear(), t.getMonth(), 1) }),
  },
  {
    key: 'thisYear',
    label: 'This year',
    span: (t) => ({ from: new Date(t.getFullYear(), 0, 1), to: new Date(t.getFullYear() + 1, 0, 1) }),
  },
  {
    key: 'lastYear',
    label: 'Last year',
    span: (t) => ({ from: new Date(t.getFullYear() - 1, 0, 1), to: new Date(t.getFullYear(), 0, 1) }),
  },
];

/**
 * Recent's second group: periods counted BACK FROM TODAY (the first group,
 * CALENDAR_PRESETS, is calendar periods like this week or last month).
 */
const RECENT: Preset[] = [
  {
    key: 'last7',
    label: 'Last 7 days',
    span: (t) => ({ from: at(t, -6), to: at(t, 1) }),
  },
  {
    key: 'last30',
    label: 'Last 30 days',
    span: (t) => ({ from: at(t, -29), to: at(t, 1) }),
  },
  {
    key: 'last3m',
    label: 'Last 3 months',
    span: (t) => ({
      from: new Date(t.getFullYear(), t.getMonth() - 3, t.getDate() + 1),
      to: at(t, 1),
    }),
  },
  {
    key: 'last6m',
    label: 'Last 6 months',
    span: (t) => ({
      from: new Date(t.getFullYear(), t.getMonth() - 6, t.getDate() + 1),
      to: at(t, 1),
    }),
  },
  {
    key: 'last12m',
    label: 'Last 12 months',
    span: (t) => ({
      from: new Date(t.getFullYear() - 1, t.getMonth(), t.getDate() + 1),
      to: at(t, 1),
    }),
  },
  {
    key: 'all',
    label: 'All time',
    span: (t, e) => ({ from: at(e), to: at(t, 1) }),
  },
];

/** "Since 8 Sep" (the year only when it is not this one). */
function sinceText(d: Date, now: Date): string {
  return `Since ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

function daysIn(span: DateSpan): number {
  return Math.round((span.to.getTime() - span.from.getTime()) / DAY_MS);
}

/** Which end of the range the next tap sets. 'restart' = a full range is chosen; the next tap starts a new one. */
type Edge = 'start' | 'end' | 'restart';

/** "Mon 3 Nov" (the year only when it is not this one). */
function dayText(d: Date, now: Date): string {
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : ''}`;
}

/**
 * Choose a period. One sheet, three tabs, each doing one job:
 *   RECENT      calendar periods and periods counted back from today, one tap each (opens here)
 *   PICK DATES  a From → To pair set by tapping the calendar — no date wheels
 *   MONTHS      a year of months with what was spent, its quarters, and the whole year
 * The current choice sits on top in words, with its length in days.
 */
export function PeriodSheet({
  span,
  totals,
  earliest,
  onAnyTime,
  onClose,
  onApply,
}: {
  span: DateSpan;
  /** Offered as "Any time" in Recent: drop the period filter altogether (PeriodChip). */
  onAnyTime?: () => void;
  /** Money per day, drawn as calendar dots, month figures and range totals. Leave out to pick dates only. */
  totals?: PeriodTotals | null;
  /** The first day anything was recorded — where "All time" starts. */
  earliest: Date;
  onClose: () => void;
  onApply: (span: DateSpan) => void;
}) {
  const { colors, space } = useTheme();
  const money = !!totals;
  const t = totals ?? NO_TOTALS;
  const dayTotals = t.day;
  const now = new Date();
  const single = spanScale(span) === 'day';
  // Always opens on Recent: the one-tap periods are what people reach for first.
  const [tab, setTab] = useState<Tab>('quick');
  const [start, setStart] = useState<Date | null>(span.from);
  const [end, setEnd] = useState<Date | null>(single ? null : at(span.to, -1));
  const [editing, setEditing] = useState<Edge>(single ? 'end' : 'restart');
  const picked: DateSpan | null = start ? { from: start, to: at(end ?? start, 1) } : null;

  const pick = (d: Date) => {
    const t = d.getTime();
    if (!start || editing === 'restart') {
      setStart(d);
      setEnd(null);
      setEditing('end');
      return;
    }
    if (editing === 'start') {
      setStart(d);
      if (end && t >= end.getTime()) {
        // The new first day is on or after the old last day: what is left is one day.
        setEnd(null);
        setEditing('end');
      } else {
        setEditing(end ? 'restart' : 'end');
      }
      return;
    }
    // Setting the last day.
    if (t < start.getTime()) {
      // Tapped before the first day: the range runs from here to the first day.
      setEnd(end ?? start);
      setStart(d);
      setEditing('restart');
    } else if (t === start.getTime()) {
      setEnd(null);
    } else {
      setEnd(d);
      setEditing('restart');
    }
  };

  return (
    <BottomSheet
      visible
      scroll
      onClose={onClose}
      title="Choose period"
      eyebrow={`Now: ${periodTitle(span, now)} · ${daysIn(span)} ${daysIn(span) === 1 ? 'day' : 'days'}`}
      icon="calendar-outline"
      footer={
        tab === 'calendar' ? (
          <GradientButton
            label={picked ? `Show ${spanLabel(picked, now)}` : 'Tap a day first'}
            icon="checkmark"
            disabled={!picked}
            onPress={() => picked && onApply(picked)}
          />
        ) : undefined
      }
    >
      <Segmented
        options={[
          { key: 'quick', label: 'Recent', icon: 'time-outline' },
          { key: 'calendar', label: 'Pick dates', icon: 'calendar-outline' },
          { key: 'months', label: 'Month & year', icon: 'grid-outline' },
        ]}
        selectedKey={tab}
        onSelect={(k) => setTab(k as Tab)}
      />

      {tab === 'quick' ? (
        <View style={{ gap: space.sm }}>
          {onAnyTime ? (
            <Surface padded={false} style={{ overflow: 'hidden' }}>
              <PresetRow label="Any time" say="No date filter" dates="" on={false} first onPress={onAnyTime} />
            </Surface>
          ) : null}
          <Label>Periods</Label>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            {CALENDAR_PRESETS.map((p, i) => {
              const s = p.span(now, earliest);
              const days = daysIn(s);
              return (
                <PresetRow
                  key={p.key}
                  label={p.label}
                  say={spanLabel(s, now)}
                  dates={`${days.toLocaleString('en-GB')} ${days === 1 ? 'day' : 'days'}`}
                  on={same(s, span)}
                  first={i === 0}
                  onPress={() => onApply(s)}
                />
              );
            })}
          </Surface>
          <Label>Counted back from today</Label>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            {RECENT.map((p, i) => {
              const s = p.span(now, earliest);
              const days = daysIn(s);
              return (
                <PresetRow
                  key={p.key}
                  label={p.label}
                  say={p.key === 'all' ? `Everything, ${sinceText(s.from, now).toLowerCase()}` : sinceText(s.from, now)}
                  dates={`${days.toLocaleString('en-GB')} ${days === 1 ? 'day' : 'days'}`}
                  on={same(s, span)}
                  first={i === 0}
                  onPress={() => onApply(s)}
                />
              );
            })}
          </Surface>
        </View>
      ) : null}

      {tab === 'calendar' ? (
        <DatesTab
          start={start}
          end={end}
          editing={editing}
          dayTotals={dayTotals}
          money={money}
          onPick={pick}
          onEdit={setEditing}
          onSet={(s) => {
            setStart(s.from);
            setEnd(daysIn(s) === 1 ? null : at(s.to, -1));
            setEditing(daysIn(s) === 1 ? 'end' : 'restart');
          }}
          onClear={() => {
            setStart(null);
            setEnd(null);
            setEditing('restart');
          }}
        />
      ) : null}

      {tab === 'months' ? (
        <MonthsTab span={span} earliest={earliest} monthTotals={t.monthOut} monthIncome={t.monthIn} money={money} onApply={onApply} />
      ) : null}
    </BottomSheet>
  );
}

/** One quick period: name and what it means on the left, its real dates on the right. */
function PresetRow({
  label,
  say,
  dates,
  on,
  first,
  onPress,
}: {
  label: string;
  say: string;
  dates: string;
  on: boolean;
  first: boolean;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${label}. ${say}. ${dates}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.md,
        paddingVertical: space.md,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.hairline,
        backgroundColor: on ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" color={on ? colors.accentInk : colors.ink} numberOfLines={1}>
          {label}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {say}
        </Text>
      </View>
      <Text
        variant="small"
        color={on ? colors.accentInk : colors.inkSecondary}
        style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}
        numberOfLines={1}
      >
        {dates}
      </Text>
      <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={on ? colors.accent : colors.hairlineStrong} />
    </Pressable>
  );
}

/** Spending over a span of days, summed from the per-day totals of each month it touches. */
function spentIn(from: Date, last: Date, dayTotals: (year: number, month: number) => number[]): number {
  let sum = 0;
  let y = from.getFullYear();
  let m = from.getMonth();
  const lastKey = last.getFullYear() * 12 + last.getMonth();
  while (y * 12 + m <= lastKey) {
    const days = dayTotals(y, m);
    const lo = y === from.getFullYear() && m === from.getMonth() ? from.getDate() : 1;
    const hi = y === last.getFullYear() && m === last.getMonth() ? last.getDate() : days.length;
    for (let d = lo; d <= hi; d++) sum += Math.max(0, days[d - 1] ?? 0);
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  }
  return sum;
}

/**
 * Pick dates: a From → To pair on top (tap either to change just that end),
 * a month grid you tap, and shortcuts that widen the first day to its week or
 * month. Days with spending carry a dot.
 */
function DatesTab({
  start,
  end,
  editing,
  dayTotals,
  money,
  onPick,
  onEdit,
  onSet,
  onClear,
}: {
  money: boolean;
  start: Date | null;
  end: Date | null;
  editing: Edge;
  dayTotals: (year: number, month: number) => number[];
  onPick: (d: Date) => void;
  onEdit: (e: Edge) => void;
  onSet: (s: DateSpan) => void;
  onClear: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const now = new Date();
  const today = at(now);
  const [view, setView] = useState(() => {
    const a = end ?? start ?? today;
    return new Date(a.getFullYear(), a.getMonth(), 1);
  });
  const jump = (d: Date) => setView(new Date(d.getFullYear(), d.getMonth(), 1));
  const y = view.getFullYear();
  const m = view.getMonth();
  const totals = useMemo(() => dayTotals(y, m), [dayTotals, y, m]);
  const lead = (view.getDay() + 6) % 7;
  const count = new Date(y, m + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => new Date(y, m, i + 1))];
  while (cells.length % 7) cells.push(null);
  const weeks: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const lo = start?.getTime() ?? -1;
  const hi = (end ?? start)?.getTime() ?? -1;
  const canNext = new Date(y, m + 1, 1).getTime() <= today.getTime();
  const onThisMonth = y === today.getFullYear() && m === today.getMonth();
  const anchor = start ?? today;
  const days = start ? Math.round(((end ?? start).getTime() - start.getTime()) / DAY_MS) + 1 : 0;
  const spent = useMemo(() => (start ? spentIn(start, end ?? start, dayTotals) : 0), [start, end, dayTotals]);

  const set = (s: DateSpan) => {
    onSet(s);
    jump(s.from);
  };

  const hint = !start
    ? 'Tap the first day.'
    : editing === 'start'
      ? 'Tap a new first day.'
      : editing === 'end' && !end
        ? 'Tap the last day — or keep just this one day.'
        : 'Tap any day to start over.';

  return (
    <View style={{ gap: space.md }}>
      {/* From → To */}
      <View style={{ gap: space.sm }}>
        <Row gap={space.sm} align="center">
          <DateField
            label="From"
            value={start ? dayText(start, now) : null}
            placeholder="Tap a day"
            active={!start || editing === 'start'}
            onPress={() => {
              if (!start) return;
              onEdit('start');
              jump(start);
            }}
          />
          <Ionicons name="arrow-forward" size={16} color={colors.inkSecondary} />
          <DateField
            label="To"
            value={end ? dayText(end, now) : start ? 'Same day' : null}
            placeholder="—"
            muted={!end}
            active={!!start && editing === 'end'}
            onPress={() => {
              if (!start) return;
              onEdit('end');
              jump(end ?? start);
            }}
          />
        </Row>
        <Row align="center" justify="space-between" gap={space.sm} style={{ paddingHorizontal: space.xs }}>
          <Text variant="caption" tone="secondary" style={{ flex: 1 }} numberOfLines={1}>
            {start
              ? `${days.toLocaleString('en-GB')} ${days === 1 ? 'day' : 'days'}${money ? ` · ${spent > 0 ? `spent ${formatMoney(spent, { compact: true })}` : 'nothing spent'}` : ''}`
              : 'No dates chosen'}
          </Text>
          {start ? (
            <Pressable onPress={onClear} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear dates">
              <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
                Clear
              </Text>
            </Pressable>
          ) : null}
        </Row>
      </View>

      {/* The month grid */}
      <Surface padded={false} style={{ padding: space.md, gap: space.sm }}>
        <Row align="center" justify="space-between">
          <StepButton icon="chevron-back" label="Previous month" onPress={() => setView(new Date(y, m - 1, 1))} />
          <Pressable
            onPress={() => jump(today)}
            disabled={onThisMonth}
            accessibilityRole="button"
            accessibilityLabel={onThisMonth ? undefined : 'Back to this month'}
            style={{ alignItems: 'center' }}
          >
            <Text variant="heading">
              {view.toLocaleDateString('en-GB', {
                month: 'long',
                year: 'numeric',
              })}
            </Text>
            {onThisMonth ? null : (
              <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
                Back to this month
              </Text>
            )}
          </Pressable>
          <StepButton icon="chevron-forward" label="Next month" disabled={!canNext} onPress={() => setView(new Date(y, m + 1, 1))} />
        </Row>

        <View style={{ gap: 2 }}>
          <Row style={{ paddingBottom: 2 }}>
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
              <Text
                key={i}
                variant="caption"
                tone={i >= 5 ? 'muted' : 'secondary'}
                style={{ flex: 1, textAlign: 'center', fontWeight: '700' }}
              >
                {d}
              </Text>
            ))}
          </Row>
          {weeks.map((week, wi) => (
            <Row key={wi}>
              {week.map((d, di) => {
                if (!d) return <View key={di} style={{ flex: 1, height: 44 }} />;
                const t = d.getTime();
                const future = t > today.getTime();
                const edge = t === lo || t === hi;
                const inside = t > lo && t < hi;
                const hasSpend = (totals[d.getDate() - 1] ?? 0) > 0;
                // The band joins a range across the row; it rounds off where a row or the month ends.
                const bandLeft = inside || (t === hi && lo !== hi);
                const bandRight = inside || (t === lo && lo !== hi);
                const roundLeft = di === 0 || d.getDate() === 1;
                const roundRight = di === 6 || d.getDate() === count;
                return (
                  <Pressable
                    key={di}
                    disabled={future}
                    onPress={() => onPick(d)}
                    accessibilityRole="button"
                    accessibilityState={{
                      selected: edge || inside,
                      disabled: future,
                    }}
                    accessibilityLabel={`${dayText(d, now)}${hasSpend ? ', has spending' : ''}`}
                    style={{ flex: 1, height: 44, justifyContent: 'center' }}
                  >
                    {bandLeft || bandRight ? (
                      <View
                        style={{
                          position: 'absolute',
                          top: 4,
                          bottom: 4,
                          left: bandLeft ? 0 : '50%',
                          right: bandRight ? 0 : '50%',
                          backgroundColor: colors.accentSoft,
                          borderTopLeftRadius: bandLeft && roundLeft && !edge ? radius.pill : 0,
                          borderBottomLeftRadius: bandLeft && roundLeft && !edge ? radius.pill : 0,
                          borderTopRightRadius: bandRight && roundRight && !edge ? radius.pill : 0,
                          borderBottomRightRadius: bandRight && roundRight && !edge ? radius.pill : 0,
                        }}
                      />
                    ) : null}
                    <View
                      style={{
                        alignSelf: 'center',
                        width: 36,
                        height: 36,
                        borderRadius: radius.pill,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: edge ? colors.accent : 'transparent',
                        borderWidth: t === today.getTime() && !edge ? 1.5 : 0,
                        borderColor: colors.accent,
                        opacity: future ? 0.3 : 1,
                      }}
                    >
                      <Text
                        variant="small"
                        color={edge ? colors.inkInverse : inside ? colors.accentInk : colors.ink}
                        style={{
                          fontWeight: edge || inside || t === today.getTime() ? '700' : '500',
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {d.getDate()}
                      </Text>
                      {hasSpend ? (
                        <View
                          style={{
                            position: 'absolute',
                            bottom: 4,
                            width: 4,
                            height: 4,
                            borderRadius: 2,
                            backgroundColor: edge ? colors.inkInverse : colors.danger,
                          }}
                        />
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </Row>
          ))}
        </View>

        <Row
          align="center"
          gap={space.sm}
          style={{
            paddingTop: space.xs,
            borderTopWidth: 1,
            borderTopColor: colors.hairline,
          }}
        >
          <Text variant="caption" tone="secondary" style={{ flex: 1, paddingTop: space.xs }}>
            {hint}
          </Text>
          {money ? (
            <Row align="center" gap={4} style={{ paddingTop: space.xs }}>
              <View
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: 3,
                  backgroundColor: colors.danger,
                }}
              />
              <Text variant="caption" tone="muted">
                Spent
              </Text>
            </Row>
          ) : null}
        </Row>
      </Surface>

      {/* Widen the first day */}
      <View style={{ gap: space.sm }}>
        <Label>{start ? `Widen ${dayText(anchor, now)} to` : 'Quick picks'}</Label>
        <Row gap={space.sm}>
          <Shortcut
            icon="calendar-clear-outline"
            label={mondayOf(anchor).getTime() === mondayOf(today).getTime() ? 'This week' : 'That week'}
            onPress={() => {
              const from = mondayOf(anchor);
              set({ from, to: at(from, 7) });
            }}
          />
          <Shortcut
            icon="calendar-outline"
            label={anchor.getFullYear() === today.getFullYear() && anchor.getMonth() === today.getMonth() ? 'This month' : 'That month'}
            onPress={() =>
              set({
                from: new Date(anchor.getFullYear(), anchor.getMonth(), 1),
                to: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1),
              })
            }
          />
          <Shortcut
            icon="today-outline"
            label="Up to today"
            disabled={anchor.getTime() >= today.getTime()}
            onPress={() => set({ from: at(anchor), to: at(today, 1) })}
          />
        </Row>
      </View>
    </View>
  );
}

/** One end of the range: a small label over the date. The end the next tap sets is outlined. */
function DateField({
  label,
  value,
  placeholder,
  active,
  muted = false,
  onPress,
}: {
  label: string;
  value: string | null;
  placeholder: string;
  active: boolean;
  muted?: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${label}: ${value ?? placeholder}. Tap to change`}
      style={({ pressed }) => ({
        flex: 1,
        gap: 2,
        paddingVertical: space.sm,
        paddingHorizontal: space.md,
        borderRadius: radius.md,
        borderWidth: active ? 1.5 : 1,
        borderColor: active ? colors.accent : colors.hairline,
        backgroundColor: active ? colors.accentSoft : pressed ? colors.surfaceSunken : colors.surface,
      })}
    >
      <Text variant="caption" color={active ? colors.accentInk : colors.inkSecondary} style={{ fontWeight: '700' }}>
        {label.toUpperCase()}
      </Text>
      <Text
        variant="bodyStrong"
        numberOfLines={1}
        adjustsFontSizeToFit
        color={value && !muted ? colors.ink : colors.inkSecondary}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {value ?? placeholder}
      </Text>
    </Pressable>
  );
}

function Shortcut({
  icon,
  label,
  disabled = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: space.sm + 2,
        borderRadius: radius.pill,
        backgroundColor: pressed ? colors.hairline : colors.surfaceSunken,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Ionicons name={icon} size={14} color={colors.inkSecondary} />
      <Text variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Month & year: pick a month, a quarter or a whole year.
 *   the year card     ‹ 2026 › (arrows step a year, back to the first record),
 *                     then Money out · Money in · Avg a month
 *   [2026|Q1|Q2|Q3|Q4] one track, like the Day · Week · Month · Year switch
 *   Jan  Feb  Mar …    3 × 4 tiles: the month, what it cost, a bar against
 *                      the year's biggest month (that one's bar in full red)
 */
function MonthsTab({
  span,
  earliest,
  monthTotals,
  monthIncome,
  money,
  onApply,
  monthsOnly = false,
  allowFuture = false,
}: {
  span: DateSpan;
  earliest: Date;
  monthTotals: (year: number) => number[];
  monthIncome: (year: number) => number[];
  money: boolean;
  onApply: (span: DateSpan) => void;
  /** Hide the whole-year and quarter track: only a single month can be picked. */
  monthsOnly?: boolean;
  /** Future months stay tappable (a monthly plan can be set up ahead). */
  allowFuture?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const now = new Date();
  const [year, setYear] = useState(Math.min(span.from.getFullYear(), now.getFullYear()));
  // Every year from the first record to this one; the year being looked at is always in it.
  const totals = useMemo(() => monthTotals(year).map((v) => Math.max(0, v)), [monthTotals, year]);
  const yearIn = useMemo(() => monthIncome(year).reduce((n, v) => n + Math.max(0, v), 0), [monthIncome, year]);
  const max = Math.max(1, ...totals);
  const yearOut = totals.reduce((n, v) => n + v, 0);
  const top = yearOut > 0 ? totals.indexOf(Math.max(...totals)) : -1;
  // Months that have begun — the current one counts, the future does not.
  const begun = year < now.getFullYear() ? 12 : year === now.getFullYear() ? now.getMonth() + 1 : 0;
  const elapsed = allowFuture ? 12 : begun;
  const avg = begun > 0 ? yearOut / begun : 0;
  const compact = (v: number) => formatMoney(v, { compact: true, showCurrency: false });

  const chips = [
    {
      key: 'y',
      label: String(year),
      s: { from: new Date(year, 0, 1), to: new Date(year + 1, 0, 1) },
      future: elapsed === 0,
    },
    ...[0, 1, 2, 3].map((q) => ({
      key: `q${q}`,
      label: `Q${q + 1}`,
      s: { from: new Date(year, q * 3, 1), to: new Date(year, q * 3 + 3, 1) },
      future: q * 3 >= elapsed,
    })),
  ];

  return (
    <View style={{ gap: space.md }}>
      {/* The year */}
      <Surface
        padded={false}
        style={{
          paddingVertical: space.sm,
          paddingHorizontal: space.sm,
          gap: space.sm,
        }}
      >
        {/* ‹ 2026 › — the arrows step a year; "All 2026" below follows it. */}
        <Row align="center" justify="space-between">
          <StepButton icon="chevron-back" label="Previous year" onPress={() => setYear((y) => y - 1)} />
          <Text variant="heading" style={{ fontVariant: ['tabular-nums'] }}>
            {year}
          </Text>
          <StepButton icon="chevron-forward" label="Next year" onPress={() => setYear((y) => y + 1)} />
        </Row>
        {money ? (
          <Row
            style={{
              borderTopWidth: 1,
              borderTopColor: colors.hairline,
              paddingTop: space.sm,
            }}
          >
            <YearStat label="Money out" value={yearOut > 0 ? compact(yearOut) : '—'} color={yearOut > 0 ? colors.danger : undefined} />
            <View style={{ width: 1, backgroundColor: colors.hairline }} />
            <YearStat label="Money in" value={yearIn > 0 ? compact(yearIn) : '—'} color={yearIn > 0 ? colors.positive : undefined} />
            <View style={{ width: 1, backgroundColor: colors.hairline }} />
            <YearStat label="Avg a month" value={avg > 0 ? compact(avg) : '—'} />
          </Row>
        ) : null}
      </Surface>

      {/* Whole year + quarters, one track */}
      {monthsOnly ? null : (
        <View
          style={{
            flexDirection: 'row',
            backgroundColor: colors.surfaceSunken,
            borderRadius: radius.pill,
            padding: 3,
          }}
        >
          {chips.map((c) => {
            const on = same(c.s, span);
            return (
              <Pressable
                key={c.key}
                disabled={c.future}
                onPress={() => onApply(c.s)}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: c.future }}
                accessibilityLabel={c.key === 'y' ? `All of ${year}` : `${c.label} ${year}`}
                style={{
                  flex: c.key === 'y' ? 1.4 : 1,
                  alignItems: 'center',
                  paddingVertical: 7,
                  borderRadius: radius.pill,
                  backgroundColor: on ? colors.accent : 'transparent',
                  opacity: c.future ? 0.35 : 1,
                }}
              >
                <Text
                  variant="small"
                  color={on ? colors.inkInverse : colors.ink}
                  style={{
                    fontWeight: on ? '700' : '600',
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {c.key === 'y' ? `All ${year}` : c.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* Months */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {MONTHS.map((name, m) => {
          const s = {
            from: new Date(year, m, 1),
            to: new Date(year, m + 1, 1),
          };
          const on = same(s, span);
          const future = m >= elapsed;
          const current = year === now.getFullYear() && m === now.getMonth();
          const v = totals[m] ?? 0;
          return (
            <Pressable
              key={name}
              disabled={future}
              onPress={() => onApply(s)}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: future }}
              accessibilityLabel={`${name} ${year}${money ? (v > 0 ? `, spent ${formatMoney(v)}` : ', nothing spent') : ''}`}
              style={({ pressed }) => ({
                width: '31%',
                flexGrow: 1,
                paddingHorizontal: space.md,
                paddingTop: space.sm + 2,
                paddingBottom: money ? space.sm + 2 : space.md,
                gap: money ? 6 : 0,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: on ? colors.accent : current ? colors.accent : colors.hairline,
                backgroundColor: on ? colors.accent : pressed ? colors.surfaceSunken : colors.surface,
                opacity: future ? 0.4 : 1,
              })}
            >
              <Row align="center" justify="space-between">
                <Text
                  variant="small"
                  color={on ? colors.inkInverse : current ? colors.accentInk : colors.ink}
                  style={{ fontWeight: '700' }}
                >
                  {name}
                </Text>
                {on ? (
                  <Ionicons name="checkmark-circle" size={14} color={colors.inkInverse} />
                ) : current ? (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: colors.accent,
                    }}
                  />
                ) : null}
              </Row>
              {money ? (
                <>
                  <Text
                    variant="bodyStrong"
                    color={on ? colors.inkInverse : v > 0 ? colors.ink : colors.inkMuted}
                    style={{ fontVariant: ['tabular-nums'] }}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                  >
                    {future ? ' ' : v > 0 ? compact(v) : '—'}
                  </Text>
                  <View
                    style={{
                      height: 3,
                      borderRadius: radius.pill,
                      overflow: 'hidden',
                      backgroundColor: on ? 'rgba(255,255,255,0.3)' : colors.surfaceSunken,
                    }}
                  >
                    <View
                      style={{
                        width: `${Math.round((v / max) * 100)}%`,
                        height: '100%',
                        borderRadius: radius.pill,
                        backgroundColor: on ? colors.inkInverse : colors.danger,
                        opacity: on || m === top ? 1 : 0.45,
                      }}
                    />
                  </View>
                </>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {money ? (
        <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
          Money out with your filters · full red bar = biggest month
        </Text>
      ) : null}
    </View>
  );
}

function YearStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {label}
      </Text>
      <Text
        variant="bodyStrong"
        color={color}
        tone={color ? undefined : 'secondary'}
        style={{ fontVariant: ['tabular-nums'] }}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
    </View>
  );
}

// ── Money per day, for the sheet's figures ──────────────────────────────────

/** Money per day for the period sheet: calendar dots, month tiles, range totals. */
export interface PeriodTotals {
  /** Money out per day of a month (index 0 = the 1st). */
  day: (year: number, month: number) => number[];
  /** Money out per month of a year (12 values, Jan first). */
  monthOut: (year: number) => number[];
  /** Money in per month of a year (12 values, Jan first). */
  monthIn: (year: number) => number[];
}

const zeroDays = (y: number, m: number) => Array.from({ length: new Date(y, m + 1, 0).getDate() }, () => 0);
const zeroMonths = () => Array.from({ length: 12 }, () => 0);
const NO_TOTALS: PeriodTotals = {
  day: zeroDays,
  monthOut: zeroMonths,
  monthIn: zeroMonths,
};

/**
 * Index day figures once so every lookup the sheet makes is cheap. Give it
 * every day with money (any order, a day may repeat); `out` is spending, `in`
 * money received.
 */
export function periodTotals(days: Iterable<{ date: Date; out: number; in: number }>): PeriodTotals {
  const byMonth = new Map<string, { out: number[]; in: number }>();
  for (const d of days) {
    const y = d.date.getFullYear();
    const m = d.date.getMonth();
    const k = `${y}-${m}`;
    let month = byMonth.get(k);
    if (!month) {
      month = { out: zeroDays(y, m), in: 0 };
      byMonth.set(k, month);
    }
    month.out[d.date.getDate() - 1] += d.out;
    month.in += d.in;
  }
  return {
    day: (y, m) => byMonth.get(`${y}-${m}`)?.out ?? zeroDays(y, m),
    monthOut: (y) => Array.from({ length: 12 }, (_, m) => (byMonth.get(`${y}-${m}`)?.out ?? []).reduce((n, v) => n + v, 0)),
    monthIn: (y) => Array.from({ length: 12 }, (_, m) => byMonth.get(`${y}-${m}`)?.in ?? 0),
  };
}

// ── Month & year only ───────────────────────────────────────────────────────

/**
 * Pick one month — the Month & year tab of Choose period on its own, for
 * screens that work a month at a time (the Dashboard's plan). Future months
 * are open: a plan can be set up ahead.
 */
export function MonthPickerSheet({
  year,
  month,
  onClose,
  onPick,
}: {
  year: number;
  /** 0-based. */
  month: number;
  onClose: () => void;
  onPick: (year: number, month: number) => void;
}) {
  const span = { from: new Date(year, month, 1), to: new Date(year, month + 1, 1) };
  const now = new Date();
  return (
    <BottomSheet visible scroll onClose={onClose} title="Choose month" icon="calendar-outline">
      <MonthsTab
        span={span}
        earliest={new Date(now.getFullYear() - 2, 0, 1)}
        monthTotals={NO_TOTALS.monthOut}
        monthIncome={NO_TOTALS.monthIn}
        money={false}
        monthsOnly
        allowFuture
        onApply={(s) => onPick(s.from.getFullYear(), s.from.getMonth())}
      />
    </BottomSheet>
  );
}

// ── The one period filter ───────────────────────────────────────────────────

/**
 * THE period filter. Any screen that filters by dates uses this — the bar
 * (‹ title › + Day · Week · Month · Year) and the Choose period sheet it opens.
 *
 *   <PeriodFilter span={span} onChange={setSpan} earliest={first} totals={buildTotals} />
 *
 * `totals` is called only when the sheet opens (pass a stable useCallback);
 * leave it out and the sheet picks dates without money figures.
 */
export function PeriodFilter({
  span,
  onChange,
  earliest,
  totals,
  leading,
  trailing,
}: {
  span: DateSpan;
  onChange: (span: DateSpan) => void;
  /** Where "All time" starts. Defaults to 1 Jan two years back. */
  earliest?: Date;
  totals?: () => PeriodTotals;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const built = useMemo(() => (open && totals ? totals() : null), [open, totals]);
  return (
    <>
      <PeriodBar span={span} onChange={onChange} onOpenPicker={() => setOpen(true)} leading={leading} trailing={trailing} />
      {open ? (
        <PeriodSheet
          span={span}
          totals={built}
          earliest={earliest ?? new Date(new Date().getFullYear() - 2, 0, 1)}
          onClose={() => setOpen(false)}
          onApply={(next) => {
            // Close first; the screen's new figures render right after, so the tap never waits on them.
            setOpen(false);
            startTransition(() => onChange(next));
          }}
        />
      ) : null}
    </>
  );
}

/**
 * The same period filter as a chip, for lists where the period is one filter
 * among others and "any time" is the default (documents, logs). `span` null =
 * any time; the chip opens the same Choose period sheet, and a selected chip
 * is cleared with "Any time" in its Recent tab.
 */
export function PeriodChip({
  span,
  onChange,
  earliest,
  totals,
}: {
  span: DateSpan | null;
  onChange: (span: DateSpan | null) => void;
  earliest?: Date;
  totals?: () => PeriodTotals;
}) {
  const [open, setOpen] = useState(false);
  const built = useMemo(() => (open && totals ? totals() : null), [open, totals]);
  const now = new Date();
  const first = earliest ?? new Date(now.getFullYear() - 2, 0, 1);
  return (
    <>
      <FilterChip
        label={span ? periodTitle(span) : 'Any time'}
        icon="calendar-outline"
        selected={!!span}
        dropdown
        onPress={() => setOpen(true)}
      />
      {open ? (
        <PeriodSheet
          span={span ?? { from: at(first), to: at(now, 1) }}
          totals={built}
          earliest={first}
          onAnyTime={
            span
              ? () => {
                  setOpen(false);
                  startTransition(() => onChange(null));
                }
              : undefined
          }
          onClose={() => setOpen(false)}
          onApply={(next) => {
            setOpen(false);
            startTransition(() => onChange(next));
          }}
        />
      ) : null}
    </>
  );
}
