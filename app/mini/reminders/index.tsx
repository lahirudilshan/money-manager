import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, Switch, TextInput, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Button, Divider, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { reminderRepo } from '~/db/repositories/reminders';
import { settingsRepo, SETTINGS_KEYS } from '~/db/repositories/settings';
import { requestNotificationPermission } from '~/shared/lib/notifications';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { groupReminders, serialiseDays, type ReminderStatus } from '~/features/reminders/logic/reminders';
import { parseQuickAdd } from '~/features/reminders/logic/quickAdd';
import { ALERT_INFO, describeRepeat, formatClock, formatWhen } from '~/features/reminders/logic/wording';
import {
  alarmAuthorization,
  alarmsSupported,
  answerReminder,
  defaultAlert,
  ensurePermissions,
  requestAlarmAuthorization,
  resyncReminders,
  snoozeReminder,
} from '~/features/reminders/services/reminderSync';
import { Chip, ChipRow, REMINDERS_COLOR, ReminderRow, useReminders, type ReminderItem } from '~/features/reminders/components/ReminderParts';

const EXAMPLES = ['Call mum tomorrow 7pm', 'Drink water every 2 hours 9am to 5pm', 'Pick up kids between 2 and 3pm', 'Pay rent every month'];

/**
 * Reminders home: what is ringing, what was missed, what is next — and a quick
 * add line that understands plain words.
 */
