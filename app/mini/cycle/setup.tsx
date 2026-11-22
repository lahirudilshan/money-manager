import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { BottomSheet, Button, Label, Surface, Text } from '~/shared/components/ui';
import { Field } from '~/shared/components/forms';
import { cycleRepo } from '~/db/repositories/cycle';
import { requestNotificationPermission } from '~/shared/lib/notifications';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { DayPicker } from '~/features/cycle/components/CycleCalendar';
import { PinkButton, SoftButton } from '~/features/cycle/components/CycleParts';
import { useCyclePalette } from '~/features/cycle/components/cycleVisual';
import { PastPeriodsEditor } from '~/features/cycle/components/PastPeriodsEditor';
import { cleanPastPeriods, summariseHistory, type PastPeriod } from '~/features/cycle/logic/history';
import { daysBetween, SAME_PERIOD_DAYS, toIso, type Goal } from '~/features/cycle/logic/cycle';
import { short } from '~/features/cycle/logic/reminders';
import { NOT_RELIABLE_WHEN } from '~/features/cycle/logic/research';
import { GOALS, type Relation } from '~/features/cycle/logic/wording';
import { resyncCycleReminders } from '~/features/cycle/services/cycleReminders';

type IconName = keyof typeof Ionicons.glyphMap;

const CYCLE_MIN = 18;
const CYCLE_MAX = 60;
const STEP_TITLE = ['Who is it for?', 'The last period', 'Almost done'] as const;

/**
 * First time: three short steps — who and why, the last period, the lengths
 * and reminders. Afterwards the same questions are one settings sheet.
 *
 * Nothing is filled in on the person's behalf that predictions would treat as
 * fact: the last period starts empty, because a pre-filled "today" was saved
 * as a real period by anyone who tapped straight through.
 *
 * Earlier periods are optional. As soon as they teach something, the usual
 * lengths fill themselves in from them (until one is set by hand).
 */
