import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { cycleRepo } from '~/db/repositories/cycle';
import { settingsRepo } from '~/db/repositories/settings';
import type { CycleLog, CyclePeriod, CycleProfile } from '~/db/schema';
import { Label, Surface, Text } from '~/shared/components/ui';
import { readableOn, shadeHex, washFor, type ThemeColors } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { addDays, buildCycleModel, dayNumber, fromIso, toIso, type CycleModel, type DayInfo, type Goal } from '../logic/cycle';
import { CYCLE_CONSENT_SETTING, hasCycleConsent } from '../logic/research';

type IconName = keyof typeof Ionicons.glyphMap;

/** Category colours from the design system; never text without `readableOn`. */
export const CYCLE_COLOR = '#C026D3'; // fuchsia — the add-on, and the fertile window
export const PERIOD_COLOR = '#E11D48'; // rose
export const OVULATION_COLOR = '#9333EA'; // purple

// ─── Data ─────────────────────────────────────────────────────────────────────

export interface CycleData {
  consented: boolean;
  profile: CycleProfile | null;
  periods: CyclePeriod[];
  logs: CycleLog[];
  model: CycleModel | null;
  today: string;
  reload: () => void;
}

export function useCycleData(): CycleData {
  const [state, setState] = useState<{ consented: boolean; profile: CycleProfile | null; periods: CyclePeriod[]; logs: CycleLog[] }>({
    consented: false,
    profile: null,
    periods: [],
    logs: [],
  });
  const reload = useCallback(() => {
    try {
      const profile = cycleRepo.profile() ?? null;
      setState({
        consented: hasCycleConsent(settingsRepo.get(CYCLE_CONSENT_SETTING)),
        profile,
        periods: profile ? cycleRepo.periods(profile.id) : [],
        logs: profile ? cycleRepo.logs(profile.id) : [],
      });
    } catch {
      // Tables are created at launch; a failed read shows as empty, not a crash.
    }
  }, []);
  useFocusEffect(reload);

  const today = toIso(new Date());
  const model = useMemo(() => {
    if (!state.profile) return null;
    return buildCycleModel({
      periods: state.periods,
      logs: state.logs,
      settings: { cycleLength: state.profile.cycleLength, periodLength: state.profile.periodLength },
      today,
    });
  }, [state, today]);

  return { ...state, model, today, reload };
}

// ─── How a day looks ──────────────────────────────────────────────────────────

export interface DayVisual {
  bg: string;
  ink: string;
  border: string | null;
  dashed: boolean;
  icon: IconName | null;
}

export function dayVisual(info: DayInfo, goal: Goal, colors: ThemeColors, mode: 'light' | 'dark'): DayVisual {
  const wash = (c: string) => washFor(c, mode);
  const mid = (c: string) => shadeHex(c, mode === 'dark' ? -0.35 : 0.5);
  if (info.phase === 'period') return { bg: PERIOD_COLOR, ink: '#FFFFFF', border: null, dashed: false, icon: null };
  if (info.phase === 'predicted-period') {
    const bg = wash(PERIOD_COLOR);
    return { bg, ink: readableOn(PERIOD_COLOR, bg), border: PERIOD_COLOR, dashed: true, icon: null };
  }
  if (info.ovulation) return { bg: OVULATION_COLOR, ink: '#FFFFFF', border: null, dashed: false, icon: 'flower' };
  if (info.level === 'peak') return { bg: CYCLE_COLOR, ink: '#FFFFFF', border: null, dashed: false, icon: null };
  if (info.level === 'high') {
    const bg = mid(CYCLE_COLOR);
    return { bg, ink: readableOn(colors.ink, bg), border: null, dashed: false, icon: null };
  }
  if (info.level === 'medium' || (goal === 'avoid' && info.caution)) {
    const bg = wash(CYCLE_COLOR);
    return { bg, ink: readableOn(CYCLE_COLOR, bg), border: goal === 'avoid' ? CYCLE_COLOR : null, dashed: true, icon: null };
  }
  return { bg: 'transparent', ink: colors.ink, border: null, dashed: false, icon: null };
}

