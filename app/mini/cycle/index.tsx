import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Button, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { settingsRepo } from '~/db/repositories/settings';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import {
  Bloom,
  CYCLE_COLOR,
  CycleCalendar,
  CycleRing,
  InfoTile,
  OVULATION_COLOR,
  PERIOD_COLOR,
  useCycleData,
} from '~/features/cycle/components/CycleParts';
import { bestDays, cautionDays, confidence, dayNumber, type Goal } from '~/features/cycle/logic/cycle';
import type { CycleInsight } from '~/features/cycle/logic/cycleAi';
import { short } from '~/features/cycle/logic/reminders';
import { CYCLE_CONSENT_SETTING, CYCLE_TERMS, encodeCycleConsent } from '~/features/cycle/logic/research';
import { LEVEL_WORD, Possessive, todayLine, type Relation } from '~/features/cycle/logic/wording';
import { askCycleAi, cycleAiBlocked } from '~/features/cycle/services/cycleAi';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Cycle: today on a ring, the days that matter for the goal, a calendar, and
 * an optional AI explanation. Opens on the short terms until they are agreed.
 */
export default function CycleHome() {
  const router = useRouter();
  const { space } = useTheme();
  const data = useCycleData();
  const { consented, profile, periods, logs, model, today, reload } = data;

  if (!consented) return <Consent onAgree={reload} onBack={() => router.back()} />;

  if (!profile) {
    return (
      <Screen
        title="Periods & best days"
        onBack={() => router.back()}
        footer={<GradientButton label="Set up tracking" icon="sparkles-outline" onPress={() => router.push('/mini/cycle/setup')} />}
      >
        <Welcome />
      </Screen>
    );
  }

  const goal = profile.goal as Goal;
  const who = { relation: profile.relation as Relation, name: profile.name };
  const inPeriod = model?.today.phase === 'period';
  const openPeriod = periods.length ? periods[periods.length - 1] : null;
  const periodOngoing = Boolean(openPeriod && !openPeriod.endsOn && inPeriod);

  return (
    <Screen
      title={profile.relation === 'self' ? 'My cycle' : profile.name?.trim() ? `${profile.name.trim()}'s cycle` : 'Her cycle'}
      onBack={() => router.back()}
      action={{ icon: 'options-outline', label: 'Tracking settings', onPress: () => router.push('/mini/cycle/setup') }}
      footer={
        periods.length === 0 ? (
          <GradientButton label="Log the last period" icon="water-outline" onPress={() => router.push('/mini/cycle/period')} />
        ) : periodOngoing ? (
          <GradientButton label="Period ended" icon="checkmark" onPress={() => router.push(`/mini/cycle/period?id=${openPeriod!.id}&end=1`)} />
        ) : (
          <GradientButton label="Period started" icon="water-outline" onPress={() => router.push('/mini/cycle/period')} />
        )
      }
    >
      {!model || periods.length === 0 ? (
        <Surface>
          <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.lg }}>
            <Bloom />
            <Text variant="title" style={{ textAlign: 'center' }}>
              When did the last period start?
            </Text>
            <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
              {`Log it and Dayly works out ${who.relation === 'self' ? 'your' : 'her'} fertile window, the best days and the next period.`}
            </Text>
          </View>
        </Surface>
      ) : (
        <>
          <Hero data={data} goal={goal} />
          <NextTiles data={data} goal={goal} />
          <View style={{ gap: space.sm }}>
            <Label>CALENDAR</Label>
            <CycleCalendar
              model={model}
              goal={goal}
              today={today}
              loggedDays={new Set(logs.map((l) => l.day))}
              onDay={(day) => router.push(`/mini/cycle/day?day=${day}`)}
            />
            <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
              {`Tap a day to log an ovulation test, mucus or how ${who.relation === 'self' ? 'you feel' : 'she feels'}.`}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="Log today" icon="create-outline" variant="secondary" style={{ flex: 1 }} onPress={() => router.push(`/mini/cycle/day?day=${today}`)} />
            <Button label="Periods" icon="list-outline" variant="secondary" style={{ flex: 1 }} onPress={() => router.push('/mini/cycle/period?list=1')} />
          </View>
          <AiCard data={data} goal={goal} />
        </>
      )}
      <LearnRow onPress={() => router.push('/mini/cycle/learn')} subtitle={`${Possessive(who)} numbers, the research behind them, and the terms`} />
    </Screen>
  );
}

// ─── Hero ─────────────────────────────────────────────────────────────────────

