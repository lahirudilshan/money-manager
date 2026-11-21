import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { BottomSheet, Button, GradientButton, Label, Segmented, Surface, Text } from '~/shared/components/ui';
import { Field } from '~/shared/components/forms';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { cycleRepo } from '~/db/repositories/cycle';
import { requestNotificationPermission } from '~/shared/lib/notifications';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { CYCLE_COLOR } from '~/features/cycle/components/CycleParts';
import { PastPeriodsEditor } from '~/features/cycle/components/PastPeriodsEditor';
import { cleanPastPeriods, summariseHistory, type PastPeriod } from '~/features/cycle/logic/history';
import { toIso, type Goal } from '~/features/cycle/logic/cycle';
import { GOALS, type Relation } from '~/features/cycle/logic/wording';
import { resyncCycleReminders } from '~/features/cycle/services/cycleReminders';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Who is tracked, what for, and the typical numbers used until real periods
 * are logged. The first time, it also asks when the last period started — the
 * one date every prediction needs.
 *
 * Earlier periods are optional: typed, or read by AI from a screenshot or
 * notes. As soon as they teach something, the usual lengths below fill
 * themselves in from them (until the user sets a length by hand).
 */
export default function CycleSetup() {
  const router = useRouter();
  const { colors, space } = useTheme();
  const existing = cycleRepo.profile();
  const logged = useMemo(() => (existing ? cycleRepo.periods(existing.id) : []), [existing?.id]);
  const hasPeriods = logged.length > 0;

  const [relation, setRelation] = useState<Relation>((existing?.relation as Relation) ?? 'partner');
  const [name, setName] = useState(existing?.name ?? '');
  const [goal, setGoal] = useState<Goal>((existing?.goal as Goal) ?? 'conceive');
  const [cycleLength, setCycleLength] = useState(existing?.cycleLength ?? 28);
  const [periodLength, setPeriodLength] = useState(existing?.periodLength ?? 5);
  const [lastStart, setLastStart] = useState<Date | null>(hasPeriods ? null : new Date());
  const [knowsLast, setKnowsLast] = useState(!hasPeriods);
  const [notify, setNotify] = useState(existing?.notify ?? true);
  const [discreet, setDiscreet] = useState(existing?.notifyDiscreet ?? false);
  const [past, setPast] = useState<PastPeriod[]>([]);
  /** A length set by hand is never overwritten by what the history says. */
  const [lengthsTouched, setLengthsTouched] = useState(false);

  // Everything known, for de-duplicating imports and for the summary: logged
  // periods plus the "last period" typed above.
  const known = useMemo(
    () => [...logged, ...(!hasPeriods && knowsLast && lastStart ? [{ startsOn: toIso(lastStart), endsOn: null }] : [])],
    [logged, hasPeriods, knowsLast, lastStart],
  );
  const learned = useMemo(
    () => (past.length ? summariseHistory([...known, ...past], { cycleLength, periodLength }) : null),
    // Recomputed from the dates only — not from the lengths it sets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [known, past],
  );
  useEffect(() => {
    if (!learned || lengthsTouched) return;
    if (learned.cycleLength) setCycleLength(Math.min(45, Math.max(20, learned.cycleLength)));
    if (learned.periodLength) setPeriodLength(Math.min(10, Math.max(2, learned.periodLength)));
  }, [learned, lengthsTouched]);

  async function save() {
    const patch = {
      relation,
      name: relation === 'partner' ? name.trim() || null : null,
      goal,
      cycleLength,
      periodLength,
      notify,
      notifyDiscreet: discreet,
    };
    const profile = existing ?? cycleRepo.createProfile(patch);
    if (existing) cycleRepo.updateProfile(existing.id, patch);
    if (!hasPeriods && knowsLast && lastStart) cycleRepo.addPeriod(profile.id, toIso(lastStart), null);
    // Re-cleaned at save against the final "last period", which may have
    // changed after the import.
    for (const p of cleanPastPeriods(past, known, toIso(new Date()))) cycleRepo.addPeriod(profile.id, p.startsOn, p.endsOn);
    if (notify) await requestNotificationPermission();
    void resyncCycleReminders();
    router.back();
  }

  function removeAll() {
    if (!existing) return;
    Alert.alert('Delete all cycle data?', 'Every period, day note and setting here goes. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          cycleRepo.removeProfile(existing.id);
          void resyncCycleReminders();
          router.back();
        },
      },
    ]);
  }

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={() => router.back()}
      title={existing ? 'Tracking settings' : 'Set up tracking'}
      icon="flower-outline"
      iconColor={CYCLE_COLOR}
      footer={<GradientButton label={existing ? 'Save settings' : 'Start tracking'} icon="checkmark" onPress={save} />}
    >
      <View style={{ gap: space.sm }}>
        <Label>WHOSE CYCLE</Label>
        <Segmented
          options={[
            { key: 'partner', label: 'My partner', icon: 'heart-outline' },
            { key: 'self', label: 'My own', icon: 'person-outline' },
          ]}
          selectedKey={relation}
          onSelect={(k) => setRelation(k as Relation)}
        />
      </View>
      {relation === 'partner' ? <Field label="Her name (optional)" value={name} onChangeText={setName} placeholder="Wife or girlfriend" maxLength={30} /> : null}

      <View style={{ gap: space.sm }}>
        <Label>WHAT ARE YOU HOPING FOR</Label>
        {GOALS.map((g) => (
          <GoalCard key={g.key} icon={g.icon as IconName} title={g.title} line={g.line} on={goal === g.key} onPress={() => setGoal(g.key)} />
        ))}
        {goal === 'avoid' ? (
          <Text variant="caption" tone="secondary">
            Counting days is not birth control. Use it to know when to take extra care, alongside contraception.
          </Text>
        ) : null}
      </View>

      {!hasPeriods ? (
        <View style={{ gap: space.sm }}>
          <Label>LAST PERIOD STARTED</Label>
          {knowsLast && lastStart ? (
            <DatePickerField label="First day of the last period" value={lastStart} onChange={setLastStart} />
          ) : null}
          <Button
            label={knowsLast ? 'I am not sure — add it later' : 'I know the date'}
            variant="ghost"
            size="sm"
            onPress={() => {
              setKnowsLast((v) => !v);
              if (!lastStart) setLastStart(new Date());
            }}
          />
        </View>
      ) : null}

      <PastPeriodsEditor value={past} onChange={setPast} existing={known} settings={{ cycleLength, periodLength }} />

      <View style={{ gap: space.sm }}>
        <Label>USUAL LENGTHS</Label>
        <Surface padded={false}>
          <Stepper label="Cycle length" hint="First day of one period to the next" value={cycleLength} min={20} max={45} onChange={(v) => { setLengthsTouched(true); setCycleLength(v); }} />
          <View style={{ height: 1, backgroundColor: colors.hairline }} />
          <Stepper label="Period length" hint="Days of bleeding" value={periodLength} min={2} max={10} onChange={(v) => { setLengthsTouched(true); setPeriodLength(v); }} />
        </Surface>
        <Text variant="caption" tone="muted">
          {learned?.cycleLength && !lengthsTouched
            ? 'Filled in from the past periods above. Change them if they look wrong.'
            : 'Not sure? 28 and 5 are fine. After 3 logged periods Dayly uses the real ones.'}
        </Text>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>REMINDERS</Label>
        <Surface padded={false}>
          <SwitchRow
            title="Friendly reminders"
            body={goal === 'conceive' ? 'The day before the best days, on peak days, and before a period' : goal === 'avoid' ? 'The day before fertile days start, when they end, and before a period' : 'Two days before a period'}
            value={notify}
            onChange={setNotify}
          />
          <View style={{ height: 1, backgroundColor: colors.hairline }} />
          <SwitchRow title="Keep them private" body="The lock screen shows only “You have a note for today”" value={discreet} onChange={setDiscreet} disabled={!notify} />
        </Surface>
      </View>

      {existing ? <Button label="Delete all cycle data" icon="trash-outline" variant="danger" onPress={removeAll} /> : null}
    </BottomSheet>
  );
}

