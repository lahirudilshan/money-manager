import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Button, GradientButton, Text } from '~/shared/components/ui';
import { Field } from '~/shared/components/forms';
import { cycleRepo } from '~/db/repositories/cycle';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { ChipSet, CYCLE_COLOR, dayVisual } from '~/features/cycle/components/CycleParts';
import { buildCycleModel, dayNumber, toIso, type Goal } from '~/features/cycle/logic/cycle';
import { short } from '~/features/cycle/logic/reminders';
import { LEVEL_WORD, PHASE_WORD, todayLine } from '~/features/cycle/logic/wording';
import { resyncCycleReminders } from '~/features/cycle/services/cycleReminders';

const LH = [
  { key: 'negative', label: 'Negative', icon: 'remove-circle-outline' },
  { key: 'positive', label: 'Positive', icon: 'add-circle-outline' },
] as const;

const MUCUS = [
  { key: 'dry', label: 'Dry' },
  { key: 'sticky', label: 'Sticky' },
  { key: 'creamy', label: 'Creamy' },
  { key: 'watery', label: 'Watery' },
  { key: 'eggwhite', label: 'Like egg white' },
] as const;

const INTIMACY = [
  { key: 'protected', label: 'Protected', icon: 'shield-checkmark-outline' },
  { key: 'unprotected', label: 'Unprotected', icon: 'heart-outline' },
] as const;

const SYMPTOMS = [
  { key: 'cramps', label: 'Cramps' },
  { key: 'headache', label: 'Headache' },
  { key: 'bloating', label: 'Bloating' },
  { key: 'tender', label: 'Tender breasts' },
  { key: 'mood', label: 'Mood swings' },
  { key: 'tired', label: 'Tired' },
  { key: 'acne', label: 'Acne' },
  { key: 'spotting', label: 'Spotting' },
  { key: 'cravings', label: 'Cravings' },
] as const;

type Key<T extends readonly { key: string }[]> = T[number]['key'];

/**
 * One day: what the forecast says about it, and what was noticed. A positive
 * ovulation test moves the whole window; egg-white mucus marks the day high.
 */
export default function CycleDay() {
  const router = useRouter();
  const { colors, mode, radius, space } = useTheme();
  const { day = toIso(new Date()) } = useLocalSearchParams<{ day?: string }>();
  const profile = cycleRepo.profile();
  const existing = useMemo(() => (profile ? cycleRepo.logs(profile.id).find((l) => l.day === day) : undefined), [profile?.id, day]);

  const [lh, setLh] = useState<string | null>(existing?.lh ?? null);
  const [mucus, setMucus] = useState<string | null>(existing?.mucus ?? null);
  const [intimacy, setIntimacy] = useState<string | null>(existing?.intimacy ?? null);
  const [symptoms, setSymptoms] = useState<Set<string>>(new Set(existing?.symptoms?.split(' ').filter(Boolean) ?? []));
  const [note, setNote] = useState(existing?.note ?? '');

  const info = useMemo(() => {
    if (!profile) return null;
    const model = buildCycleModel({
      periods: cycleRepo.periods(profile.id),
      logs: cycleRepo.logs(profile.id),
      settings: { cycleLength: profile.cycleLength, periodLength: profile.periodLength },
      today: toIso(new Date()),
    });
    return model.info(day);
  }, [profile, day]);

  if (!profile || !info) return null;
  const goal = profile.goal as Goal;
  const future = dayNumber(day) > dayNumber(toIso(new Date()));
  const v = dayVisual(info, goal, colors, mode);
  const tile = v.bg === 'transparent' ? colors.surfaceSunken : v.bg;
  const wash = washFor(CYCLE_COLOR, mode);

  const single = (current: string | null, set: (k: string | null) => void) => (k: string) => set(current === k ? null : k);

  function save() {
    if (!profile) return;
    cycleRepo.saveLog(profile.id, day, {
      lh,
      mucus,
      intimacy,
      symptoms: [...symptoms].join(' ') || null,
      note: note.trim() || null,
    });
    void resyncCycleReminders();
    router.back();
  }

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={() => router.back()}
      eyebrow={info.cycleDay ? `Cycle day ${info.cycleDay}` : undefined}
      title={`${short(day)} ${day.slice(0, 4)}`}
      icon="calendar-outline"
      iconColor={CYCLE_COLOR}
      footer={future ? undefined : <GradientButton label="Save day" icon="checkmark" onPress={save} />}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: wash }}>
        <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: tile, borderWidth: v.border ? 1.5 : 0, borderStyle: 'dashed', borderColor: v.border ?? 'transparent', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={v.icon ?? 'ellipse-outline'} size={20} color={v.bg === 'transparent' ? colors.inkSecondary : v.ink} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" color={readableOn(CYCLE_COLOR, wash)}>
            {`${PHASE_WORD[info.phase]} · ${goal === 'avoid' && info.caution ? 'Take care' : LEVEL_WORD[info.level]}`}
          </Text>
          <Text variant="small" tone="secondary">
            {todayLine(goal, info.level, info.caution, info.phase)}
          </Text>
          <Text variant="caption" tone="secondary">
            {`About ${Math.round(info.chance * 100)}% chance from this day alone${info.predicted ? ' · a forecast' : ''}`}
          </Text>
        </View>
      </View>

      {future ? (
        <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
          Notes can be added on the day itself.
        </Text>
      ) : (
        <>
          <Button label="Period started this day" icon="water-outline" variant="secondary" onPress={() => router.replace(`/mini/cycle/period?start=${day}`)} />
          <ChipSet<Key<typeof LH>> label="OVULATION (LH) TEST" options={LH} selected={new Set(lh ? [lh as Key<typeof LH>] : [])} onToggle={single(lh, setLh)} />
          <ChipSet<Key<typeof MUCUS>> label="CERVICAL MUCUS" options={MUCUS} selected={new Set(mucus ? [mucus as Key<typeof MUCUS>] : [])} onToggle={single(mucus, setMucus)} />
          <ChipSet<Key<typeof INTIMACY>> label="INTIMACY" options={INTIMACY} selected={new Set(intimacy ? [intimacy as Key<typeof INTIMACY>] : [])} onToggle={single(intimacy, setIntimacy)} />
          <ChipSet<Key<typeof SYMPTOMS>>
            label={profile.relation === 'self' ? 'HOW YOU FEEL' : 'HOW SHE FEELS'}
            options={SYMPTOMS}
            selected={symptoms as Set<Key<typeof SYMPTOMS>>}
            onToggle={(k) =>
              setSymptoms((prev) => {
                const next = new Set(prev);
                if (next.has(k)) next.delete(k);
                else next.add(k);
                return next;
              })
            }
          />
          <Field label="Note" value={note} onChangeText={setNote} placeholder="Anything to remember" multiline maxLength={300} />
          <Text variant="caption" tone="muted">
            A positive ovulation test moves the fertile window to match it. Notes stay on this phone and are never sent to AI.
          </Text>
        </>
      )}
    </BottomSheet>
  );
}