function Hero({ data, goal }: { data: ReturnType<typeof useCycleData>; goal: Goal }) {
  const { colors, mode, radius, space } = useTheme();
  const model = data.model!;
  const t = model.today;
  const sure = confidence(model);
  const accent = goal === 'avoid' && t.caution ? CYCLE_COLOR : t.phase === 'period' ? PERIOD_COLOR : t.ovulation ? OVULATION_COLOR : CYCLE_COLOR;
  const wash = washFor(accent, mode);
  const ink = readableOn(accent, wash);
  const headline =
    t.phase === 'period'
      ? 'Period'
      : goal === 'avoid'
        ? t.caution
          ? 'Take care'
          : 'Lower chance'
        : LEVEL_WORD[t.level];

  return (
    <Surface style={{ alignItems: 'center', gap: space.lg, paddingVertical: space.xl }}>
      <CycleRing model={model} goal={goal}>
        <Text variant="label" tone="muted">
          {model.lateBy > 0 ? 'LATE BY' : 'CYCLE DAY'}
        </Text>
        <Text variant="hero" style={{ fontVariant: ['tabular-nums'] }}>
          {model.lateBy > 0 ? model.lateBy : (t.cycleDay ?? '–')}
        </Text>
        <View style={{ paddingHorizontal: space.md, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: wash }}>
          <Text variant="small" color={ink} style={{ fontWeight: '800' }}>
            {model.lateBy > 0 ? (model.lateBy === 1 ? 'day' : 'days') : headline}
          </Text>
        </View>
      </CycleRing>
      <View style={{ gap: space.xs, alignItems: 'center' }}>
        <Text variant="heading" style={{ textAlign: 'center' }}>
          {model.lateBy > 0
            ? goal === 'conceive' || goal === 'avoid'
              ? 'The period is late. A home pregnancy test is reliable now.'
              : 'The period is late. Stress and travel can do this too.'
            : todayLine(goal, t.level, t.caution, t.phase)}
        </Text>
        {t.phase !== 'period' && model.lateBy === 0 ? (
          <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
            {`About ${Math.round(t.chance * 100)}% chance of pregnancy from today alone`}
          </Text>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: colors.surfaceSunken }}>
        <Ionicons name="analytics-outline" size={14} color={colors.inkSecondary} />
        <Text variant="caption" tone="secondary" style={{ flexShrink: 1 }}>
          {`${sure.label} forecast · ${sure.detail}`}
        </Text>
      </View>
    </Surface>
  );
}

function NextTiles({ data, goal }: { data: ReturnType<typeof useCycleData>; goal: Goal }) {
  const { space } = useTheme();
  const model = data.model!;
  const today = data.today;
  const range = goal === 'avoid' ? cautionDays(model, today) : bestDays(model, today);
  const until = (iso: string) => {
    const n = dayNumber(iso) - dayNumber(today);
    return n <= 0 ? 'Now' : n === 1 ? 'Tomorrow' : `In ${n} days`;
  };
  const rangeText = range ? (range.from === range.to ? short(range.from) : `${short(range.from)} – ${short(range.to)}`) : 'Not set';
  const ovulation = model.cycles.find((c) => Math.round(c.ovulation) >= dayNumber(today));

  return (
    <View style={{ gap: space.sm }}>
      <Label>COMING UP</Label>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <InfoTile
          icon={goal === 'avoid' ? 'shield-checkmark-outline' : 'heart-outline'}
          label={goal === 'avoid' ? 'Take extra care' : goal === 'conceive' ? 'Best days' : 'Fertile days'}
          value={rangeText}
          caption={range ? until(range.from) : undefined}
          color={CYCLE_COLOR}
        />
        <InfoTile
          icon="water-outline"
          label="Next period"
          value={model.nextPeriod ? short(model.nextPeriod) : 'Not set'}
          caption={model.lateBy > 0 ? 'Any day now' : model.nextPeriod ? until(model.nextPeriod) : undefined}
          color={PERIOD_COLOR}
        />
      </View>
      {ovulation && goal !== 'track' ? (
        <InfoTile
          icon="flower-outline"
          label="Ovulation, estimated"
          value={short(isoFromNumber(Math.round(ovulation.ovulation)))}
          caption={ovulation.source === 'lh' ? 'From the positive ovulation test' : `Give or take ${Math.max(1, Math.round(ovulation.sd))} days`}
          color={OVULATION_COLOR}
        />
      ) : null}
    </View>
  );
}

function isoFromNumber(n: number): string {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

// ─── AI ───────────────────────────────────────────────────────────────────────

function AiCard({ data, goal }: { data: ReturnType<typeof useCycleData>; goal: Goal }) {
  const { colors, space } = useTheme();
  const [busy, setBusy] = useState(false);
  const [insight, setInsight] = useState<CycleInsight | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blocked = useMemo(() => cycleAiBlocked(), []);

  async function ask() {
    if (!data.model) return;
    setBusy(true);
    setError(null);
    const r = await askCycleAi(data.model, goal, data.today);
    setBusy(false);
    if (r.ok) setInsight(r.insight);
    else setError(r.error);
  }

  return (
    <View style={{ gap: space.sm }}>
      <Label>ASK AI</Label>
      <Surface style={{ gap: space.md }}>
        {insight ? (
          <>
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <Ionicons name="sparkles" size={18} color={colors.accentInk} />
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {insight.headline}
              </Text>
            </View>
            <Text variant="body" tone="secondary">
              {insight.summary}
            </Text>
            {insight.tips.map((tip, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: space.sm }}>
                <Ionicons name="checkmark-circle-outline" size={16} color={readableOn(CYCLE_COLOR, colors.surface)} style={{ marginTop: 2 }} />
                <Text variant="small" style={{ flex: 1 }}>
                  {tip}
                </Text>
              </View>
            ))}
            {insight.doctor ? (
              <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: 12, backgroundColor: colors.pendingSoft }}>
                <Ionicons name="medkit-outline" size={16} color={colors.pending} style={{ marginTop: 2 }} />
                <Text variant="small" style={{ flex: 1 }}>
                  {insight.doctor}
                </Text>
              </View>
            ) : null}
            <Text variant="caption" tone="muted">
              AI explains the days above; it does not change them. AI can make mistakes. Not medical advice.
            </Text>
          </>
        ) : (
          <>
            <Text variant="body" tone="secondary">
              {blocked ?? 'Get these days explained in plain words, with tips for your goal. Only the numbers are sent — never a name or notes.'}
            </Text>
            {error ? (
              <Text variant="small" color={colors.danger}>
                {error}
              </Text>
            ) : null}
          </>
        )}
        {!blocked ? (
          busy ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <Button label={insight ? 'Ask again' : 'Explain these days'} icon="sparkles-outline" variant="secondary" onPress={ask} />
          )
        ) : null}
      </Surface>
    </View>
  );
}

