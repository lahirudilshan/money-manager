import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, Text } from '~/shared/components/ui';
import { Field } from '~/shared/components/forms';
import { cycleRepo } from '~/db/repositories/cycle';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { dayTitle } from '~/features/cycle/components/CycleCalendar';
import { ChipSet, KindDot, PinkButton, SoftButton } from '~/features/cycle/components/CycleParts';
import { useCyclePalette } from '~/features/cycle/components/cycleVisual';
import { buildCycleModel, dayNumber, daysBetween, MAX_PERIOD_DAYS, SAME_PERIOD_DAYS, toIso, type Goal } from '~/features/cycle/logic/cycle';
import { dayMark, dayMeaning, dayWord, shownKind } from '~/features/cycle/logic/guide';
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
 * One day: what it means, then what was noticed. The everyday questions come
 * first; the fertility signs are behind one tap.
 */
export default function CycleDay() {
  const router = useRouter();
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const today = toIso(new Date());
  const { day = today, signs } = useLocalSearchParams<{ day?: string; signs?: string }>();
  const profile = cycleRepo.profile();
  const saved = useMemo(
    () => (profile ? { periods: cycleRepo.periods(profile.id), logs: cycleRepo.logs(profile.id) } : { periods: [], logs: [] }),
    [profile?.id],
  );
  const existing = saved.logs.find((l) => l.day === day);

  const [lh, setLh] = useState<string | null>(existing?.lh ?? null);
  const [mucus, setMucus] = useState<string | null>(existing?.mucus ?? null);
  const [intimacy, setIntimacy] = useState<string | null>(existing?.intimacy ?? null);
  const [symptoms, setSymptoms] = useState<Set<string>>(new Set(existing?.symptoms?.split(' ').filter(Boolean) ?? []));
  const [note, setNote] = useState(existing?.note ?? '');
  const [showSigns, setShowSigns] = useState(signs === '1' || Boolean(existing?.lh || existing?.mucus) || profile?.goal === 'conceive');

  const model = useMemo(
    () =>
      profile
        ? buildCycleModel({
            periods: saved.periods,
            logs: saved.logs,
            settings: { cycleLength: profile.cycleLength, periodLength: profile.periodLength },
            today,
          })
        : null,
    [profile?.id, saved, today],
  );

  if (!profile || !model) return null;
  const goal = profile.goal as Goal;
  const info = model.info(day);
  const kind = shownKind(model, goal, info);
  const future = dayNumber(day) > dayNumber(today);
  const { hero: wash, protect: careWash } = palette;

  // The period this day could be part of, for "started" or "ended" on it.
  const before = saved.periods.filter((p) => dayNumber(p.startsOn) <= dayNumber(day)).pop();
  const canEnd = Boolean(before && !before.endsOn && daysBetween(before.startsOn, day) < MAX_PERIOD_DAYS);
  const canStart = !saved.periods.some((p) => Math.abs(daysBetween(p.startsOn, day)) < SAME_PERIOD_DAYS);
  const emergency = goal === 'avoid' && intimacy === 'unprotected' && daysBetween(day, today) <= 5;

  const single = (current: string | null, set: (k: string | null) => void) => (k: string) => set(current === k ? null : k);

  function persist() {
    if (!profile || future) return;
    cycleRepo.saveLog(profile.id, day, {
      lh,
      mucus,
      intimacy,
      symptoms: [...symptoms].join(' ') || null,
      note: note.trim() || null,
    });
    void resyncCycleReminders();
  }

  /** Off to the period sheet, keeping what was already chosen here. */
  function toPeriod(query: string) {
    persist();
    router.replace(`/mini/cycle/period?${query}`);
  }

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={() => router.back()}
      eyebrow={info.cycleDay ? `Cycle day ${info.cycleDay}` : undefined}
      title={dayTitle(day)}
      icon="calendar-outline"
      iconColor={palette.tile}
      footer={
        future ? undefined : (
          <PinkButton
            label="Save day"
            icon="checkmark"
            onPress={() => {
              persist();
              router.back();
            }}
          />
        )
      }
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.xl, backgroundColor: wash }}>
        <KindDot kind={kind} goal={goal} mark={dayMark(model, goal, info)} size={46} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" color={palette.accent}>
            {dayWord(model, goal, info)}
          </Text>
          <Text variant="small">{dayMeaning(model, goal, info)}</Text>
        </View>
      </View>

      {future ? (
        <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
          This is an estimate. Notes can be added on the day itself.
        </Text>
      ) : (
        <>
          {canStart ? <SoftButton label="Period started this day" icon="water-outline" onPress={() => toPeriod(`start=${day}`)} /> : null}
          {canEnd && before ? (
            <SoftButton label="Period ended this day" icon="checkmark-circle-outline" onPress={() => toPeriod(`id=${before.id}&end=1&endDay=${day}`)} />
          ) : null}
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
          <ChipSet<Key<typeof INTIMACY>> label="HAD SEX" options={INTIMACY} selected={new Set(intimacy ? [intimacy as Key<typeof INTIMACY>] : [])} onToggle={single(intimacy, setIntimacy)} />
          {emergency ? (
            <View style={{ padding: space.md, borderRadius: radius.md, backgroundColor: careWash }}>
              <Text variant="small" color={palette.onProtect}>
                Emergency contraception can still work: pills up to 3 or 5 days after sex depending on the type, a copper coil up to 5. Sooner is better, so ask a pharmacist or doctor.
              </Text>
            </View>
          ) : null}
          {showSigns ? (
            <>
              <ChipSet<Key<typeof LH>>
                label="OVULATION TEST"
                hint="A urine test. Positive means the test line is as dark as the control line, or darker."
                options={LH}
                selected={new Set(lh ? [lh as Key<typeof LH>] : [])}
                onToggle={single(lh, setLh)}
              />
              <ChipSet<Key<typeof MUCUS>>
                label="DISCHARGE"
                hint="Clear and stretchy, like raw egg white, means a fertile day."
                options={MUCUS}
                selected={new Set(mucus ? [mucus as Key<typeof MUCUS>] : [])}
                onToggle={single(mucus, setMucus)}
              />
            </>
          ) : (
            <SoftButton label="Add ovulation test or discharge" icon="flask-outline" onPress={() => setShowSigns(true)} />
          )}
          <Field label="Note" value={note} onChangeText={setNote} placeholder="Anything to remember" multiline maxLength={300} />
          <Text variant="caption" tone="secondary" color={colors.inkSecondary}>
            Notes are never sent to AI.
          </Text>
        </>
      )}
    </BottomSheet>
  );
}