function GoalCard({ icon, title, line, on, onPress }: { icon: IconName; title: string; line: string; on: boolean; onPress: () => void }) {
  const { colors, mode, radius, space } = useTheme();
  const wash = washFor(CYCLE_COLOR, mode);
  const ink = readableOn(CYCLE_COLOR, wash);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: space.md,
        borderRadius: radius.lg,
        borderWidth: on ? 1.5 : 1,
        borderColor: on ? CYCLE_COLOR : colors.hairline,
        backgroundColor: on ? wash : pressed ? colors.surfaceSunken : colors.surface,
      })}
    >
      <View style={{ width: 40, height: 40, borderRadius: radius.md, backgroundColor: on ? CYCLE_COLOR : colors.surfaceSunken, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={20} color={on ? '#FFFFFF' : colors.inkSecondary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" color={on ? ink : colors.ink}>
          {title}
        </Text>
        <Text variant="caption" tone="secondary">
          {line}
        </Text>
      </View>
      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? ink : colors.inkMuted} />
    </Pressable>
  );
}

function Stepper({ label, hint, value, min, max, onChange }: { label: string; hint: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const { colors, space } = useTheme();
  const btn = (icon: IconName, next: number, disabled: boolean, a11y: string) => (
    <Pressable
      onPress={() => onChange(next)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.hairline : colors.surfaceSunken,
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.ink} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md }}>
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong">{label}</Text>
        <Text variant="caption" tone="secondary">
          {hint}
        </Text>
      </View>
      {btn('remove', Math.max(min, value - 1), value <= min, `Fewer days of ${label.toLowerCase()}`)}
      <Text variant="figureLarge" style={{ minWidth: 56, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
        {`${value} d`}
      </Text>
      {btn('add', Math.min(max, value + 1), value >= max, `More days of ${label.toLowerCase()}`)}
    </View>
  );
}

function SwitchRow({ title, body, value, onChange, disabled }: { title: string; body: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const { colors, space } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="caption" tone="secondary">
          {body}
        </Text>
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: CYCLE_COLOR, false: colors.surfaceSunken }} accessibilityLabel={title} />
    </View>
  );
}
