import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Glyph, Text } from '~/shared/components/ui';
import { reminderRepo } from '~/db/repositories/reminders';
import type { Reminder } from '~/db/schema';
import { miniAppById } from '~/shared/lib/miniApps';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { ReminderSpec, ReminderStatus } from '../logic/reminders';
import { ALERT_INFO, describeRepeat, formatClock, formatDay, formatRelative, formatWhen } from '../logic/wording';
import { toSpec } from '../services/reminderSync';

type IconName = keyof typeof Ionicons.glyphMap;

export const REMINDERS_COLOR = miniAppById('reminders')?.color ?? '#2563EB';

export interface ReminderItem {
  row: Reminder;
  spec: ReminderSpec;
}

/**
 * Every reminder, re-read when the screen gains focus, plus a clock that ticks
 * every 20 s so "in 5 min" and the sections move on without a reload.
 */
export function useReminders(): { items: ReminderItem[]; now: number; reload: () => void } {
  const [rows, setRows] = useState<Reminder[]>(() => reminderRepo.all());
  const [now, setNow] = useState(() => Date.now());
  const reload = useCallback(() => {
    setRows(reminderRepo.all());
    setNow(Date.now());
  }, []);
  useFocusEffect(reload);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  const items = useMemo(() => rows.map((row) => ({ row, spec: toSpec(row) })), [rows]);
  return { items, now, reload };
}

