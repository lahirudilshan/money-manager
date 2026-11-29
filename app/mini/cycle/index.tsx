import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAiBlocked } from '~/features/ai/components/useAiBlocked';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Screen } from '~/shared/components/Screen';
import { Label, Surface, Text } from '~/shared/components/ui';
import { settingsRepo } from '~/db/repositories/settings';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { CycleCalendar } from '~/features/cycle/components/CycleCalendar';
import {
  Bloom,
  HowToSteps,
  IconBubble,
  KindDot,
  PetalCard,
  PinkButton,
  SoftButton,
  useCycleData,
  type CycleData,
} from '~/features/cycle/components/CycleParts';
import { CycleRing } from '~/features/cycle/components/CycleRing';
import { useCyclePalette } from '~/features/cycle/components/cycleVisual';
import { confidence, ongoingPeriod, type CycleModel, type Goal } from '~/features/cycle/logic/cycle';
import type { CycleInsight } from '~/features/cycle/logic/cycleAi';
import { comingUp, headline, nextStep } from '~/features/cycle/logic/guide';
import { CYCLE_CONSENT_SETTING, CYCLE_TERMS, encodeCycleConsent } from '~/features/cycle/logic/research';
import type { Relation } from '~/features/cycle/logic/wording';
import { askCycleAi, cycleAiBlocked } from '~/features/cycle/services/cycleAi';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Periods & best days: today in one sentence, the next thing to do, what is
 * coming, and a calendar that explains itself. Opens on the short terms until
 * they are agreed.
 */
export default function CycleHome() {
  const router = useRouter();
  const { space } = useTheme();
  const palette = useCyclePalette();
  const data = useCycleData();
  const { consented, profile, periods, logs, model, today, reload } = data;

  if (!consented) return <Consent onAgree={reload} onBack={() => router.back()} />;

  if (!profile || !model) {
    return (
      <Screen
        title="Periods & best days"
        onBack={() => router.back()}
        footer={<PinkButton label="Set up in 3 steps" icon="flower-outline" onPress={() => router.push('/mini/cycle/setup')} />}
      >
        <Welcome />
      </Screen>
    );
  }

  const goal = profile.goal as Goal;
  const self = (profile.relation as Relation) === 'self';
  const open = ongoingPeriod(periods, today);
  const logPeriod = () => router.push('/mini/cycle/period');
  const endPeriod = () => open && router.push(`/mini/cycle/period?id=${open.id}&end=1`);

  return (
    <Screen
      title={self ? 'My cycle' : profile.name?.trim() ? `${profile.name.trim()}'s cycle` : 'Her cycle'}
      onBack={() => router.back()}
      action={{ icon: 'options-outline', color: palette.accent, label: 'Tracking settings', onPress: () => router.push('/mini/cycle/setup') }}
      footer={
        open ? (
          <PinkButton label="Period ended" icon="checkmark" onPress={endPeriod} />
        ) : (
          <PinkButton label={model.current ? 'Period started' : 'Log the last period'} icon="water-outline" onPress={logPeriod} />
        )
      }
    >
      {!model.current ? (
        <>
          <PetalCard style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xxl }}>
            <Bloom />
            <Text variant="title" style={{ textAlign: 'center' }}>
              When did the last period start?
            </Text>
            <Text variant="body" style={{ textAlign: 'center' }}>
              That one date is enough to begin. The calendar fills in from it.
            </Text>
          </PetalCard>
          <Surface>
            <HowToSteps />
          </Surface>
        </>
      ) : (
        <>
          <Hero model={model} goal={goal} today={today} />
          <StepCard data={data} goal={goal} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <QuickAction label={self ? 'How I feel' : 'How she feels'} icon="happy-outline" onPress={() => router.push(`/mini/cycle/day?day=${today}`)} />
            <QuickAction label="All periods" icon="list-outline" onPress={() => router.push('/mini/cycle/period?list=1')} />
            <QuickAction label="How to use" icon="help-circle-outline" onPress={() => router.push('/mini/cycle/learn')} />
          </View>
          <ComingUp model={model} goal={goal} today={today} />
          <View style={{ gap: space.sm }}>
            <Label>CALENDAR · TAP A DAY</Label>
            <CycleCalendar
              model={model}
              goal={goal}
              today={today}
              loggedDays={new Set(logs.map((l) => l.day))}
              onOpenDay={(day) => router.push(`/mini/cycle/day?day=${day}`)}
            />
          </View>
          {/* A new answer is needed whenever what it explained has changed. */}
          <AiCard key={`${goal}:${today}:${model.current.start}:${model.expected}:${model.stats.estimate}`} data={data} goal={goal} />
        </>
      )}
      <LearnRow onPress={() => router.push('/mini/cycle/learn')} />
    </Screen>
  );
}

// ─── Today ────────────────────────────────────────────────────────────────────

function Hero({ model, goal, today }: { model: CycleModel; goal: Goal; today: string }) {
  const { colors, radius, space } = useTheme();
  const sure = confidence(model);
  return (
    <PetalCard style={{ gap: space.md }}>
      <CycleRing model={model} goal={goal} today={today} />
      <Text variant="bodyStrong" style={{ textAlign: 'center' }}>
        {headline(model, goal, today).line}
      </Text>
      <View style={{ padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface }}>
        <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
          {`${sure.label}. ${sure.detail}`}
        </Text>
      </View>
    </PetalCard>
  );
}

const STEP_ICON: Record<'end' | 'start' | 'history' | 'test' | 'none', IconName> = {
  end: 'checkmark-circle-outline',
  start: 'water-outline',
  history: 'time-outline',
  test: 'flask-outline',
  none: 'shield',
};

