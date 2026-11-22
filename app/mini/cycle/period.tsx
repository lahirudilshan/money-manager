import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { BottomSheet, Label, Surface, Text } from '~/shared/components/ui';
import { cycleRepo } from '~/db/repositories/cycle';
import { readableOn } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { DayPicker } from '~/features/cycle/components/CycleCalendar';
import { IconBubble, PinkButton, SoftButton } from '~/features/cycle/components/CycleParts';
import { useCyclePalette } from '~/features/cycle/components/cycleVisual';
import { dayNumber, daysBetween, toIso } from '~/features/cycle/logic/cycle';
import { checkPeriod } from '~/features/cycle/logic/periodEntry';
import { short } from '~/features/cycle/logic/reminders';
import { resyncCycleReminders } from '~/features/cycle/services/cycleReminders';

/**
 * Log a period by tapping its days: the first, and the last once it is over.
 * With `list=1` it is every logged period, each with edit and delete.
 */
export default function PeriodSheet() {
  const router = useRouter();
  const { colors, space } = useTheme();
  const palette = useCyclePalette();
  const params = useLocalSearchParams<{ id?: string; end?: string; start?: string; endDay?: string; list?: string }>();
  const profile = cycleRepo.profile();
  const [version, setVersion] = useState(0);
  const periods = useMemo(() => (profile ? cycleRepo.periods(profile.id) : []), [profile?.id, version]);
  const today = toIso(new Date());

  const [showList, setShowList] = useState(params.list === '1');
  const [editingId, setEditingId] = useState<string | null>(params.id ?? null);
  const editing = periods.find((p) => p.id === editingId);
  const [start, setStart] = useState<string | null>(() => editing?.startsOn ?? params.start ?? null);
  const [end, setEnd] = useState<string | null>(() => editing?.endsOn ?? params.endDay ?? null);
  const [picking, setPicking] = useState<'start' | 'end'>(params.end === '1' ? 'end' : 'start');

  if (!profile) return null;

  const error = start ? checkPeriod({ startsOn: start, endsOn: end }, periods, editing?.id ?? null, today) : null;
  const canSave = Boolean(start) && !error && (params.end !== '1' || !editing || Boolean(end));

  function open(id: string | null) {
    const p = periods.find((x) => x.id === id);
    setEditingId(p?.id ?? null);
    setStart(p?.startsOn ?? null);
    setEnd(p?.endsOn ?? null);
    setPicking('start');
    setShowList(false);
  }

  function pick(day: string) {
    if (picking === 'end' && start) {
      // Tapping the chosen last day again clears it: the period is still going.
      setEnd(end === day ? null : day);
      return;
    }
    setStart(day);
    if (end && dayNumber(end) < dayNumber(day)) setEnd(null);
  }

  function save() {
    if (!profile || !start || !canSave) return;
    if (editing) cycleRepo.updatePeriod(editing.id, { startsOn: start, endsOn: end });
    else cycleRepo.addPeriod(profile.id, start, end);
    void resyncCycleReminders();
    router.back();
  }

  function remove(id: string, startsOn: string) {
    Alert.alert(`Delete the period from ${short(startsOn)}?`, 'The dates ahead are worked out again without it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          cycleRepo.removePeriod(id);
          setVersion((v) => v + 1);
          void resyncCycleReminders();
        },
      },
    ]);
  }

  if (showList) {
    const ordered = [...periods].sort((a, b) => dayNumber(a.startsOn) - dayNumber(b.startsOn));
    return (
      <BottomSheet
        key="list"
        visible
        asRoute
        scroll
        onClose={() => router.back()}
        title="All periods"
        icon="list-outline"
        iconColor={palette.tile}
        footer={<PinkButton label="Add a period" icon="add" onPress={() => open(null)} />}
      >
        {ordered.length === 0 ? (
          <Text variant="body" tone="secondary">
            No periods logged yet.
          </Text>
        ) : (
          <View style={{ gap: space.sm }}>
            <Label>{`LOGGED · ${ordered.length}`}</Label>
            <Surface padded={false} style={{ overflow: 'hidden' }}>
              {[...ordered].reverse().map((p, i) => {
                const next = ordered[ordered.length - i];
                const cycle = next ? daysBetween(p.startsOn, next.startsOn) : null;
                const days = p.endsOn ? daysBetween(p.startsOn, p.endsOn) + 1 : null;
                const when = `${short(p.startsOn)} ${p.startsOn.slice(0, 4)}`;
                return (
                  <View
                    key={p.id}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.hairline }}
                  >
                    <IconBubble icon="water" tone="period" size={36} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text variant="bodyStrong">{when}</Text>
                      <Text variant="caption" tone="secondary">
                        {days ? `Bled for ${days} ${days === 1 ? 'day' : 'days'}` : 'Last day not logged'}
                      </Text>
                      <Text variant="caption" tone="secondary">
                        {cycle === null
                          ? 'This cycle'
                          : `${cycle}-day cycle${cycle > 45 ? ' · is a period missing?' : cycle < 15 ? ' · very close, is this spotting?' : ''}`}
                      </Text>
                    </View>
                    <RowButton icon="create-outline" label={`Edit the period from ${when}`} onPress={() => open(p.id)} />
                    <RowButton icon="trash-outline" label={`Delete the period from ${when}`} danger onPress={() => remove(p.id, p.startsOn)} />
                  </View>
                );
              })}
            </Surface>
          </View>
        )}
        <SoftButton label="Paste past periods as text" icon="clipboard-outline" onPress={() => router.replace('/mini/cycle/setup?history=1&paste=1')} />
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      key="form"
      visible
      asRoute
      scroll
      onClose={() => router.back()}
      title={editing ? (params.end === '1' ? 'Period ended' : 'Edit period') : 'Log a period'}
      icon="water-outline"
      iconColor={palette.tile}
      footer={<PinkButton label="Save period" icon="checkmark" disabled={!canSave} onPress={save} />}
    >
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <DateChoice label="First day" value={start} empty="Tap a day" active={picking === 'start'} onPress={() => setPicking('start')} />
        <DateChoice
          label="Last day"
          value={end}
          empty={params.end === '1' ? 'Tap a day' : 'Still going'}
          active={picking === 'end'}
          disabled={!start}
          onPress={() => setPicking('end')}
        />
      </View>

      <Text variant="bodyStrong" style={{ textAlign: 'center' }}>
        {picking === 'start' ? 'Tap the day bleeding started' : 'Tap the last day of bleeding'}
      </Text>

      {start ? null : <SoftButton label="It started today" icon="today-outline" onPress={() => setStart(today)} />}
      {start || editing ? null : (
        <SoftButton label="Paste history as text" icon="clipboard-outline" onPress={() => router.replace('/mini/cycle/setup?history=1&paste=1')} />
      )}

      {error ? (
        <Text variant="small" color={readableOn(colors.danger, colors.canvas)} style={{ fontWeight: '700' }}>
          {error}
        </Text>
      ) : null}

      <DayPicker
        today={today}
        selected={new Set([start, end].filter((d): d is string => d !== null))}
        range={start && end && !error ? { from: start, to: end } : undefined}
        onPick={pick}
      />

      <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
        Light spotting before the flow starts does not count as the first day.
      </Text>

      {periods.length ? <SoftButton label="See all periods" icon="list-outline" onPress={() => setShowList(true)} /> : null}
    </BottomSheet>
  );
}

function DateChoice({
  label,
  value,
  empty,
  active,
  disabled,
  onPress,
}: {
  label: string;
  value: string | null;
  empty: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const { blush: wash, onBlush: ink } = useCyclePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled: Boolean(disabled) }}
      accessibilityLabel={`${label}, ${value ? short(value) : empty}`}
      style={{
        flex: 1,
        gap: 2,
        padding: space.md,
        borderRadius: radius.lg,
        borderWidth: active ? 2 : 1,
        borderColor: active ? ink : colors.hairline,
        backgroundColor: active ? wash : colors.surface,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text variant="caption" color={active ? ink : colors.inkSecondary}>
        {label}
      </Text>
      <Text variant="heading">{value ? short(value) : empty}</Text>
    </Pressable>
  );
}

function RowButton({ icon, label, danger, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; danger?: boolean; onPress: () => void }) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 40,
        height: 44,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Ionicons name={icon} size={19} color={danger ? colors.danger : colors.inkSecondary} />
    </Pressable>
  );
}