/** A pill to pick one of several, or toggle one of many. */
export function Chip({
  label,
  selected,
  onPress,
  icon,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconName;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        backgroundColor: selected ? colors.accentSoft : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.hairlineStrong,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {icon ? <Ionicons name={icon} size={15} color={selected ? colors.accentInk : colors.inkSecondary} /> : null}
      <Text variant="small" color={selected ? colors.accentInk : colors.ink} style={{ fontWeight: selected ? '800' : '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ChipRow({ children }: { children: React.ReactNode }) {
  const { space } = useTheme();
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>;
}

/** Big tappable cards for a choice that needs a line of explanation each. */
export function OptionCards<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { id: T; label: string; line: string; icon: IconName; note?: string | null }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${o.label}. ${o.line}`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              padding: space.md,
              borderRadius: radius.md,
              backgroundColor: on ? colors.accentSoft : colors.surfaceSunken,
              borderWidth: on ? 2 : 1,
              borderColor: on ? colors.accent : 'transparent',
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Ionicons name={o.icon} size={22} color={on ? colors.accentInk : colors.inkSecondary} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" color={on ? colors.accentInk : colors.ink}>
                {o.label}
              </Text>
              <Text variant="caption" tone="secondary">
                {o.line}
              </Text>
              {o.note ? (
                <Text variant="caption" color={colors.pending} style={{ fontWeight: '700' }}>
                  {o.note}
                </Text>
              ) : null}
            </View>
            <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.accent : colors.inkMuted} />
          </Pressable>
        );
      })}
    </View>
  );
}

type PickerPart = 'date' | 'time';
type OpenPicker = { row: 'start' | 'end'; part: PickerPart } | null;

/** A grey pill holding a date or a time, like the iOS Calendar event editor. */
function PickerPill({
  label,
  active,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: active }}
      hitSlop={4}
      style={({ pressed }) => ({
        paddingHorizontal: space.md,
        paddingVertical: 7,
        borderRadius: radius.sm,
        backgroundColor: active ? colors.accentSoft : colors.surfaceSunken,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text variant="body" color={active ? colors.accentInk : colors.ink} style={{ fontVariant: ['tabular-nums'], fontWeight: active ? '700' : '500' }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** "1 h", "45 min", "1 h 30 min", "2 days". */
function describeLength(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const days = Math.round(min / (24 * 60));
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * Starts and Ends, each a date pill and a time pill — tap one and the calendar
 * or the clock opens right under it (iOS Calendar style). Ends is optional:
 * "None" until tapped, and the small cross takes it away again.
 */
export function StartEndPicker({
  start,
  end,
  onChangeStart,
  onChangeEnd,
}: {
  start: Date;
  end: Date | null;
  onChangeStart: (d: Date) => void;
  onChangeEnd: (d: Date | null) => void;
}) {
  const { colors, space, mode: theme } = useTheme();
  const [open, setOpen] = useState<OpenPicker>(null);
  const now = Date.now();
  const ios = Platform.OS === 'ios';

  const toggle = (row: 'start' | 'end', part: PickerPart) =>
    setOpen((o) => (o && o.row === row && o.part === part ? null : { row, part }));

  /** Keep the clock when the day changes and the day when the clock changes. */
  const merge = (base: Date, picked: Date, part: PickerPart) => {
    const d = new Date(base);
    if (part === 'date') d.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate());
    else d.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
    return d;
  };

  const apply = (row: 'start' | 'end', part: PickerPart, picked: Date) => {
    if (row === 'start') {
      const next = merge(start, picked, part);
      onChangeStart(next);
      // Moving the start carries the end along, the same length after it.
      if (end) {
        const length = end.getTime() - start.getTime();
        onChangeEnd(new Date(next.getTime() + (length > 0 ? length : 60 * 60_000)));
      }
    } else if (end) {
      onChangeEnd(merge(end, picked, part));
    }
  };

  const picker = (row: 'start' | 'end') => {
    if (!open || open.row !== row) return null;
    const value = row === 'start' ? start : end;
    if (!value) return null;
    const { part } = open;
    return (
      <View style={{ alignItems: ios && part === 'time' ? 'center' : 'stretch', paddingTop: space.xs }}>
        <DateTimePicker
          value={value}
          mode={part}
          display={ios ? (part === 'date' ? 'inline' : 'spinner') : 'default'}
          minuteInterval={5}
          minimumDate={row === 'end' && part === 'date' ? start : undefined}
          themeVariant={theme}
          accentColor={colors.accent}
          onChange={(event, date) => {
            // Android shows a dialog: it closes itself, so drop the open state.
            if (!ios) setOpen(null);
            if (event.type === 'dismissed' || !date) return;
            apply(row, part, date);
          }}
        />
      </View>
    );
  };

  const rowStyle = { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: space.md, minHeight: 48 };
  const endBeforeStart = end != null && end.getTime() <= start.getTime();

  return (
    <View>
      <View style={rowStyle}>
        <Text variant="body">Starts</Text>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <PickerPill
            label={formatDay(start.getTime(), now)}
            active={open?.row === 'start' && open.part === 'date'}
            onPress={() => toggle('start', 'date')}
            accessibilityLabel={`Start date, ${formatDay(start.getTime(), now)}`}
          />
          <PickerPill
            label={formatClock(start.getTime())}
            active={open?.row === 'start' && open.part === 'time'}
            onPress={() => toggle('start', 'time')}
            accessibilityLabel={`Start time, ${formatClock(start.getTime())}`}
          />
        </View>
      </View>
      {picker('start')}

      <View style={{ height: 1, backgroundColor: colors.hairline, marginVertical: space.xs }} />

      <View style={rowStyle}>
        <View style={{ gap: 2 }}>
          <Text variant="body">Ends</Text>
          {end && !endBeforeStart ? (
            <Text variant="caption" tone="secondary">
              {describeLength(end.getTime() - start.getTime())}
            </Text>
          ) : null}
        </View>
        {end ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <PickerPill
              label={formatDay(end.getTime(), now)}
              active={open?.row === 'end' && open.part === 'date'}
              onPress={() => toggle('end', 'date')}
              accessibilityLabel={`End date, ${formatDay(end.getTime(), now)}`}
            />
            <PickerPill
              label={formatClock(end.getTime())}
              active={open?.row === 'end' && open.part === 'time'}
              onPress={() => toggle('end', 'time')}
              accessibilityLabel={`End time, ${formatClock(end.getTime())}`}
            />
            <Pressable
              onPress={() => {
                onChangeEnd(null);
                if (open?.row === 'end') setOpen(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="Remove end time"
              hitSlop={8}
            >
              <Ionicons name="close-circle" size={20} color={colors.inkMuted} />
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => {
              onChangeEnd(new Date(start.getTime() + 60 * 60_000));
              setOpen({ row: 'end', part: 'time' });
            }}
            accessibilityRole="button"
            accessibilityLabel="Add an end time"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed ? 0.6 : 1 })}
          >
            <Text variant="body" tone="secondary">
              None
            </Text>
            <Ionicons name="add-circle" size={20} color={colors.accent} />
          </Pressable>
        )}
      </View>
      {picker('end')}
      {endBeforeStart ? (
        <Text variant="caption" color={colors.danger} style={{ fontWeight: '700' }}>
          Ends before it starts
        </Text>
      ) : null}
    </View>
  );
}

export const ALERT_ICON: Record<string, IconName> = {
  alarm: 'alarm-outline',
  nag: 'repeat-outline',
  gentle: 'notifications-outline',
};

/** One reminder in a list: icon by alert style, when, how it repeats, how soon. */
export function ReminderRow({
  item,
  status,
  now,
  onPress,
  onLongPress,
  trailing,
}: {
  item: ReminderItem;
  status: ReminderStatus;
  now: number;
  onPress: () => void;
  onLongPress?: () => void;
  trailing?: React.ReactNode;
}) {
  const { colors, space } = useTheme();
  const occ = 'occ' in status ? status.occ : null;
  const urgent = status.kind === 'now' || status.kind === 'missed';
  const when = occ ? formatWhen(occ, now) : 'Finished';
  const repeat = describeRepeat(item.spec);
  const sub = [when, item.spec.repeat !== 'none' || item.spec.everyMin ? repeat : null].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.spec.title}. ${sub}. ${ALERT_INFO[item.spec.alert].label}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Glyph
        icon={status.kind === 'done' ? 'checkmark-circle' : ALERT_ICON[item.spec.alert]}
        color={status.kind === 'done' ? colors.completed : urgent ? colors.danger : REMINDERS_COLOR}
        filled={status.kind === 'now'}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" numberOfLines={2} style={status.kind === 'done' ? { color: colors.inkSecondary } : undefined}>
          {item.spec.title}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={2}>
          {sub}
        </Text>
        {status.kind === 'missed' ? (
          <Text variant="caption" color={colors.danger} style={{ fontWeight: '700' }}>
            {status.count > 1 ? `Missed ${status.count} times` : 'Missed'}
          </Text>
        ) : null}
      </View>
      {trailing ??
        (occ && status.kind === 'upcoming' ? (
          <Text variant="caption" tone="secondary" style={{ fontWeight: '700' }}>
            {formatRelative(occ.at, now)}
          </Text>
        ) : (
          <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
        ))}
    </Pressable>
  );
}