function StepCard({ data, goal }: { data: CycleData; goal: Goal }) {
  const router = useRouter();
  const { space } = useTheme();
  const { model, periods, today } = data;
  if (!model) return null;
  const step = nextStep(model, goal, periods, today);
  if (!step) return null;
  const open = ongoingPeriod(periods, today);
  // Ending and starting are the pinned button already; only the others need their own.
  const button =
    step.action === 'history'
      ? { label: 'Add past periods', go: () => router.push('/mini/cycle/setup?history=1') }
      : step.action === 'test'
        ? { label: 'Log the result', go: () => router.push(`/mini/cycle/day?day=${today}&signs=1`) }
        : step.action === 'end' && open
          ? { label: 'Choose the last day', go: () => router.push(`/mini/cycle/period?id=${open.id}&end=1`) }
          : null;
  return (
    <Surface style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon={STEP_ICON[step.action ?? 'none']} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">{step.title}</Text>
          <Text variant="small" tone="secondary">
            {step.body}
          </Text>
        </View>
      </View>
      {button ? <SoftButton label={button.label} onPress={button.go} /> : null}
    </Surface>
  );
}

function QuickAction({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  const { colors, radius, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        alignItems: 'center',
        gap: space.sm,
        paddingVertical: space.md,
        paddingHorizontal: space.xs,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
      })}
    >
      <IconBubble icon={icon} />
      <Text variant="caption" style={{ textAlign: 'center', fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}

function ComingUp({ model, goal, today }: { model: CycleModel; goal: Goal; today: string }) {
  const { colors, space } = useTheme();
  const palette = useCyclePalette();
  const items = comingUp(model, goal, today);
  if (!items.length) return null;
  return (
    <View style={{ gap: space.sm }}>
      <Label>COMING UP</Label>
      <Surface padded={false} style={{ overflow: 'hidden' }}>
        {items.map((item, i) => (
          <View
            key={item.title}
            accessible
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: colors.hairline }}
          >
            <KindDot kind={item.kind} goal={goal} size={36} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="small" tone="secondary">
                {item.title}
              </Text>
              <Text variant="heading" style={{ fontVariant: ['tabular-nums'] }}>
                {item.value}
              </Text>
              {item.note ? (
                <Text variant="caption" tone="secondary">
                  {item.note}
                </Text>
              ) : null}
            </View>
            <Text variant="small" color={palette.accent} style={{ fontWeight: '700' }}>
              {item.when}
            </Text>
          </View>
        ))}
      </Surface>
    </View>
  );
}

// ─── AI ───────────────────────────────────────────────────────────────────────

function AiCard({ data, goal }: { data: CycleData; goal: Goal }) {
  const { colors, radius, space } = useTheme();
  const palette = useCyclePalette();
  const [busy, setBusy] = useState(false);
  const [insight, setInsight] = useState<CycleInsight | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blocked = cycleAiBlocked(useAiBlocked());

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
              <Ionicons name="sparkles" size={18} color={palette.accent} />
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {insight.headline}
              </Text>
            </View>
            <Text variant="body" tone="secondary">
              {insight.summary}
            </Text>
            {insight.tips.map((tip, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: space.sm }}>
                <Ionicons name="checkmark-circle-outline" size={16} color={palette.accent} style={{ marginTop: 2 }} />
                <Text variant="small" style={{ flex: 1 }}>
                  {tip}
                </Text>
              </View>
            ))}
            {insight.doctor ? (
              <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.pendingSoft }}>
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
            <ActivityIndicator color={palette.accent} />
          ) : (
            <SoftButton label={insight ? 'Ask again' : 'Explain these days'} icon="sparkles-outline" onPress={ask} />
          )
        ) : null}
      </Surface>
    </View>
  );
}

// ─── Welcome, consent, learn ──────────────────────────────────────────────────

function Welcome() {
  const { space } = useTheme();
  return (
    <>
      <PetalCard style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xxl }}>
        <Bloom size={104} />
        <Text variant="title" style={{ textAlign: 'center' }}>
          Know the days that matter
        </Text>
        <Text variant="body" style={{ textAlign: 'center', maxWidth: 300 }}>
          When the next period is due and which days are fertile. For her, or for you.
        </Text>
      </PetalCard>
      <View style={{ gap: space.sm }}>
        <Label>HOW IT WORKS</Label>
        <Surface>
          <HowToSteps />
        </Surface>
      </View>
      <Text variant="caption" tone="secondary" style={{ textAlign: 'center' }}>
        Dates are estimates, worked out on this phone from fertility research and the periods you log.
      </Text>
    </>
  );
}

function Consent({ onAgree, onBack }: { onAgree: () => void; onBack: () => void }) {
  const { colors, radius, space } = useTheme();
  const [ticked, setTicked] = useState(false);
  const { blush: wash, onBlush: ink } = useCyclePalette();
  return (
    <Screen
      title="Before you start"
      onBack={onBack}
      footer={
        <PinkButton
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
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1.5, borderColor: ticked ? ink : colors.hairlineStrong, backgroundColor: ticked ? wash : colors.surface }}
      >
        <Ionicons name={ticked ? 'checkbox' : 'square-outline'} size={22} color={ticked ? ink : colors.inkSecondary} />
        <Text variant="bodyStrong" style={{ flex: 1 }}>
          I understand these are possibilities, not 100% accurate, and not birth control.
        </Text>
      </Pressable>
    </Screen>
  );
}

function LearnRow({ onPress }: { onPress: () => void }) {
  const { colors, space } = useTheme();
  return (
    <Surface onPress={onPress}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <IconBubble icon="library-outline" />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">How to use and how accurate it is</Text>
          <Text variant="caption" tone="secondary">
            The steps, the icons, the research and the limits
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      </View>
    </Surface>
  );
}
