import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Label, Surface, Text } from '~/shared/components/ui';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { CYCLE_COLOR, useCycleData } from '~/features/cycle/components/CycleParts';
import { confidence } from '~/features/cycle/logic/cycle';
import { CYCLE_TERMS, RESEARCH } from '~/features/cycle/logic/research';

type IconName = keyof typeof Ionicons.glyphMap;

/** The numbers, the research they rest on, and the terms agreed to. */
export default function CycleLearn() {
  const router = useRouter();
  const { colors, mode, radius, space } = useTheme();
  const { model } = useCycleData();
  const wash = washFor(CYCLE_COLOR, mode);
  const ink = readableOn(CYCLE_COLOR, wash);
  const s = model?.stats;

  return (
    <Screen title="How it works" onBack={() => router.back()}>
      {s ? (
        <View style={{ gap: space.sm }}>
          <Label>THE NUMBERS USED</Label>
          <Surface style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', gap: space.md }}>
              <Figure label="Cycle" value={`${s.estimate} d`} />
              <Figure label="Period" value={`${s.periodLength} d`} />
              <Figure label="Logged" value={String(s.lengths.length)} caption="cycles" />
            </View>
            {s.shortest !== null ? (
              <Text variant="small" tone="secondary">{`Shortest ${s.shortest} days, longest ${s.longest} days${s.regular === null ? '' : s.regular ? ' — regular.' : ' — varies more than 7 days, so the window is wider.'}`}</Text>
            ) : null}
            {model ? (
              <Text variant="small" tone="secondary">
                {confidence(model).detail}
              </Text>
            ) : null}
          </Surface>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>HOW DAYLY WORKS IT OUT</Label>
        <Surface style={{ gap: space.sm }}>
          <Text variant="body">
            Ovulation is placed about 13 days before the next expected period. Each day then gets the chance found in the research below, spread out by how much the cycles vary. A positive ovulation test replaces the guess.
          </Text>
          <Text variant="body" tone="secondary">
            For avoiding a pregnancy the window is made wider on purpose, using the calendar rule (shortest cycle − 18 to longest cycle − 11). This is all worked out on your phone; AI only explains it when you ask.
          </Text>
        </Surface>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>WHAT THE RESEARCH SAYS</Label>
        {RESEARCH.map((r) => (
          <Surface key={r.title} style={{ gap: space.sm }}>
            <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
              <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={r.icon as IconName} size={18} color={ink} />
              </View>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {r.title}
              </Text>
            </View>
            <Text variant="body" tone="secondary">
              {r.body}
            </Text>
            <Text variant="caption" tone="muted">
              {r.source}
            </Text>
          </Surface>
        ))}
      </View>

      <View style={{ gap: space.sm }}>
        <Label>WHAT YOU AGREED TO</Label>
        <Surface padded={false} style={{ overflow: 'hidden' }}>
          {CYCLE_TERMS.map((t, i) => (
            <View key={t.title} style={{ flexDirection: 'row', gap: space.md, padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.hairline }}>
              <Ionicons name={t.icon as IconName} size={18} color={colors.inkSecondary} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{t.title}</Text>
                <Text variant="small" tone="secondary">
                  {t.body}
                </Text>
              </View>
            </View>
          ))}
        </Surface>
      </View>
    </Screen>
  );
}

function Figure({ label, value, caption }: { label: string; value: string; caption?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="figureLarge" style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
      {caption ? (
        <Text variant="caption" tone="muted">
          {caption}
        </Text>
      ) : null}
    </View>
  );
}
