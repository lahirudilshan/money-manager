import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, GradientButton, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { reminderRepo } from '~/db/repositories/reminders';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { isHandled, reminderStatus } from '~/features/reminders/logic/reminders';
import { describeRepeat, formatClock, formatWhen } from '~/features/reminders/logic/wording';
import { answerReminder, setRingScreenOpen, snoozeReminder, toSpec } from '~/features/reminders/services/reminderSync';
import { REMINDERS_COLOR } from '~/features/reminders/components/ReminderParts';

/**
 * A reminder ringing while the app is open — or opened from its notification.
 * One big "Got it", and snooze. The phone buzzes until it is answered.
 */
export default function RingScreen() {
  const { colors, radius, space } = useTheme();
  const close = useModalClose();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; occ?: string }>();
  const row = useMemo(() => (params.id ? reminderRepo.byId(params.id) : undefined), [params.id]);
  const spec = row ? toSpec(row) : null;
  const now = Date.now();

  // The occurrence asked for, or whatever this reminder is doing right now.
  const occ = useMemo(() => {
    if (!spec) return null;
    const at = Number(params.occ);
    if (Number.isFinite(at) && at > 0) return { reminderId: spec.id, at, end: spec.endsAt != null ? at + (spec.endsAt - spec.startsAt) : null };
    const status = reminderStatus(spec, now);
    return 'occ' in status ? status.occ : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, params.occ]);

  const answered = spec && occ ? isHandled(spec, occ) : true;
  const future = occ ? occ.at > now + 30_000 : false;
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRingScreenOpen(true);
    return () => setRingScreenOpen(false);
  }, []);

  // Buzz until answered (not for one opened early from an early warning).
  useEffect(() => {
    if (answered || future) return;
    Vibration.vibrate([0, 600, 900], true);
    return () => Vibration.cancel();
  }, [answered, future]);

  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (answered) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 700, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [answered, pulse]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    Vibration.cancel();
    await fn();
    close();
  }

  if (!spec || !occ) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg }}>
        <Text variant="heading">This reminder is gone</Text>
        <Button label="Close" variant="secondary" onPress={close} />
      </View>
    );
  }

  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] });

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.canvas,
        paddingTop: insets.top + space.lg,
        paddingBottom: insets.bottom + space.lg,
        paddingHorizontal: space.lg,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <Pressable
          onPress={close}
          accessibilityLabel="Close"
          hitSlop={10}
          style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceSunken }}
        >
          <Ionicons name="close" size={20} color={colors.inkSecondary} />
        </Pressable>
      </View>

      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg }}>
        <Animated.View
          style={{
            width: 112,
            height: 112,
            borderRadius: radius.xl + 16,
            backgroundColor: answered ? colors.completed : REMINDERS_COLOR,
            alignItems: 'center',
            justifyContent: 'center',
            transform: [{ scale }],
          }}
        >
          <Ionicons name={answered ? 'checkmark' : 'alarm'} size={56} color="#FFFFFF" />
        </Animated.View>
        <Text variant="label" tone="muted">
          {answered ? 'ANSWERED' : future ? 'COMING UP' : occ.end ? `UNTIL ${formatClock(occ.end)}` : formatClock(occ.at)}
        </Text>
        <Text variant="display" style={{ textAlign: 'center' }}>
          {spec.title}
        </Text>
        {spec.notes ? (
          <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
            {spec.notes}
          </Text>
        ) : null}
        <Text variant="small" tone="secondary" style={{ textAlign: 'center' }}>
          {[formatWhen(occ, now), spec.repeat !== 'none' || spec.everyMin ? describeRepeat(spec) : null].filter(Boolean).join(' · ')}
        </Text>
      </View>

      {answered ? (
        <Button label="Close" variant="secondary" onPress={close} />
      ) : (
        <View style={{ gap: space.sm }}>
          <GradientButton label={future ? 'Done already' : 'Got it'} icon="checkmark" disabled={busy} onPress={() => void run(() => answerReminder(spec.id, occ.at, future ? 'done' : 'gotit'))} />
          {!future ? (
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                label={`Snooze ${spec.snoozeMin} min`}
                variant="secondary"
                icon="moon-outline"
                disabled={busy}
                onPress={() => void run(() => snoozeReminder(spec.id, occ.at, spec.snoozeMin))}
                style={{ flex: 1 }}
              />
              <Button
                label="In 1 hour"
                variant="secondary"
                icon="time-outline"
                disabled={busy}
                onPress={() => void run(() => snoozeReminder(spec.id, occ.at, 60))}
                style={{ flex: 1 }}
              />
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}
