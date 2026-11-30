import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Glyph, Text } from '~/shared/components/ui';
import { reminderRepo } from '~/db/repositories/reminders';
import type { Reminder } from '~/db/schema';
import { miniAppById } from '~/shared/lib/miniApps';
import { useTheme } from '~/shared/theme/ThemeProvider';
import type { ReminderSpec, ReminderStatus } from '../logic/reminders';
import { ALERT_INFO, describeRepeat, formatRelative, formatWhen } from '../logic/wording';
import { toSpec } from '../services/reminderSync';

type IconName = keyof typeof Ionicons.glyphMap;

export const REMINDERS_COLOR = miniAppById('reminders')?.color ?? '#EA580C';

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

/**
 * The phone's own date and time picker (compact: two small pills that open
 * the system calendar and clock), labelled.
 */
export function DateTimeField({
  label,
  value,
  onChange,
  mode = 'datetime',
  minimumDate,
}: {
  label: string;
  value: Date;
  onChange: (d: Date) => void;
  mode?: 'datetime' | 'date' | 'time';
  minimumDate?: Date;
}) {
  const { colors, space, mode: theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 44 }}>
      <Text variant="body" tone="secondary">
        {label}
      </Text>
      <DateTimePicker
        value={value}
        mode={mode}
        display="compact"
        minuteInterval={5}
        minimumDate={minimumDate}
        themeVariant={theme}
        accentColor={colors.accent}
        onChange={(_event, date) => {
          if (date) onChange(date);
        }}
      />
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
