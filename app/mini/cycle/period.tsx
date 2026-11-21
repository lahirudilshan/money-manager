import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { BottomSheet, Button, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { cycleRepo } from '~/db/repositories/cycle';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { PERIOD_COLOR } from '~/features/cycle/components/CycleParts';
import { daysBetween, fromIso, sortedPeriods, toIso } from '~/features/cycle/logic/cycle';
import { short } from '~/features/cycle/logic/reminders';
import { resyncCycleReminders } from '~/features/cycle/services/cycleReminders';

/**
 * Log a period: when it started and, once known, when it ended. Below the
 * form, every logged period with its cycle length — tap one to correct it.
 */
export default function PeriodSheet() {
  const router = useRouter();
  const { colors, mode, radius, space } = useTheme();
  const params = useLocalSearchParams<{ id?: string; end?: string; start?: string; list?: string }>();
  const profile = cycleRepo.profile();
  const [version, setVersion] = useState(0);
  const periods = useMemo(() => (profile ? cycleRepo.periods(profile.id) : []), [profile?.id, version]);
  const [editingId, setEditingId] = useState<string | null>(params.id ?? null);
  const editing = periods.find((p) => p.id === editingId);

  const [start, setStart] = useState(editing ? fromIso(editing.startsOn) : params.start ? fromIso(params.start) : new Date());
  const [ended, setEnded] = useState(Boolean(editing?.endsOn) || params.end === '1');
  const [end, setEnd] = useState(editing?.endsOn ? fromIso(editing.endsOn) : new Date());

  if (!profile) return null;
  const startIso = toIso(start);
  const endIso = toIso(end);
  const endError = ended && daysBetween(startIso, endIso) < 0 ? 'The end is before the start' : ended && daysBetween(startIso, endIso) > 14 ? 'A period longer than 14 days — check the dates' : null;
  const duplicate = !editing && periods.some((p) => p.startsOn === startIso);

  function pick(id: string) {
    const p = periods.find((x) => x.id === id);
    if (!p) return;
    setEditingId(id);
    setStart(fromIso(p.startsOn));
    setEnded(Boolean(p.endsOn));
    setEnd(p.endsOn ? fromIso(p.endsOn) : new Date());
  }

  function save() {
    if (!profile || (endError && daysBetween(startIso, endIso) < 0) || duplicate) return;
    if (editing) cycleRepo.updatePeriod(editing.id, { startsOn: startIso, endsOn: ended ? endIso : null });
    else cycleRepo.addPeriod(profile.id, startIso, ended ? endIso : null);
    void resyncCycleReminders();
    router.back();
  }

  function remove(id: string, label: string) {
    Alert.alert(`Delete the period from ${label}?`, 'Predictions are worked out again without it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          cycleRepo.removePeriod(id);
          if (editingId === id) setEditingId(null);
          setVersion((v) => v + 1);
          void resyncCycleReminders();
        },
      },
    ]);
  }

  const sorted = sortedPeriods(periods).map((p) => periods.find((x) => x.startsOn === p.startsOn)!);
  const history = [...sorted].reverse();
  const wash = washFor(PERIOD_COLOR, mode);
  const ink = readableOn(PERIOD_COLOR, wash);

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={() => router.back()}
      title={editing ? 'Edit period' : 'Log a period'}
      icon="water-outline"
      iconColor={PERIOD_COLOR}
      footer={<GradientButton label="Save period" icon="checkmark" disabled={duplicate || Boolean(endError && daysBetween(startIso, endIso) < 0)} onPress={save} />}
    >
      <View style={{ gap: space.sm }}>
        <DatePickerField label="First day" value={start} onChange={setStart} />
        {duplicate ? (
          <Text variant="caption" color={colors.danger}>
            A period starting on this day is already logged.
          </Text>
        ) : null}
        <Surface padded={false}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: space.md, gap: space.md }}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">It has ended</Text>
              <Text variant="caption" tone="secondary">
                Optional — helps learn the usual period length
              </Text>
            </View>
            <Switch value={ended} onValueChange={setEnded} trackColor={{ true: PERIOD_COLOR, false: colors.surfaceSunken }} accessibilityLabel="It has ended" />
          </View>
        </Surface>
        {ended ? <DatePickerField label="Last day" value={end} onChange={setEnd} /> : null}
        {endError ? (
          <Text variant="caption" color={colors.danger}>
            {endError}
          </Text>
        ) : null}
      </View>

      {history.length ? (
        <View style={{ gap: space.sm }}>
          <Label>{`LOGGED PERIODS · ${history.length}`}</Label>
          <Surface padded={false} style={{ overflow: 'hidden' }}>
            {history.map((p, i) => {
              const next = sorted[sorted.indexOf(p) + 1];
              const cycle = next ? daysBetween(p.startsOn, next.startsOn) : null;
              const days = p.endsOn ? daysBetween(p.startsOn, p.endsOn) + 1 : null;
              const on = p.id === editingId;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => pick(p.id)}
                  onLongPress={() => remove(p.id, short(p.startsOn))}
                  accessibilityRole="button"
                  accessibilityLabel={`Period from ${short(p.startsOn)}. Tap to edit, long press to delete.`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    padding: space.md,
                    borderTopWidth: i ? 1 : 0,
                    borderTopColor: colors.hairline,
                    backgroundColor: on ? wash : pressed ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="water" size={16} color={ink} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyStrong">{`${short(p.startsOn)} ${p.startsOn.slice(0, 4)}`}</Text>
                    <Text variant="caption" tone="secondary">
                      {days ? `${days} days` : 'End not logged'}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text variant="figure" style={{ fontVariant: ['tabular-nums'] }}>
                      {cycle ? `${cycle} d` : 'Current'}
                    </Text>
                    <Text variant="caption" tone="muted">
                      cycle
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </Surface>
          <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
            Tap to edit. Long press to delete.
          </Text>
        </View>
      ) : null}

      {/* Earlier periods in bulk — typed, or read by AI from a screenshot or
          notes — live in settings, beside the lengths they fill in. */}
      {editing ? null : (
        <Button
          label="Add earlier periods"
          icon="time-outline"
          variant="ghost"
          size="sm"
          onPress={() => router.replace('/mini/cycle/setup')}
        />
      )}
    </BottomSheet>
  );
}
