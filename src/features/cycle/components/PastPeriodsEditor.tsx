import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { AiScanCard, type ReadOutcome } from '~/features/ai/components/AiScanCard';
import { aiFillBlocked } from '~/features/ai/services/aiFill';
import { Button, Label, Surface, Text } from '~/shared/components/ui';
import { Field } from '~/shared/components/forms';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { deletePersistedImage } from '~/shared/lib/imageStorage';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { addDays, daysBetween, fromIso, toIso, type PeriodInput } from '../logic/cycle';
import { cleanPastPeriods, flagLine, summariseHistory, summaryLine, type PastPeriod } from '../logic/history';
import { readPastPeriodsPhoto, readPastPeriodsText } from '../services/historyAi';
import { CYCLE_COLOR, PERIOD_COLOR } from './CycleParts';

/**
 * Earlier periods, all optional: a screenshot or notes read by AI, or dates
 * typed one by one. Nothing is saved here — the parent saves `value` with its
 * own button — and the summary under the list shows what the dates teach
 * before anything is committed.
 *
 * The screenshot is only a vehicle for the dates: it is deleted from the
 * phone as soon as this editor goes away.
 */
export function PastPeriodsEditor({
  value,
  onChange,
  existing,
  settings,
}: {
  value: readonly PastPeriod[];
  onChange: (next: PastPeriod[]) => void;
  /** Periods already logged — imports never duplicate them. */
  existing: readonly PeriodInput[];
  settings: { cycleLength: number; periodLength: number };
}) {
  const { colors, mode, radius, space } = useTheme();
  const today = toIso(new Date());
  const [photo, setPhoto] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [reading, setReading] = useState(false);
  const [textOutcome, setTextOutcome] = useState<string | null>(null);
  const blocked = aiFillBlocked();

  // The photo was only ever a way in for the dates.
  const photoRef = useRef<string | null>(null);
  photoRef.current = photo;
  useEffect(
    () => () => {
      if (photoRef.current) deletePersistedImage(photoRef.current);
    },
    [],
  );

  function merge(read: PastPeriod[]): number {
    const next = cleanPastPeriods([...value, ...read], existing, today);
    onChange(next);
    return next.length - value.length;
  }

  function found(n: number, total: number): string {
    if (total === 0) return 'No period dates found. Try a clearer screenshot, or type them below.';
    return n > 0 ? `Found ${n} ${n === 1 ? 'period' : 'periods'} — check the dates below.` : 'Those dates are already in the list.';
  }

  async function readPhoto(uri: string): Promise<ReadOutcome> {
    const r = await readPastPeriodsPhoto(uri, today);
    if (!r.ok) return r;
    const added = merge(r.periods);
    return r.periods.length === 0 ? { ok: false, error: found(0, 0) } : { ok: true, note: found(added, r.periods.length) };
  }

  async function readNotes() {
    if (!notes.trim()) return;
    setReading(true);
    setTextOutcome(null);
    const r = await readPastPeriodsText(notes, today);
    setReading(false);
    if (!r.ok) {
      setTextOutcome(r.error);
      return;
    }
    setTextOutcome(found(merge(r.periods), r.periods.length));
  }

  function addOne() {
    // One usual cycle before the earliest date known, so typing goes backwards
    // through the calendar the way people remember.
    const starts = [...value.map((p) => p.startsOn), ...existing.map((p) => p.startsOn)].sort();
    const guess = starts.length ? addDays(starts[0], -settings.cycleLength) : addDays(today, -settings.cycleLength);
    const startsOn = daysBetween(guess, today) < 0 ? today : guess;
    onChange([...value, { startsOn, endsOn: null }].sort((a, b) => a.startsOn.localeCompare(b.startsOn)));
  }

  function setStart(i: number, date: Date) {
    const next = value.map((p, j) => (j === i ? { startsOn: toIso(date), endsOn: null } : p));
    onChange(next.sort((a, b) => a.startsOn.localeCompare(b.startsOn)));
  }

  function remove(i: number) {
    onChange(value.filter((_, j) => j !== i));
  }

  const summary = summariseHistory([...existing, ...value], settings);
  const wash = washFor(PERIOD_COLOR, mode);
  const ink = readableOn(PERIOD_COLOR, wash);
  const cycleWash = washFor(CYCLE_COLOR, mode);
  const cycleInk = readableOn(CYCLE_COLOR, cycleWash);

  return (
    <View style={{ gap: space.sm }}>
      <Label>PAST PERIODS · OPTIONAL</Label>
      <Text variant="caption" tone="secondary">
        Three or more earlier start dates let Dayly learn the real cycle length straight away, instead of guessing 28 days.
      </Text>

      <AiScanCard
        label="FROM A SCREENSHOT"
        title="Import from another app"
        hint="A screenshot of a period app, a calendar or notes. AI lists the dates; nothing is saved until you save here."
        value={photo}
        onChange={setPhoto}
        onRead={readPhoto}
        hasData={false}
        viewTitle="Period history"
      />

      {blocked ? null : pasteOpen ? (
        <View style={{ gap: space.sm }}>
          <Field
            label="Notes with dates"
            value={notes}
            onChangeText={setNotes}
            placeholder={'3 Aug – 7 Aug\n1 Sep, 4 days\n29 Sep'}
            multiline
            clearable
          />
          <Button label={reading ? 'Reading…' : 'Read the dates'} icon="sparkles-outline" variant="secondary" size="sm" disabled={reading || !notes.trim()} onPress={() => void readNotes()} />
          {textOutcome ? (
            <Text variant="caption" tone="secondary">
              {textOutcome}
            </Text>
          ) : null}
        </View>
      ) : (
        <Button label="Paste notes instead" icon="document-text-outline" variant="ghost" size="sm" onPress={() => setPasteOpen(true)} />
      )}

      {value.length > 0 ? (
        <Surface padded={false} style={{ overflow: 'hidden' }}>
          {value.map((p, i) => {
            const days = p.endsOn ? daysBetween(p.startsOn, p.endsOn) + 1 : null;
            return (
              <View
                key={`${p.startsOn}-${i}`}
                style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.hairline }}
              >
                <View style={{ flex: 1 }}>
                  <DatePickerField label={days ? `Started · ${days} days` : 'Started'} value={fromIso(p.startsOn)} onChange={(d) => setStart(i, d)} />
                </View>
                <Pressable
                  onPress={() => remove(i)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove the period from ${p.startsOn}`}
                  hitSlop={6}
                  style={({ pressed }) => ({
                    width: 44,
                    height: 44,
                    borderRadius: radius.md,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <Ionicons name="close" size={20} color={colors.inkSecondary} />
                </Pressable>
              </View>
            );
          })}
        </Surface>
      ) : null}

      <Button label={value.length ? 'Add another date' : 'Add a date by hand'} icon="add" variant="ghost" size="sm" onPress={addOne} />

      {summary.count > 0 && (value.length > 0 || existing.length > 1) ? (
        <View style={{ gap: space.xs, padding: space.md, borderRadius: radius.md, backgroundColor: cycleWash }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="analytics-outline" size={14} color={cycleInk} />
            <Text variant="label" color={cycleInk}>
              {`WHAT ${summary.count} ${summary.count === 1 ? 'PERIOD SAYS' : 'PERIODS SAY'}`}
            </Text>
          </View>
          <Text variant="bodyStrong">{summaryLine(summary)}</Text>
          {summary.flags.map((f) => (
            <View key={f} style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
              <Ionicons name="information-circle-outline" size={14} color={ink} style={{ marginTop: 1 }} />
              <Text variant="caption" tone="secondary" style={{ flex: 1 }}>
                {flagLine(f)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
