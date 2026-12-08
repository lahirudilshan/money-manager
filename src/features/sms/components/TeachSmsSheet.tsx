import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { BottomSheet, Button, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import {
  amountChoices,
  dateChoices,
  type DateChoice,
  type UserAnswer,
} from '~/features/sms/logic/userTeach';

type What = 'bill' | 'out' | 'in';

const KINDS: { what: What; title: string; body: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { what: 'bill', title: 'A bill to pay', body: 'A reminder or bill — money you owe, not paid yet', icon: 'notifications-outline' },
  { what: 'out', title: 'Money went out', body: 'A payment, purchase or transfer from your account', icon: 'arrow-up-circle-outline' },
  { what: 'in', title: 'Money came in', body: 'Salary, a refund or a transfer to you', icon: 'arrow-down-circle-outline' },
];

/**
 * "Tell Dayly what it is" — for a message Smart Detect could not read.
 *
 * Three taps, no typing: what kind of message, which figure is the amount,
 * which date matters. Smart Detect learns the format from the answer, so the
 * next message like it is read on its own. See features/sms/logic/userTeach.
 */
export function TeachSmsSheet({
  raw,
  visible,
  onClose,
  onTeach,
}: {
  raw: string;
  visible: boolean;
  onClose: () => void;
  onTeach: (answer: UserAnswer) => void;
}) {
  const { colors, space, radius } = useTheme();
  const amounts = useMemo(() => amountChoices(raw), [raw]);
  const dates = useMemo(() => dateChoices(raw), [raw]);
  const [what, setWhat] = useState<What | null>(null);
  const [amountIndex, setAmountIndex] = useState<number | null>(null);
  const [date, setDate] = useState<DateChoice | null>(null);

  const close = () => {
    setWhat(null);
    setAmountIndex(null);
    setDate(null);
    onClose();
  };
  // One figure or one date needs no question — it is already picked.
  const pickedAmount = amountIndex ?? (amounts.length === 1 ? amounts[0].index : null);
  const pickedDate = date ?? (dates.length === 1 ? dates[0] : null);
  const ready = what !== null && pickedAmount !== null;

  const chip = (selected: boolean) => ({
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: selected ? colors.accent : colors.hairline,
    backgroundColor: selected ? colors.accentSoft : colors.surface,
  });

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title="What is this message?"
      icon="school-outline"
      iconColor={colors.accent}
      scroll
      footer={
        <Button
          label="Teach Smart Detect"
          icon="checkmark"
          disabled={!ready}
          onPress={() => {
            if (!ready) return;
            onTeach(
              what === 'bill'
                ? { what: 'bill', amountIndex: pickedAmount!, date: pickedDate }
                : { what: 'moved', direction: what === 'out' ? 'debit' : 'credit', amountIndex: pickedAmount!, date: pickedDate },
            );
            close();
          }}
        />
      }
    >
      <View style={{ gap: space.lg }}>
        <Text
          variant="caption"
          tone="muted"
          style={{ padding: space.sm, borderRadius: radius.sm, backgroundColor: colors.surfaceSunken }}
        >
          {raw}
        </Text>

        <View style={{ gap: space.sm }}>
          {KINDS.map((kind) => {
            const selected = what === kind.what;
            return (
              <Pressable
                key={kind.what}
                onPress={() => setWhat(kind.what)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${kind.title}. ${kind.body}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  padding: space.md,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.hairline,
                  backgroundColor: selected ? colors.accentSoft : colors.surface,
                }}
              >
                <Ionicons name={kind.icon} size={22} color={selected ? colors.accent : colors.inkMuted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong">{kind.title}</Text>
                  <Text variant="small" tone="muted">
                    {kind.body}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {what ? (
          <View style={{ gap: space.sm }}>
            <Text variant="bodyStrong">{what === 'bill' ? 'How much is owed?' : 'How much moved?'}</Text>
            {amounts.length === 0 ? (
              <Text variant="small" tone="muted">
                No amount found in this message — it can’t be taught. Dismiss it, or add it by hand.
              </Text>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {amounts.map((a) => (
                  <Pressable
                    key={a.index}
                    onPress={() => setAmountIndex(a.index)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: pickedAmount === a.index }}
                    style={chip(pickedAmount === a.index)}
                  >
                    <Text variant="bodyStrong">{a.label}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        ) : null}

        {what && dates.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Text variant="bodyStrong">{what === 'bill' ? 'Pay by which date?' : 'Which date did it happen?'}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              {dates.map((d) => (
                <Pressable
                  key={d.start}
                  onPress={() => setDate(d)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: pickedDate?.start === d.start }}
                  style={chip(pickedDate?.start === d.start)}
                >
                  <Text variant="bodyStrong">{d.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {what ? (
          <Text variant="small" tone="muted">
            Smart Detect learns this message’s layout on your phone, so the next one like it is read by itself.
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}
