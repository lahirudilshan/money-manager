import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Linking, Pressable, TextInput, View } from 'react-native';
import { Field } from '~/shared/components/forms';
import { BottomSheet, Button, Divider, GradientButton, Label, Segmented, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { reminderRepo } from '~/db/repositories/reminders';
import { useTheme } from '~/shared/theme/ThemeProvider';
import {
  HOUR,
  MINUTE,
  parseDays,
  parseMinutes,
  serialiseDays,
  serialiseMinutes,
  validateReminder,
  type AlertStyle,
  type RepeatKind,
} from '~/features/reminders/logic/reminders';
import { parseQuickAdd, type QuickAddResult } from '~/features/reminders/logic/quickAdd';
import { ALERT_INFO, describeEvery, describeLead, formatWhen, REPEAT_LABELS } from '~/features/reminders/logic/wording';
import {
  alarmAuthorization,
  alarmsSupported,
  defaultAlert,
  ensurePermissions,
  resyncReminders,
} from '~/features/reminders/services/reminderSync';
import { Chip, ChipRow, DateTimeField, OptionCards, REMINDERS_COLOR } from '~/features/reminders/components/ReminderParts';

const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const REPEATS: RepeatKind[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
const LEADS = [5, 15, 60, 1440, 10080];
const EVERY = [30, 60, 120, 180];
const NAG_EVERY = [1, 2, 5, 10, 15];
const NAG_COUNT = [3, 6, 10];
const SNOOZES = [5, 10, 15, 30];

/** The next whole 5 minutes, at least `ahead` from now. */
function roundedFrom(now: number, ahead: number): Date {
  const d = new Date(now + ahead);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5);
  return d;
}

function quickPresets(now: number): { label: string; at: Date }[] {
  const at = (days: number, h: number, m = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(h, m, 0, 0);
    return d;
  };
  const evening = at(0, 18);
  return [
    { label: 'In 10 min', at: roundedFrom(now, 10 * MINUTE) },
    { label: 'In 1 hour', at: roundedFrom(now, HOUR) },
    evening.getTime() > now + 15 * MINUTE ? { label: 'This evening', at: evening } : { label: 'Tonight 9 PM', at: at(0, 21) },
    { label: 'Tomorrow 9 AM', at: at(1, 9) },
  ].filter((p) => p.at.getTime() > now);
}

/**
 * New reminder, or edit one (`?id=`). `?q=` starts from a quick-add line,
 * `?copy=` from a finished reminder ("Use again").
 */
export default function ReminderForm() {
  const { colors, radius, space } = useTheme();
  const close = useModalClose();
  const params = useLocalSearchParams<{ id?: string; q?: string; copy?: string }>();
  const existing = useMemo(() => (params.id ? reminderRepo.byId(params.id) : undefined), [params.id]);
  const source = existing ?? (params.copy ? reminderRepo.byId(params.copy) : undefined);
  const now = useMemo(() => Date.now(), []);
  const fromQuick = useMemo(() => (params.q ? parseQuickAdd(params.q, now) : null), [params.q, now]);

  const initialStart = (() => {
    if (fromQuick?.startsAt) return new Date(fromQuick.startsAt);
    if (existing) return new Date(existing.startsAt);
    if (source) {
      // "Use again": same time of day, next time it comes round.
      const d = new Date(source.startsAt);
      const next = new Date(now);
      next.setHours(d.getHours(), d.getMinutes(), 0, 0);
      if (next.getTime() <= now) next.setDate(next.getDate() + 1);
      return next;
    }
    return roundedFrom(now, HOUR);
  })();
  const initialLength = source?.endsAt ? source.endsAt - source.startsAt : fromQuick?.endsAt && fromQuick.startsAt ? fromQuick.endsAt - fromQuick.startsAt : 0;

  const [title, setTitle] = useState(fromQuick?.title ?? source?.title ?? '');
  const [notes, setNotes] = useState(source?.notes ?? '');
  const [kind, setKind] = useState<'moment' | 'window'>(initialLength > 0 ? 'window' : 'moment');
  const [start, setStart] = useState<Date>(initialStart);
  const [end, setEnd] = useState<Date>(new Date(initialStart.getTime() + (initialLength || HOUR)));
  const [repeat, setRepeat] = useState<RepeatKind>((fromQuick?.repeat !== 'none' ? fromQuick?.repeat : undefined) ?? (source?.repeat as RepeatKind) ?? 'none');
  const [days, setDays] = useState<number[]>(fromQuick?.repeatDays.length ? fromQuick.repeatDays : parseDays(source?.repeatDays));
  const [everyMin, setEveryMin] = useState<number | null>(fromQuick?.everyMin ?? source?.everyMin ?? null);
  const [alert, setAlert] = useState<AlertStyle>((fromQuick?.alert ?? (source?.alert as AlertStyle | undefined)) ?? defaultAlert());
  const [nagEvery, setNagEvery] = useState(source?.nagEveryMin ?? 5);
  const [nagCount, setNagCount] = useState(source?.nagCount ?? 6);
  const [leads, setLeads] = useState<number[]>(parseMinutes(source?.leadMins));
  const [snooze, setSnooze] = useState(source?.snoozeMin ?? 10);
  const [showMore, setShowMore] = useState(Boolean(source && (source.leadMins || source.snoozeMin !== 10)));

  // Plain words typed into the name are read as they are typed.
  const reading: QuickAddResult | null = useMemo(() => {
    if (!title.trim() || existing) return null;
    const r = parseQuickAdd(title, Date.now());
    return r.understood.length && r.startsAt != null ? r : null;
  }, [title, existing]);

  function applyReading(r: QuickAddResult) {
    setTitle(r.title);
    if (r.startsAt != null) setStart(new Date(r.startsAt));
    if (r.endsAt != null && r.startsAt != null) {
      setKind('window');
      setEnd(new Date(r.endsAt));
    } else {
      setKind('moment');
    }
    if (r.repeat !== 'none') setRepeat(r.repeat);
    if (r.repeatDays.length) setDays(r.repeatDays);
    setEveryMin(r.everyMin);
    if (r.alert) setAlert(r.alert);
  }

  const startsAt = start.getTime();
  const endsAt = kind === 'window' ? end.getTime() : null;
  const every = kind === 'window' ? everyMin : null;
  const error = validateReminder({ title, startsAt, endsAt, repeat, everyMin: every, repeatUntil: null }, Date.now());
  const alarmNote =
    alert === 'alarm' && !alarmsSupported()
      ? 'This iPhone cannot ring app alarms (needs iOS 26). It will keep reminding instead.'
      : alert === 'alarm' && alarmAuthorization() === 'denied'
        ? 'Alarms are off for Dayly in Settings — it will keep reminding instead.'
        : null;

  async function save() {
    if (error) {
      Alert.alert('Not quite', error);
      return;
    }
    const fields = {
      title: title.trim(),
      notes: notes.trim() || null,
      startsAt,
      endsAt,
      repeat,
      repeatDays: repeat === 'weekly' ? serialiseDays(days.length ? days : [start.getDay()]) : null,
      everyMin: every,
      alert,
      nagEveryMin: nagEvery,
      nagCount,
      leadMins: serialiseMinutes(leads),
      snoozeMin: snooze,
    };
    if (existing) {
      const retimed =
        existing.startsAt !== fields.startsAt ||
        existing.endsAt !== fields.endsAt ||
        existing.repeat !== fields.repeat ||
        existing.repeatDays !== fields.repeatDays ||
        existing.everyMin !== fields.everyMin;
      reminderRepo.update(existing.id, {
        ...fields,
        // A new time starts afresh: nothing before it counts as missed.
        ...(retimed ? { activeFrom: Date.now(), ackedThrough: null, snoozedUntil: null, doneAt: null } : {}),
      });
    } else {
      reminderRepo.create({ ...fields, activeFrom: Date.now() });
    }
    const perms = await ensurePermissions(alert);
    await resyncReminders();
    close();
    const alarmOk = alert === 'alarm' && perms.alarms === 'authorized';
    if (!perms.notifications && !alarmOk) {
      setTimeout(
        () =>
          Alert.alert('Notifications are off', 'Saved — but it cannot reach you until notifications for Dayly are on in Settings.', [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: () => void Linking.openSettings() },
          ]),
        400,
      );
    }
  }

  function remove() {
    if (!existing) return;
    Alert.alert(`Delete "${existing.title}"?`, 'Its alarms and notifications go too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          reminderRepo.remove(existing.id);
          void resyncReminders();
          close();
        },
      },
    ]);
  }

  const history = useMemo(() => (existing ? reminderRepo.events(existing.id, 8) : []), [existing]);
  const presets = useMemo(() => quickPresets(now), [now]);

  const section = (label: string, children: React.ReactNode, aside?: string) => (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Label>{label}</Label>
        {aside ? (
          <Text variant="caption" tone="secondary">
            {aside}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={close}
      title={existing ? 'Edit reminder' : 'New reminder'}
      icon="alarm-outline"
      iconColor={REMINDERS_COLOR}
      footer={<GradientButton label={existing ? 'Save reminder' : 'Add reminder'} icon="checkmark" disabled={Boolean(error)} onPress={() => void save()} />}
    >
      {/* What */}
      <View style={{ gap: space.sm }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            paddingHorizontal: space.lg,
            borderRadius: radius.lg,
            backgroundColor: colors.surface,
            borderWidth: 1.5,
            borderColor: title.trim() ? colors.accent : colors.hairlineStrong,
          }}
        >
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="What to remember — “Call the bank at 3”"
            placeholderTextColor={colors.inkFaint}
            autoFocus={!existing && !params.q && !params.copy}
            returnKeyType="done"
            accessibilityLabel="Reminder"
            style={{ flex: 1, paddingVertical: space.lg, fontSize: 19, fontWeight: '700', color: colors.ink }}
          />
        </View>
        {reading ? (
          <Pressable
            onPress={() => applyReading(reading)}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.sm,
              padding: space.md,
              borderRadius: radius.md,
              backgroundColor: pressed ? colors.surfaceSunken : colors.accentSoft,
            })}
          >
            <Ionicons name="flash" size={18} color={colors.accentInk} />
            <View style={{ flex: 1 }}>
              <Text variant="small" color={colors.accentInk} style={{ fontWeight: '800' }}>
                {`Set for ${formatWhen({ at: reading.startsAt!, end: reading.endsAt }, Date.now())}`}
              </Text>
              <Text variant="caption" tone="secondary">
                {`Read from “${reading.understood.join(' ')}” · tap to use`}
              </Text>
            </View>
          </Pressable>
        ) : null}
        <Field label="Notes" value={notes} onChangeText={setNotes} placeholder="Shown on the alert (optional)" multiline />
      </View>

      {/* When */}
      {section(
        'WHEN',
        <View style={{ gap: space.sm }}>
          <Segmented
            options={[
              { key: 'moment', label: 'At a time', icon: 'time-outline' },
              { key: 'window', label: 'Time window', icon: 'hourglass-outline' },
            ]}
            selectedKey={kind}
            onSelect={(k) => {
              setKind(k as 'moment' | 'window');
              if (k === 'window' && end.getTime() <= start.getTime()) setEnd(new Date(start.getTime() + HOUR));
            }}
          />
          {kind === 'moment' && !existing ? (
            <ChipRow>
              {presets.map((p) => (
                <Chip key={p.label} label={p.label} selected={Math.abs(p.at.getTime() - startsAt) < MINUTE} onPress={() => setStart(p.at)} />
              ))}
            </ChipRow>
          ) : null}
          <Surface>
            <View style={{ gap: space.xs }}>
              <DateTimeField
                label={kind === 'window' ? 'From' : 'At'}
                value={start}
                onChange={(d) => {
                  const length = end.getTime() - start.getTime();
                  setStart(d);
                  if (kind === 'window') setEnd(new Date(d.getTime() + (length > 0 ? length : HOUR)));
                }}
              />
              {kind === 'window' ? (
                <>
                  <Divider />
                  <DateTimeField label="Until" value={end} onChange={setEnd} minimumDate={start} />
                </>
              ) : null}
            </View>
          </Surface>
          {kind === 'window' ? (
            <Text variant="caption" tone="secondary">
              {alert === 'nag'
                ? `Reminds you at the start, every ${nagEvery} min while it is open, and once more 10 min before it closes.`
                : alert === 'alarm'
                  ? 'Rings at the start until you tap Got it.'
                  : 'One notification when it opens.'}
            </Text>
          ) : null}
        </View>,
      )}

      {/* Repeat */}
      {section(
        'REPEAT',
        <View style={{ gap: space.sm }}>
          <ChipRow>
            {REPEATS.map((r) => (
              <Chip key={r} label={REPEAT_LABELS[r]} selected={repeat === r} onPress={() => setRepeat(r)} />
            ))}
          </ChipRow>
          {repeat === 'weekly' ? (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              {WEEKDAY_LETTERS.map((letter, d) => {
                const on = (days.length ? days : [start.getDay()]).includes(d);
                return (
                  <Pressable
                    key={d}
                    onPress={() => {
                      const current = days.length ? days : [start.getDay()];
                      const next = on ? current.filter((x) => x !== d) : [...current, d];
                      setDays(next.length ? next.sort() : current);
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={WEEKDAY_NAMES[d]}
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: on ? colors.accent : colors.surfaceSunken,
                    }}
                  >
                    <Text variant="bodyStrong" color={on ? colors.inkInverse : colors.inkSecondary}>
                      {letter}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {kind === 'window' ? (
            <View style={{ gap: space.sm }}>
              <Text variant="small" tone="secondary">
                Inside the window
              </Text>
              <ChipRow>
                <Chip label="Just once" selected={everyMin == null} onPress={() => setEveryMin(null)} />
                {EVERY.map((m) => (
                  <Chip key={m} label={describeEvery(m)} selected={everyMin === m} onPress={() => setEveryMin(m)} />
                ))}
              </ChipRow>
              {everyMin ? (
                <Text variant="caption" tone="secondary">
                  {`Each one is its own reminder — ${Math.floor((end.getTime() - start.getTime()) / (everyMin * MINUTE)) + 1} in the window. Good for water, medicine or stretching.`}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>,
      )}

      {/* How */}
      {section(
        'HOW IT REMINDS YOU',
        <View style={{ gap: space.sm }}>
          <OptionCards
            options={(['alarm', 'nag', 'gentle'] as const).map((id) => ({
              id,
              label: ALERT_INFO[id].label,
              line: ALERT_INFO[id].line,
              icon: ALERT_INFO[id].icon as keyof typeof Ionicons.glyphMap,
              note: id === 'alarm' && alert === 'alarm' ? alarmNote : null,
            }))}
            value={alert}
            onChange={setAlert}
          />
          {alert === 'nag' || (alert === 'alarm' && alarmNote) ? (
            <View style={{ gap: space.sm }}>
              <Text variant="small" tone="secondary">
                Comes back every
              </Text>
              <ChipRow>
                {NAG_EVERY.map((m) => (
                  <Chip key={m} label={`${m} min`} selected={nagEvery === m} onPress={() => setNagEvery(m)} />
                ))}
              </ChipRow>
              <Text variant="small" tone="secondary">
                Up to
              </Text>
              <ChipRow>
                {NAG_COUNT.map((n) => (
                  <Chip key={n} label={`${n} times`} selected={nagCount === n} onPress={() => setNagCount(n)} />
                ))}
              </ChipRow>
            </View>
          ) : null}
        </View>,
      )}

      {/* More */}
      {showMore ? (
        <>
          {section(
            'EARLY WARNINGS',
            <ChipRow>
              {LEADS.map((m) => (
                <Chip
                  key={m}
                  label={describeLead(m)}
                  selected={leads.includes(m)}
                  onPress={() => setLeads((l) => (l.includes(m) ? l.filter((x) => x !== m) : [...l, m]))}
                />
              ))}
            </ChipRow>,
            leads.length ? `${leads.length} quiet heads-up${leads.length > 1 ? 's' : ''}` : 'None',
          )}
          {section(
            'SNOOZE FOR',
            <ChipRow>
              {SNOOZES.map((m) => (
                <Chip key={m} label={`${m} min`} selected={snooze === m} onPress={() => setSnooze(m)} />
              ))}
            </ChipRow>,
          )}
        </>
      ) : (
        <Pressable onPress={() => setShowMore(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Ionicons name="options-outline" size={18} color={colors.accentInk} />
          <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
            Early warnings and snooze
          </Text>
        </Pressable>
      )}

      {history.length ? (
        section(
          'WHAT HAPPENED',
          <Surface>
            <View style={{ gap: space.sm }}>
              {history.map((e) => {
                const late = e.kind === 'gotit' && e.source !== 'alarm' ? Math.round((e.at - e.occurrenceAt) / MINUTE) : null;
                const what = { gotit: 'Got it', snooze: 'Snoozed', done: 'Done', skip: 'Skipped', cleared: 'Cleared as missed' }[e.kind] ?? e.kind;
                const from = { app: 'in the app', notification: 'from the notification', alarm: 'from the alarm' }[e.source] ?? '';
                return (
                  <View key={e.id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
                    <Text variant="small" style={{ flex: 1 }}>
                      {`${what} ${from}`}
                      {late != null && late > 0 ? (
                        <Text variant="small" tone="secondary">{` · ${late < 60 ? `${late} min` : `${Math.round(late / 60)} h`} after`}</Text>
                      ) : null}
                    </Text>
                    <Text variant="caption" tone="secondary">
                      {formatWhen({ at: e.at, end: null }, Date.now())}
                    </Text>
                  </View>
                );
              })}
            </View>
          </Surface>,
        )
      ) : null}

      {existing ? <Button label="Delete reminder" variant="danger" icon="trash-outline" onPress={remove} /> : null}
    </BottomSheet>
  );
}