// ─── The ring ─────────────────────────────────────────────────────────────────

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const p = (a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x1, y1] = p(from);
  const [x2, y2] = p(to);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${x2} ${y2}`;
}

/**
 * The current cycle as a ring of days, starting at the top: period in rose,
 * the fertile window in fuchsia, ovulation in purple, today as a bead.
 */
export function CycleRing({ model, goal, size = 232, children }: { model: CycleModel; goal: Goal; size?: number; children?: React.ReactNode }) {
  const { colors, mode } = useTheme();
  const c = model.current;
  if (!c) return null;
  const length = Math.max(c.length, model.today.cycleDay ?? 1);
  const stroke = 16;
  const r = size / 2 - stroke;
  const cx = size / 2;
  const gap = length > 40 ? 0.012 : 0.022;
  const step = (2 * Math.PI) / length;
  const todayIndex = (model.today.cycleDay ?? 1) - 1;
  const bead = todayIndex * step + step / 2;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        {Array.from({ length }, (_, i) => {
          const info = model.info(addDays(c.start, i));
          const v = dayVisual(info, goal, colors, mode);
          const color = v.bg === 'transparent' ? colors.surfaceSunken : v.bg;
          return (
            <Path
              key={i}
              d={arc(cx, cx, r, i * step + gap, (i + 1) * step - gap)}
              stroke={color}
              strokeWidth={i === todayIndex ? stroke + 6 : stroke}
              strokeLinecap="round"
              fill="none"
              opacity={i < todayIndex ? 0.55 : 1}
            />
          );
        })}
        <Circle
          cx={cx + r * Math.sin(bead)}
          cy={cx - r * Math.cos(bead)}
          r={stroke / 2 + 5}
          fill={colors.surface}
          stroke={colors.ink}
          strokeWidth={3}
        />
      </Svg>
      <View style={{ alignItems: 'center', maxWidth: size - stroke * 4 }}>{children}</View>
    </View>
  );
}

// ─── The calendar ─────────────────────────────────────────────────────────────

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function CycleCalendar({
  model,
  goal,
  today,
  loggedDays,
  onDay,
}: {
  model: CycleModel;
  goal: Goal;
  today: string;
  /** Days with notes, shown as a small dot. */
  loggedDays: ReadonlySet<string>;
  onDay: (day: string) => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const [offset, setOffset] = useState(0);
  const base = fromIso(today);
  const first = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = first.getDay();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => toIso(new Date(first.getFullYear(), first.getMonth(), i + 1))),
  ];
  while (cells.length % 7) cells.push(null);
  const t = dayNumber(today);

  return (
    <Surface>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.md }}>
        <NavButton icon="chevron-back" label="Previous month" onPress={() => setOffset((o) => Math.max(-12, o - 1))} />
        <Pressable onPress={() => setOffset(0)} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel="Back to this month">
          <Text variant="heading" style={{ textAlign: 'center' }}>
            {`${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`}
          </Text>
        </Pressable>
        <NavButton icon="chevron-forward" label="Next month" onPress={() => setOffset((o) => Math.min(6, o + 1))} />
      </View>
      <View style={{ flexDirection: 'row' }}>
        {WEEKDAYS.map((d, i) => (
          <Text key={i} variant="label" tone="muted" style={{ flex: 1, textAlign: 'center' }}>
            {d}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.xs }}>
        {cells.map((day, i) => {
          if (!day) return <View key={i} style={{ width: `${100 / 7}%`, height: 46 }} />;
          const info = model.info(day);
          const v = dayVisual(info, goal, colors, mode);
          const isToday = day === today;
          const future = dayNumber(day) > t;
          return (
            <Pressable
              key={day}
              onPress={() => onDay(day)}
              accessibilityRole="button"
              accessibilityLabel={`${day}, ${info.phase.replace('-', ' ')}, ${info.level} chance`}
              style={{ width: `${100 / 7}%`, height: 46, alignItems: 'center', justifyContent: 'center' }}
            >
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: radius.pill,
                  backgroundColor: v.bg,
                  borderWidth: isToday ? 2 : v.border ? 1.5 : 0,
                  borderStyle: v.dashed && !isToday ? 'dashed' : 'solid',
                  borderColor: isToday ? colors.ink : (v.border ?? 'transparent'),
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: future && v.bg === 'transparent' ? 0.85 : 1,
                }}
              >
                {v.icon ? (
                  <Ionicons name={v.icon} size={15} color={v.ink} />
                ) : (
                  <Text variant="small" color={v.ink} style={{ fontWeight: isToday ? '800' : '600', fontVariant: ['tabular-nums'] }}>
                    {Number(day.slice(8))}
                  </Text>
                )}
              </View>
              {loggedDays.has(day) ? (
                <View style={{ position: 'absolute', bottom: 1, width: 5, height: 5, borderRadius: 3, backgroundColor: colors.inkSecondary }} />
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <Legend goal={goal} />
    </Surface>
  );
}

function NavButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Ionicons name={icon} size={18} color={colors.inkSecondary} />
    </Pressable>
  );
}

export function Legend({ goal }: { goal: Goal }) {
  const { colors, mode, space } = useTheme();
  const items: { label: string; bg: string; border?: string; icon?: IconName }[] = [
    { label: 'Period', bg: PERIOD_COLOR },
    { label: 'Expected', bg: washFor(PERIOD_COLOR, mode), border: PERIOD_COLOR },
    { label: goal === 'avoid' ? 'Take care' : 'Fertile', bg: washFor(CYCLE_COLOR, mode), border: goal === 'avoid' ? CYCLE_COLOR : undefined },
    { label: goal === 'conceive' ? 'Best days' : 'Peak', bg: CYCLE_COLOR },
    { label: 'Ovulation', bg: OVULATION_COLOR, icon: 'flower' },
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.md, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.hairline }}>
      {items.map((it) => (
        <View key={it.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 14,
              height: 14,
              borderRadius: 7,
              backgroundColor: it.bg,
              borderWidth: it.border ? 1 : 0,
              borderStyle: 'dashed',
              borderColor: it.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {it.icon ? <Ionicons name={it.icon} size={9} color="#FFFFFF" /> : null}
          </View>
          <Text variant="caption" tone="secondary">
            {it.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

// ─── Small blocks ─────────────────────────────────────────────────────────────

/** A tinted tile with a label, a big line and a caption — "BEST DAYS · 12–14 Dec". */
export function InfoTile({ icon, label, value, caption, color }: { icon: IconName; label: string; value: string; caption?: string; color: string }) {
  const { colors, mode, radius, space } = useTheme();
  const wash = washFor(color, mode);
  const ink = readableOn(color, wash);
  return (
    <View
      style={{
        flex: 1,
        gap: space.xs,
        padding: space.md,
        borderRadius: radius.lg,
        backgroundColor: wash,
        borderWidth: 1,
        borderColor: colors.hairline,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons name={icon} size={14} color={ink} />
        <Text variant="label" color={ink}>
          {label.toUpperCase()}
        </Text>
      </View>
      <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
      {caption ? (
        <Text variant="caption" tone="secondary">
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/** Wrapping chips for a single choice (or a set, with `multi`). */
export function ChipSet<K extends string>({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: readonly { key: K; label: string; icon?: IconName }[];
  selected: ReadonlySet<K>;
  onToggle: (key: K) => void;
}) {
  const { colors, mode, radius, space } = useTheme();
  const wash = washFor(CYCLE_COLOR, mode);
  const ink = readableOn(CYCLE_COLOR, wash);
  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {options.map((o) => {
          const on = selected.has(o.key);
          return (
            <Pressable
              key={o.key}
              onPress={() => onToggle(o.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={o.label}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
                borderRadius: radius.pill,
                backgroundColor: on ? wash : pressed ? colors.surfaceSunken : colors.surface,
                borderWidth: on ? 1.5 : 1,
                borderColor: on ? CYCLE_COLOR : colors.hairlineStrong,
              })}
            >
              {on ? <Ionicons name="checkmark" size={14} color={ink} /> : o.icon ? <Ionicons name={o.icon} size={14} color={colors.inkSecondary} /> : null}
              <Text variant="small" color={on ? ink : colors.ink} style={{ fontWeight: on ? '700' : '600' }}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A soft, flowery mark for the welcome and consent screens. */
export function Bloom({ size = 88 }: { size?: number }) {
  const { mode } = useTheme();
  const petals = [PERIOD_COLOR, CYCLE_COLOR, OVULATION_COLOR, CYCLE_COLOR, PERIOD_COLOR, OVULATION_COLOR];
  const r = size / 2;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        {petals.map((c, i) => {
          const a = (i / petals.length) * 2 * Math.PI;
          return <Circle key={i} cx={r + (r / 2.3) * Math.sin(a)} cy={r - (r / 2.3) * Math.cos(a)} r={r / 2.6} fill={washFor(c, mode)} stroke={c} strokeWidth={1.5} opacity={0.95} />;
        })}
        <Circle cx={r} cy={r} r={r / 4} fill={CYCLE_COLOR} />
      </Svg>
    </View>
  );
}