// ─── Welcome, consent, learn ──────────────────────────────────────────────────

function Welcome() {
  const { colors, radius, space } = useTheme();
  const points: { icon: IconName; title: string; body: string }[] = [
    { icon: 'heart-outline', title: 'Trying for a baby', body: 'See the days with the best chance' },
    { icon: 'shield-checkmark-outline', title: 'Taking care', body: 'Know the days to be extra careful' },
    { icon: 'calendar-outline', title: 'Period forecast', body: 'Next period, and if it is late' },
    { icon: 'notifications-outline', title: 'Gentle reminders', body: 'A friendly heads-up before each' },
  ];
  return (
    <View style={{ gap: space.xl }}>
      <View style={{ alignItems: 'center', gap: space.md, paddingTop: space.md }}>
        <Bloom size={104} />
        <Text variant="title" style={{ textAlign: 'center' }}>
          Know the days that matter
        </Text>
        <Text variant="body" tone="secondary" style={{ textAlign: 'center', maxWidth: 320 }}>
          For her cycle, or your own. Worked out on your phone from fertility research and the periods you log.
        </Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {points.map((p) => (
          <View
            key={p.title}
            style={{ flexBasis: '47%', flexGrow: 1, gap: space.xs, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.hairline }}
          >
            <Ionicons name={p.icon} size={20} color={readableOn(CYCLE_COLOR, colors.surface)} />
            <Text variant="bodyStrong">{p.title}</Text>
            <Text variant="caption" tone="secondary">
              {p.body}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Consent({ onAgree, onBack }: { onAgree: () => void; onBack: () => void }) {
  const { colors, mode, radius, space } = useTheme();
  const [ticked, setTicked] = useState(false);
  const wash = washFor(CYCLE_COLOR, mode);
  const ink = readableOn(CYCLE_COLOR, wash);
  return (
    <Screen
      title="Before you start"
      onBack={onBack}
      footer={
        <GradientButton
          label="Agree and continue"
          icon="checkmark"
          disabled={!ticked}
          onPress={() => {
            settingsRepo.set(CYCLE_CONSENT_SETTING, encodeCycleConsent(new Date()));
            onAgree();
          }}
        />
      }
    >
      <View style={{ alignItems: 'center', gap: space.sm }}>
        <Bloom size={72} />
        <Text variant="title" style={{ textAlign: 'center' }}>
          A few honest words
        </Text>
        <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
          Periods & best days shows chances, never certainties.
        </Text>
      </View>
      <Surface padded={false} style={{ overflow: 'hidden' }}>
        {CYCLE_TERMS.map((term, i) => (
          <View key={term.title} style={{ flexDirection: 'row', gap: space.md, padding: space.lg, borderTopWidth: i ? 1 : 0, borderTopColor: colors.hairline }}>
            <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: wash, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={term.icon as IconName} size={18} color={ink} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong">{term.title}</Text>
              <Text variant="small" tone="secondary">
                {term.body}
              </Text>
            </View>
          </View>
        ))}
      </Surface>
      <Pressable
        onPress={() => setTicked((v) => !v)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: ticked }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1.5, borderColor: ticked ? CYCLE_COLOR : colors.hairlineStrong, backgroundColor: ticked ? wash : colors.surface }}
      >
        <Ionicons name={ticked ? 'checkbox' : 'square-outline'} size={22} color={ticked ? ink : colors.inkSecondary} />
        <Text variant="bodyStrong" style={{ flex: 1 }}>
          I understand these are possibilities, not 100% accurate, and not birth control.
        </Text>
      </Pressable>
    </Screen>
  );
}

function LearnRow({ onPress, subtitle }: { onPress: () => void; subtitle: string }) {
  const { colors, space } = useTheme();
  return (
    <Surface onPress={onPress}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Ionicons name="library-outline" size={22} color={readableOn(CYCLE_COLOR, colors.surface)} />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">How it works</Text>
          <Text variant="caption" tone="secondary">
            {subtitle}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      </View>
    </Surface>
  );
}