export default function RemindersHome() {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const { items, now, reload } = useReminders();
  const [quick, setQuick] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [perm, setPerm] = useState(() => ({ alarms: alarmAuthorization() }));
  const [live, setLive] = useState(() => settingsRepo.get(SETTINGS_KEYS.remindersLiveActivity) !== 'off');

  useFocusEffect(
    useCallback(() => {
      setPerm({ alarms: alarmAuthorization() });
      void resyncReminders().then(reload);
    }, [reload]),
  );

  const groups = useMemo(() => groupReminders(items, now), [items, now]);
  const parsed = useMemo(() => (quick.trim() ? parseQuickAdd(quick, now) : null), [quick, now]);
  const quickReady = Boolean(parsed?.title && parsed.startsAt != null && (parsed.endsAt ?? parsed.startsAt) > now);

  async function addQuick() {
    if (!parsed) return;
    if (!quickReady) {
      router.push(`/mini/reminders/edit?q=${encodeURIComponent(quick.trim())}`);
      setQuick('');
      return;
    }
    const alert = parsed.alert ?? defaultAlert();
    reminderRepo.create({
      title: parsed.title,
      startsAt: parsed.startsAt!,
      endsAt: parsed.endsAt,
      repeat: parsed.repeat,
      repeatDays: serialiseDays(parsed.repeatDays),
      everyMin: parsed.everyMin,
      alert,
      activeFrom: Date.now(),
    });
    setQuick('');
    await ensurePermissions(alert);
    await resyncReminders();
    setPerm({ alarms: alarmAuthorization() });
    reload();
  }

  async function act(fn: () => Promise<void>) {
    await fn();
    reload();
  }

  function actions(item: ReminderItem, status: ReminderStatus) {
    const occ = 'occ' in status ? status.occ : null;
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
      { text: 'Edit', onPress: () => router.push(`/mini/reminders/edit?id=${item.spec.id}`) },
    ];
    if (status.kind === 'upcoming' && occ && item.spec.repeat !== 'none') {
      buttons.push({ text: 'Skip the next one', onPress: () => void act(() => answerReminder(item.spec.id, occ.at, 'skip')) });
    }
    if (status.kind === 'upcoming' && occ && item.spec.repeat === 'none') {
      buttons.push({ text: 'Mark as done', onPress: () => void act(() => answerReminder(item.spec.id, occ.at, 'done')) });
    }
    if (item.spec.repeat !== 'none' && status.kind !== 'done') {
      buttons.push({
        text: 'Stop repeating',
        onPress: () => {
          reminderRepo.update(item.spec.id, { doneAt: Date.now() });
          void act(resyncReminders);
        },
      });
    }
    if (status.kind === 'done') {
      buttons.push({ text: 'Use again', onPress: () => router.push(`/mini/reminders/edit?copy=${item.spec.id}`) });
    }
    buttons.push({
      text: 'Delete',
      style: 'destructive',
      onPress: () =>
        Alert.alert(`Delete "${item.spec.title}"?`, 'Its alarms and notifications go too.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              reminderRepo.remove(item.spec.id);
              void act(resyncReminders);
            },
          },
        ]),
    });
    buttons.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert(item.spec.title, occ ? formatWhen(occ, now) : undefined, buttons);
  }

  async function tryAlarm() {
    let auth = alarmAuthorization();
    if (alarmsSupported() && auth === 'notDetermined') auth = await requestAlarmAuthorization();
    const granted = await requestNotificationPermission();
    const useAlarm = alarmsSupported() && auth === 'authorized';
    if (!useAlarm && !granted) {
      Alert.alert('Notifications are off', 'Turn on notifications for Dayly in Settings so reminders can reach you.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => void Linking.openSettings() },
      ]);
      return;
    }
    const at = Date.now() + 15_000;
    reminderRepo.create({
      title: 'Test reminder',
      notes: 'This is how a Dayly reminder gets through. Tap Got it to stop it.',
      startsAt: at,
      alert: useAlarm ? 'alarm' : 'nag',
      nagEveryMin: 1,
      nagCount: 3,
      activeFrom: Date.now(),
    });
    await resyncReminders();
    setPerm({ alarms: alarmAuthorization() });
    reload();
    Alert.alert(
      'Rings in 15 seconds',
      useAlarm
        ? 'Lock the phone to see it ring like an alarm — even on silent. Tap Got it or slide to stop.'
        : 'Lock the phone or leave the app. Press and hold the notification for Got it and Snooze.',
    );
  }

  const ringing = groups.now;

  return (
    <Screen
      title="Reminders"
      onBack={() => router.back()}
      footer={<GradientButton label="New reminder" icon="add" onPress={() => router.push('/mini/reminders/edit')} />}
    >
      {/* Quick add — plain words in, a reminder out. */}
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
            borderColor: quick.trim() ? colors.accent : colors.hairlineStrong,
          }}
        >
          <Ionicons name="flash-outline" size={20} color={quick.trim() ? colors.accentInk : colors.inkMuted} />
          <TextInput
            value={quick}
            onChangeText={setQuick}
            placeholder="Type it: “Call mum tomorrow 7pm”"
            placeholderTextColor={colors.inkFaint}
            returnKeyType="done"
            onSubmitEditing={() => void addQuick()}
            accessibilityLabel="Quick add a reminder"
            style={{ flex: 1, paddingVertical: space.md, fontSize: 16, fontWeight: '600', color: colors.ink }}
          />
          {quick ? (
            <Pressable onPress={() => setQuick('')} hitSlop={10} accessibilityLabel="Clear">
              <Ionicons name="close-circle" size={20} color={colors.inkMuted} />
            </Pressable>
          ) : null}
        </View>
        {parsed && quick.trim() ? (
          <Surface>
            <View style={{ gap: space.sm }}>
              <Text variant="bodyStrong">{parsed.title || 'Add a name'}</Text>
              <Text variant="caption" tone="secondary">
                {parsed.startsAt != null
                  ? [
                      formatWhen({ at: parsed.startsAt, end: parsed.endsAt }, now),
                      parsed.repeat !== 'none' || parsed.everyMin
                        ? describeRepeat({ ...parsed, startsAt: parsed.startsAt, repeatDays: parsed.repeatDays })
                        : null,
                      ALERT_INFO[parsed.alert ?? defaultAlert()].label,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Add a time — “at 6pm”, “tomorrow”, “in 20 min”, “every Monday”'}
              </Text>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button
                  label={quickReady ? 'Add reminder' : 'Set the time'}
                  icon={quickReady ? 'checkmark' : 'time-outline'}
                  size="sm"
                  onPress={() => void addQuick()}
                  style={{ flex: 1 }}
                />
                <Button
                  label="More options"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    router.push(`/mini/reminders/edit?q=${encodeURIComponent(quick.trim())}`);
                    setQuick('');
                  }}
                  style={{ flex: 1 }}
                />
              </View>
            </View>
          </Surface>
        ) : null}
        {!quick && items.length === 0 ? (
          <ChipRow>
            {EXAMPLES.map((e) => (
              <Chip key={e} label={e} selected={false} onPress={() => setQuick(e)} />
            ))}
          </ChipRow>
        ) : null}
      </View>

      {perm.alarms === 'denied' ? (
        <Surface>
          <View style={{ gap: space.sm }}>
            <Text variant="bodyStrong">Alarms are turned off for Dayly</Text>
            <Text variant="caption" tone="secondary">
              Reminders set to Alarm keep reminding with notifications instead. Turn on Alarms & Timers for Dayly in Settings to have them ring.
            </Text>
            <Button label="Open Settings" variant="secondary" size="sm" icon="settings-outline" onPress={() => void Linking.openSettings()} />
          </View>
        </Surface>
      ) : null}

      {/* Ringing now — the thing to answer. */}
      {ringing.length ? (
        <View style={{ gap: space.sm }}>
          <Label>RINGING NOW</Label>
          {ringing.map((r) => {
            const occ = r.status.kind === 'now' ? r.status.occ : null;
            if (!occ) return null;
            return (
              <Surface key={r.spec.id} style={{ borderColor: colors.danger, borderWidth: 1.5 }}>
                <View style={{ gap: space.md }}>
                  <Pressable onPress={() => router.push(`/mini/reminders/ring?id=${r.spec.id}&occ=${occ.at}`)} style={{ gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                      <Ionicons name="alarm" size={18} color={colors.danger} />
                      <Text variant="label" color={colors.danger}>
                        {occ.end ? `UNTIL ${formatClock(occ.end)}` : `SINCE ${formatClock(occ.at)}`}
                      </Text>
                    </View>
                    <Text variant="heading">{r.spec.title}</Text>
                    {r.spec.notes ? (
                      <Text variant="small" tone="secondary">
                        {r.spec.notes}
                      </Text>
                    ) : null}
                  </Pressable>
                  <View style={{ flexDirection: 'row', gap: space.sm }}>
                    <Button
                      label="Got it"
                      variant="success"
                      icon="checkmark"
                      onPress={() => void act(() => answerReminder(r.spec.id, occ.at, 'gotit'))}
                      style={{ flex: 1 }}
                    />
                    <Button
                      label={`Snooze ${r.spec.snoozeMin} min`}
                      variant="secondary"
                      icon="moon-outline"
                      onPress={() => void act(() => snoozeReminder(r.spec.id, occ.at, r.spec.snoozeMin))}
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              </Surface>
            );
          })}
        </View>
      ) : null}

      {groups.missed.length ? (
        <View style={{ gap: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Label>MISSED</Label>
            <Pressable
              onPress={() => void act(async () => {
                for (const r of groups.missed) await answerReminder(r.spec.id, null, 'cleared');
              })}
              hitSlop={8}
            >
              <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
                Clear all
              </Text>
            </Pressable>
          </View>
          <Surface padded={false}>
            {groups.missed.map((r, i) => (
              <View key={r.spec.id}>
                {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <ReminderRow
                  item={r}
                  status={r.status}
                  now={now}
                  onPress={() => router.push(`/mini/reminders/edit?id=${r.spec.id}`)}
                  onLongPress={() => actions(r, r.status)}
                  trailing={
                    <Button label="Got it" size="sm" variant="secondary" onPress={() => void act(() => answerReminder(r.spec.id, null, 'gotit'))} />
                  }
                />
              </View>
            ))}
          </Surface>
        </View>
      ) : null}

      {[
        { label: 'LATER TODAY', list: groups.today },
        { label: 'COMING UP', list: groups.upcoming },
      ].map((section) =>
        section.list.length ? (
          <View key={section.label} style={{ gap: space.sm }}>
            <Label>{section.label}</Label>
            <Surface padded={false}>
              {section.list.map((r, i) => (
                <View key={r.spec.id}>
                  {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                  <ReminderRow
                    item={r}
                    status={r.status}
                    now={now}
                    onPress={() => router.push(`/mini/reminders/edit?id=${r.spec.id}`)}
                    onLongPress={() => actions(r, r.status)}
                  />
                </View>
              ))}
            </Surface>
          </View>
        ) : null,
      )}

      {items.length === 0 ? (
        <Surface>
          <View style={{ gap: space.md, alignItems: 'flex-start' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Ionicons name="alarm-outline" size={22} color={REMINDERS_COLOR} />
              <Text variant="heading">Reminders you cannot miss</Text>
            </View>
            {[
              ['alarm-outline', 'Rings like an alarm until you tap Got it — even on silent or in Focus.'],
              ['time-outline', 'A time, or a window: “between 2 and 5” keeps nudging until it closes.'],
              ['repeat-outline', 'Repeats the Reminders app cannot do: every 2 hours, 9 to 5.'],
              ['notifications-outline', 'Several early warnings: a day before and an hour before.'],
              ['phone-portrait-outline', 'A lock screen widget and countdown for what is next.'],
            ].map(([icon, line]) => (
              <View key={line} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' }}>
                <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={18} color={colors.inkSecondary} style={{ marginTop: 1 }} />
                <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                  {line}
                </Text>
              </View>
            ))}
            <Button label="Try it: ring in 15 seconds" variant="secondary" icon="play-outline" onPress={() => void tryAlarm()} />
          </View>
        </Surface>
      ) : null}

      {groups.done.length ? (
        <View style={{ gap: space.sm }}>
          <Pressable onPress={() => setShowDone((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <Label>{`DONE · ${groups.done.length}`}</Label>
            <Ionicons name={showDone ? 'chevron-up' : 'chevron-down'} size={14} color={colors.inkMuted} />
          </Pressable>
          {showDone ? (
            <Surface padded={false}>
              {groups.done.slice(0, 20).map((r, i) => (
                <View key={r.spec.id}>
                  {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                  <ReminderRow item={r} status={r.status} now={now} onPress={() => actions(r, r.status)} onLongPress={() => actions(r, r.status)} />
                </View>
              ))}
            </Surface>
          ) : null}
        </View>
      ) : null}

      {items.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>ON YOUR PHONE</Label>
          <Surface>
            <View style={{ gap: space.md }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong">Countdown on the lock screen</Text>
                  <Text variant="caption" tone="secondary">
                    The next reminder within 8 hours, counting down.
                  </Text>
                </View>
                <Switch
                  value={live}
                  onValueChange={(on) => {
                    setLive(on);
                    settingsRepo.set(SETTINGS_KEYS.remindersLiveActivity, on ? 'on' : 'off');
                    void resyncReminders();
                  }}
                  accessibilityLabel="Countdown on the lock screen"
                />
              </View>
              <Divider />
              <View style={{ gap: 2 }}>
                <Text variant="bodyStrong">Add the widget</Text>
                <Text variant="caption" tone="secondary">
                  Touch and hold the home screen or lock screen, tap Edit, then Add widget, and pick Dayly.
                </Text>
              </View>
              <Divider />
              <Pressable onPress={() => void tryAlarm()} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Ionicons name="play-circle-outline" size={20} color={colors.accentInk} />
                <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
                  Test: ring in 15 seconds
                </Text>
              </Pressable>
            </View>
          </Surface>
          <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
            Long press a reminder to skip, finish or delete it.
          </Text>
        </View>
      ) : null}
    </Screen>
  );
}

