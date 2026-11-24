import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Label, Surface, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { HowToSteps, KindDot, useCycleData } from '~/features/cycle/components/CycleParts';
import { useCyclePalette } from '~/features/cycle/components/cycleVisual';
import { kindWord, legendKinds, type DayKind } from '~/features/cycle/logic/guide';
import { confidence, type Goal } from '~/features/cycle/logic/cycle';
import { CYCLE_TERMS, NOT_RELIABLE_WHEN, RESEARCH } from '~/features/cycle/logic/research';

type IconName = keyof typeof Ionicons.glyphMap;

/** What each icon on the calendar asks of you. */
const KIND_HELP: Record<DayKind, string> = {
  period: 'Bleeding days you logged.',
  expected: 'When bleeding will probably start and last. It can move.',
  best: 'The 2 days before ovulation. The best chance.',
  ovulation: 'The gold flower is the day an egg is probably released (ovulation). Pregnancy can happen on it and the days before. An estimate, often a few days out.',
  fertile: 'Pregnancy can happen on these days.',
  maybe: 'Less likely, but ovulation can move onto these days.',
  care: 'Treat as fertile. Use protection or do not have sex.',
  protect: 'Not the likeliest days, but none can be ruled out. Use protection.',
  low: 'A lower chance, worked out from logged cycles. Never zero.',
  late: 'The period is overdue, so these days cannot be worked out.',
  unknown: 'Nothing logged covers these days.',
};

/** How to use it, then the numbers, the research they rest on, and the terms agreed to. */
export default function CycleLearn() {
  const router = useRouter();
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const { model, profile } = useCycleData();
  const { blush: wash, onBlush: ink } = palette;
  const s = model?.stats;

  return (
    <Screen title="How to use" onBack={() => router.back()}>
      <View style={{ gap: space.sm }}>
        <Label>IN 3 STEPS</Label>
        <Surface>
          <HowToSteps />
        </Surface>
      </View>

      {model && profile ? (
        <View style={{ gap: space.sm }}>
          <Label>THE ICONS</Label>
          <Surface style={{ gap: space.md }}>
            {legendKinds(model, profile.goal as Goal).map((kind) => (
              <View key={kind} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                <KindDot kind={kind} goal={profile.goal as Goal} size={30} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{kindWord(kind, profile.goal as Goal)}</Text>
                  <Text variant="small" tone="secondary">
                    {KIND_HELP[kind]}
                  </Text>
                </View>
              </View>
            ))}
          </Surface>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>THE DATES WILL BE WRONG IF</Label>
        <Surface style={{ gap: space.sm }}>
          {NOT_RELIABLE_WHEN.map((line) => (
            <View key={line} style={{ flexDirection: 'row', gap: space.sm }}>
              <Ionicons name="alert-circle-outline" size={18} color={palette.accent} />
              <Text variant="small" style={{ flex: 1 }}>
                {line}
              </Text>
            </View>
          ))}
          <Text variant="caption" tone="secondary">
            Do not use these dates to avoid a pregnancy in any of these. Ask a doctor or nurse.
          </Text>
        </Surface>
      </View>

      {s ? (
        <View style={{ gap: space.sm }}>
          <Label>THE NUMBERS USED</Label>
          <Surface style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', gap: space.md }}>
              <Figure label="Cycle" value={`${s.estimate} days`} />
              <Figure label="Period" value={`${s.periodLength} days`} />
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
            Egg release (ovulation) is counted back from the next period: usually 12–14 days before it, and as few as 9 in very short cycles. That is about day 15 of a 28-day cycle. The 6 days ending on it are fertile and the last 3 are the best. The less regular the cycles, the more days might be fertile. A positive ovulation test moves the estimate.
          </Text>
          <Text variant="body" tone="secondary">
            For avoiding a pregnancy the window is wider on purpose, and every day needs protection when cycles are irregular, the period is late, or too little is logged. This is all worked out on your phone; AI only explains it when you ask.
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
            <Text variant="caption" tone="secondary">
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