export default function CycleSetup() {
  const router = useRouter();
  const { colors, space } = useTheme();
  const palette = useCyclePalette();
  const { history, paste } = useLocalSearchParams<{ history?: string; paste?: string }>();
  // As it was on open, so saving cannot flip the sheet into settings mid-close.
  const [existing] = useState(() => cycleRepo.profile());
  const logged = useMemo(() => (existing ? cycleRepo.periods(existing.id) : []), [existing]);
  const hasPeriods = logged.length > 0;
  const today = toIso(new Date());

  const [step, setStep] = useState(0);
  const [relation, setRelation] = useState<Relation | null>((existing?.relation as Relation) ?? null);
  const [name, setName] = useState(existing?.name ?? '');
  const [goal, setGoal] = useState<Goal | null>((existing?.goal as Goal) ?? null);
  const [cycleLength, setCycleLength] = useState(existing?.cycleLength ?? 28);
  const [periodLength, setPeriodLength] = useState(existing?.periodLength ?? 5);
  const [lastStart, setLastStart] = useState<string | null>(null);
  const [notify, setNotify] = useState(existing?.notify ?? true);
  const [discreet, setDiscreet] = useState(existing?.notifyDiscreet ?? false);
  const [past, setPast] = useState<PastPeriod[]>([]);
  const [showPast, setShowPast] = useState(history === '1');
  /** A length set by hand is never overwritten by what the history says. */
  const [lengthsTouched, setLengthsTouched] = useState(false);
  const saving = useRef(false);

  // Everything known, for de-duplicating imports and for the summary: logged
  // periods plus the "last period" tapped above.
  const known = useMemo(
    () => [...logged, ...(lastStart ? [{ startsOn: lastStart, endsOn: null }] : [])],
    [logged, lastStart],
  );
  const learned = useMemo(
    () => (past.length ? summariseHistory([...known, ...past], { cycleLength, periodLength }) : null),
    // Recomputed from the dates only — not from the lengths it sets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [known, past],
  );
  useEffect(() => {
    if (!learned || lengthsTouched) return;
    if (learned.cycleLength) setCycleLength(Math.min(CYCLE_MAX, Math.max(CYCLE_MIN, learned.cycleLength)));
    if (learned.periodLength) setPeriodLength(Math.min(10, Math.max(2, learned.periodLength)));
  }, [learned, lengthsTouched]);

  async function save() {
    if (!relation || !goal || saving.current) return;
    saving.current = true;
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
    if (lastStart) {
      // An imported copy of the same period may carry the end the tap did not.
      const twin = past.find((p) => p.endsOn && Math.abs(daysBetween(p.startsOn, lastStart)) < SAME_PERIOD_DAYS);
      const end = twin?.endsOn && daysBetween(lastStart, twin.endsOn) >= 0 ? twin.endsOn : null;
      cycleRepo.addPeriod(profile.id, lastStart, end);
    }
    // Re-cleaned at save against the final "last period", which may have
    // changed after the import.
    for (const p of cleanPastPeriods(past, known, today)) cycleRepo.addPeriod(profile.id, p.startsOn, p.endsOn);
    try {
      if (notify) await requestNotificationPermission();
    } catch {
      // Reminders are optional; what was typed is already saved.
    }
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

  const canNext = step === 0 ? Boolean(relation && goal) : true;

  const who = (
    <>
      <View style={{ gap: space.sm }}>
        <Label>WHOSE PERIODS</Label>
        <GoalCard icon="heart-outline" title="My wife or partner" line="I am helping her keep track" on={relation === 'partner'} onPress={() => setRelation('partner')} />
        <GoalCard icon="person-outline" title="Mine" line="I am tracking my own" on={relation === 'self'} onPress={() => setRelation('self')} />
      </View>
      {relation === 'partner' ? <Field label="Her name (optional)" value={name} onChangeText={setName} placeholder="Wife or girlfriend" maxLength={30} /> : null}
      <View style={{ gap: space.sm }}>
        <Label>WHAT FOR</Label>
        {GOALS.map((g) => (
          <GoalCard key={g.key} icon={g.icon as IconName} title={g.title} line={g.line} on={goal === g.key} onPress={() => setGoal(g.key)} />
        ))}
        {goal === 'avoid' ? (
          <Text variant="caption" tone="secondary">
            {`Counting days is not birth control. It does not work at all if: ${NOT_RELIABLE_WHEN.map((l) => l.charAt(0).toLowerCase() + l.slice(1)).join('; ')}.`}
          </Text>
        ) : null}
      </View>
    </>
  );

  const last = hasPeriods ? null : (
    <View style={{ gap: space.sm }}>
      <Label>FIRST DAY OF THE LAST PERIOD</Label>
      <Text variant="body">{lastStart ? `Started ${short(lastStart)}` : 'Tap the day bleeding started.'}</Text>
      <DayPicker today={today} selected={new Set(lastStart ? [lastStart] : [])} onPick={(day) => setLastStart((d) => (d === day ? null : day))} />
    </View>
  );

  const earlier = showPast ? (
    <PastPeriodsEditor value={past} onChange={setPast} existing={known} settings={{ cycleLength, periodLength }} initialMode={paste === '1' ? 'paste' : 'manual'} />
  ) : (
    <SoftButton label="Enter or paste past periods" icon="time-outline" onPress={() => setShowPast(true)} />
  );

  const lengths = (
    <>
      <View style={{ gap: space.sm }}>
        <Label>USUAL LENGTHS</Label>
        <Surface padded={false}>
          <Stepper label="Cycle" hint="First day of one period to the first day of the next" value={cycleLength} min={CYCLE_MIN} max={CYCLE_MAX} onChange={(v) => { setLengthsTouched(true); setCycleLength(v); }} />
          <View style={{ height: 1, backgroundColor: colors.hairline }} />
          <Stepper label="Period" hint="Days of bleeding" value={periodLength} min={2} max={10} onChange={(v) => { setLengthsTouched(true); setPeriodLength(v); }} />
        </Surface>
        <Text variant="caption" tone="secondary">
          {learned?.cycleLength && !lengthsTouched
            ? 'Filled in from the past periods. Change them if they look wrong.'
            : 'Not sure? Leave them. After 4 logged periods Dayly uses the real ones.'}
        </Text>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>REMINDERS</Label>
        <Surface padded={false}>
          <SwitchRow
            title="Friendly reminders"
            body={goal === 'conceive' ? 'Before the best days, on a peak day, and before a period' : goal === 'avoid' ? 'Before fertile days start and before a period' : 'Two days before a period'}
            value={notify}
            onChange={setNotify}
          />
          <View style={{ height: 1, backgroundColor: colors.hairline }} />
          <SwitchRow title="Keep them private" body="The lock screen shows only “You have a note for today”" value={discreet} onChange={setDiscreet} disabled={!notify} />
        </Surface>
      </View>
    </>
  );

  if (!existing) {
    return (
      <BottomSheet
        key={step}
        visible
        asRoute
        scroll
        onClose={() => router.back()}
        eyebrow={`Step ${step + 1} of 3`}
        title={STEP_TITLE[step]}
        icon="flower-outline"
        iconColor={palette.tile}
        footer={
          <PinkButton
            label={step === 2 ? 'Start tracking' : step === 1 && !lastStart ? 'I do not remember, skip' : 'Continue'}
            icon={step === 2 ? 'checkmark' : undefined}
            disabled={!canNext}
            onPress={() => (step === 2 ? void save() : setStep(step + 1))}
          />
        }
      >
        <View style={{ flexDirection: 'row', gap: space.xs }}>
          {STEP_TITLE.map((title, i) => (
            <View key={title} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= step ? palette.primary : colors.surfaceSunken }} />
          ))}
        </View>
        {step === 0 ? who : null}
        {step === 1 ? (
          <>
            {last}
            {earlier}
          </>
        ) : null}
        {step === 2 ? lengths : null}
        {step > 0 ? <SoftButton label="Back" icon="chevron-back" onPress={() => setStep(step - 1)} /> : null}
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={() => router.back()}
      title={history === '1' ? 'Add past periods' : 'Tracking settings'}
      icon="flower-outline"
      iconColor={palette.tile}
      footer={<PinkButton disabled={history === '1' && !past.length && !lastStart} label={history === '1' ? 'Save periods' : 'Save settings'} icon="checkmark" onPress={() => void save()} />}
    >
      {history === '1' ? (
        <>
          {last}
          {earlier}
        </>
      ) : (
        <>
          {who}
          {last}
          {earlier}
          {lengths}
          <Button label="Delete all cycle data" icon="trash-outline" variant="danger" onPress={removeAll} />
        </>
      )}
    </BottomSheet>
  );
}

function GoalCard({ icon, title, line, on, onPress }: { icon: IconName; title: string; line: string; on: boolean; onPress: () => void }) {
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const { blush: wash, onBlush: ink } = palette;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      accessibilityLabel={title}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: space.md,
        borderRadius: radius.lg,
        borderWidth: on ? 1.5 : 1,
        borderColor: on ? ink : colors.hairline,
        backgroundColor: on ? wash : pressed ? colors.surfaceSunken : colors.surface,
      })}
    >
      <View style={{ width: 40, height: 40, borderRadius: radius.md, backgroundColor: on ? palette.primary : colors.surfaceSunken, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={20} color={on ? palette.onPrimary : colors.inkSecondary} />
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
      <Text variant="figureLarge" style={{ minWidth: 74, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
        {`${value} days`}
      </Text>
      {btn('add', Math.min(max, value + 1), value >= max, `More days of ${label.toLowerCase()}`)}
    </View>
  );
}

function SwitchRow({ title, body, value, onChange, disabled }: { title: string; body: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const { colors, space } = useTheme();
  const palette = useCyclePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="caption" tone="secondary">
          {body}
        </Text>
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: palette.primary, false: colors.surfaceSunken }} accessibilityLabel={title} />
    </View>
  );
}
