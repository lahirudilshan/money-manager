import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useAiBlocked } from '~/features/ai/components/useAiBlocked';
import { Label, Segmented, Surface, Text } from '~/shared/components/ui';
import { Field } from '~/shared/components/forms';
import { readableOn } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { dayNumber, daysBetween, SAME_PERIOD_DAYS, toIso, type PeriodInput } from '../logic/cycle';
import { cleanPastPeriods, flagLine, summariseHistory, summaryLine, type PastPeriod } from '../logic/history';
import { checkPeriod } from '../logic/periodEntry';
import { short } from '../logic/reminders';
import { readPastPeriodsText } from '../services/historyAi';
import { DayPicker } from './CycleCalendar';
import { SoftButton } from './CycleParts';
import { useCyclePalette } from './cycleVisual';

type Mode = 'manual' | 'paste';

/**
 * Earlier periods, two ways in: tapped on a calendar, or pasted as text that
 * AI turns into dates. No images, no files. Both fill the same first-day and
 * last-day inputs, which can be corrected. A date is never guessed, and
 * nothing is saved here: the parent saves `value` with its own button.
 */
export function PastPeriodsEditor({
  value,
  onChange,
  existing,
  settings,
  initialMode = 'manual',
}: {
  value: readonly PastPeriod[];
  onChange: (next: PastPeriod[]) => void;
  /** Periods already logged — imports never duplicate them. */
  existing: readonly PeriodInput[];
  settings: { cycleLength: number; periodLength: number };
  initialMode?: Mode;
}) {
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const today = toIso(new Date());
  const [mode, setMode] = useState<Mode>(initialMode);
  const [notes, setNotes] = useState('');
  const [tapNote, setTapNote] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [textOutcome, setTextOutcome] = useState<string | null>(null);
  /** The input whose calendar is open. */
  const [editing, setEditing] = useState<{ startsOn: string; field: 'start' | 'end' } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const blocked = useAiBlocked();

  // AI answers seconds later: merge into what is listed by then, not what was.
  const valueRef = useRef(value);
  valueRef.current = value;

  function merge(read: PastPeriod[]): number {
    const current = valueRef.current;
    const next = cleanPastPeriods([...current, ...read], existing, today);
    onChange(next);
    return next.length - current.length;
  }

  function found(n: number, total: number): string {
    if (total === 0) return 'No period dates found. Put one period on each line, or enter the dates yourself.';
    return n > 0 ? `Found ${n} ${n === 1 ? 'period' : 'periods'} and filled them in below. Check them, then save.` : 'Those dates are already in the list.';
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

  function toggle(day: string) {
    setTapNote(null);
    if (value.some((p) => p.startsOn === day)) {
      onChange(value.filter((p) => p.startsOn !== day));
      return;
    }
    const near = [...existing, ...value].find((p) => Math.abs(daysBetween(p.startsOn, day)) < SAME_PERIOD_DAYS);
    if (near) {
      setTapNote(`The period starting ${short(near.startsOn)} is already there. Tap only each period's first day.`);
      return;
    }
    onChange([...value, { startsOn: day, endsOn: null }].sort((a, b) => a.startsOn.localeCompare(b.startsOn)));
  }

  function remove(i: number) {
    setEditing(null);
    onChange(value.filter((_, j) => j !== i));
  }

  function openInput(startsOn: string, field: 'start' | 'end') {
    setEditError(null);
    setEditing((e) => (e?.startsOn === startsOn && e.field === field ? null : { startsOn, field }));
  }

  function setInput(i: number, field: 'start' | 'end', day: string) {
    const row = value[i];
    const next: PastPeriod =
      field === 'start'
        ? { startsOn: day, endsOn: row.endsOn && dayNumber(row.endsOn) >= dayNumber(day) ? row.endsOn : null }
        : { startsOn: row.startsOn, endsOn: row.endsOn === day ? null : day };
    const others = [...existing, ...value.filter((_, j) => j !== i)].map((p, j) => ({ ...p, id: String(j) }));
    const problem = checkPeriod(next, others, null, today);
    setEditError(problem);
    if (problem) return;
    onChange(value.map((p, j) => (j === i ? next : p)).sort((a, b) => a.startsOn.localeCompare(b.startsOn)));
    setEditing(null);
  }

  const summary = summariseHistory([...existing, ...value], settings);
  const cycleWash = palette.blush;
  const cycleInk = palette.onBlush;
  const ink = palette.onBlush;

  return (
    <View style={{ gap: space.sm }}>
      <Label>PAST PERIODS · OPTIONAL</Label>
      <Segmented
        options={[
          { key: 'manual', label: 'Enter dates', icon: 'calendar-outline' },
          { key: 'paste', label: 'Paste text', icon: 'clipboard-outline' },
        ]}
        selectedKey={mode}
        onSelect={(key) => setMode(key === 'paste' ? 'paste' : 'manual')}
      />

      {mode === 'manual' ? (
        <>
          <Text variant="caption" tone="secondary">
            Tap the first day of each earlier period. Use the arrow to go back a month.
          </Text>
          <DayPicker today={today} selected={new Set(value.map((p) => p.startsOn))} onPick={toggle} />
          {tapNote ? (
            <Text variant="small" color={readableOn(colors.danger, colors.canvas)}>
              {tapNote}
            </Text>
          ) : null}
        </>
      ) : blocked ? (
        <Text variant="small" tone="secondary">
          Reading pasted text needs AI. Turn it on in Settings → AI features, or choose Enter dates.
        </Text>
      ) : (
        <View style={{ gap: space.sm }}>
          <Field
            label="Paste your history"
            value={notes}
            onChangeText={setNotes}
            placeholder={'3 Aug – 7 Aug\n1 Sep, 4 days\n29 Sep'}
            multiline
            clearable
            maxLength={4000}
          />
          <Text variant="caption" tone="secondary">
            Any wording works. Only this text is sent to AI, to read the dates.
          </Text>
          <SoftButton label={reading ? 'Reading…' : 'Fill the dates with AI'} icon="sparkles-outline" disabled={reading || !notes.trim()} onPress={() => void readNotes()} />
          {textOutcome ? (
            <Text variant="small" tone="secondary">
              {textOutcome}
            </Text>
          ) : null}
        </View>
      )}

      {value.length > 0 ? (
        <Surface padded={false} style={{ overflow: 'hidden' }}>
          {value.map((p, i) => {
            const open = editing?.startsOn === p.startsOn ? editing.field : null;
            return (
              <View key={p.startsOn} style={{ gap: space.sm, padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.hairline }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <DateInput label="First day" value={p.startsOn} active={open === 'start'} onPress={() => openInput(p.startsOn, 'start')} />
                  <DateInput label="Last day" value={p.endsOn} active={open === 'end'} onPress={() => openInput(p.startsOn, 'end')} />
                  <Pressable
                    onPress={() => remove(i)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove the period from ${short(p.startsOn)}`}
                    style={({ pressed }) => ({
                      width: 40,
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
                {open ? (
                  <>
                    {editError ? (
                      <Text variant="small" color={readableOn(colors.danger, colors.canvas)}>
                        {editError}
                      </Text>
                    ) : null}
                    <DayPicker
                      key={open}
                      today={today}
                      selected={new Set([open === 'end' && p.endsOn ? p.endsOn : p.startsOn])}
                      range={open === 'end' && p.endsOn ? { from: p.startsOn, to: p.endsOn } : undefined}
                      onPick={(day) => setInput(i, open, day)}
                    />
                  </>
                ) : null}
              </View>
            );
          })}
        </Surface>
      ) : null}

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

function DateInput({ label, value, active, onPress }: { label: string; value: string | null; active: boolean; onPress: () => void }) {
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const text = value ? `${short(value)} ${value.slice(0, 4)}` : 'Not set';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: active }}
      accessibilityLabel={`${label}: ${text}. Tap to change.`}
      style={{
        flex: 1,
        gap: 2,
        padding: space.sm,
        borderRadius: radius.md,
        borderWidth: active ? 1.5 : 1,
        borderColor: active ? palette.accent : colors.hairlineStrong,
        backgroundColor: active ? palette.blush : colors.surface,
      }}
    >
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
      <Text variant="small" tone={value ? 'ink' : 'secondary'} style={{ fontWeight: '700' }}>
        {text}
      </Text>
    </Pressable>
  );
}
