import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse } from 'react-native-svg';
import { cycleRepo } from '~/db/repositories/cycle';
import { settingsRepo } from '~/db/repositories/settings';
import type { CycleLog, CyclePeriod, CycleProfile } from '~/db/schema';
import { Label, Text } from '~/shared/components/ui';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { buildCycleModel, toIso, type CycleModel, type Goal } from '../logic/cycle';
import { kindMark, type DayKind, type DayMark } from '../logic/guide';
import { CYCLE_CONSENT_SETTING, hasCycleConsent } from '../logic/research';
import { kindLook, MARK_ICON, useCyclePalette } from './cycleVisual';

type IconName = keyof typeof Ionicons.glyphMap;

// ─── Data ─────────────────────────────────────────────────────────────────────

interface Saved {
  consented: boolean;
  profile: CycleProfile | null;
  periods: CyclePeriod[];
  logs: CycleLog[];
}

export interface CycleData extends Saved {
  model: CycleModel | null;
  today: string;
  reload: () => void;
}

function readSaved(): Saved {
  try {
    const profile = cycleRepo.profile() ?? null;
    return {
      consented: hasCycleConsent(settingsRepo.get(CYCLE_CONSENT_SETTING)),
      profile,
      periods: profile ? cycleRepo.periods(profile.id) : [],
      logs: profile ? cycleRepo.logs(profile.id) : [],
    };
  } catch {
    // Tables are created at launch; a failed read shows as empty, not a crash.
    return { consented: false, profile: null, periods: [], logs: [] };
  }
}

export function useCycleData(): CycleData {
  // Read before the first paint: starting empty flashed the consent screen on every open.
  const [state, setState] = useState<Saved>(readSaved);
  const reload = useCallback(() => setState(readSaved()), []);
  useFocusEffect(reload);

  const today = toIso(new Date());
  const model = useMemo(() => {
    if (!state.profile) return null;
    return buildCycleModel({
      periods: state.periods,
      logs: state.logs,
      settings: { cycleLength: state.profile.cycleLength, periodLength: state.profile.periodLength },
      today,
    });
  }, [state, today]);

  return { ...state, model, today, reload };
}

// ─── The add-on's look ────────────────────────────────────────────────────────

/** A soft five-petal blossom, filled: outlines read as wireframe. */
export function Bloom({ size = 88 }: { size?: number }) {
  const palette = useCyclePalette();
  const r = size / 2;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        {[0, 72, 144, 216, 288].map((turn) => (
          <Ellipse key={turn} cx={r} cy={r * 0.52} rx={r * 0.38} ry={r * 0.5} fill={palette.petal} transform={`rotate(${turn} ${r} ${r})`} />
        ))}
        {[36, 108, 180, 252, 324].map((turn) => (
          <Ellipse key={turn} cx={r} cy={r * 0.7} rx={r * 0.17} ry={r * 0.28} fill={palette.petalInner} transform={`rotate(${turn} ${r} ${r})`} />
        ))}
        <Circle cx={r} cy={r} r={r * 0.17} fill={palette.pollen} />
      </Svg>
    </View>
  );
}

/** A soft blush card with blossoms tucked into its corners. */
export function PetalCard({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { radius, space } = useTheme();
  const palette = useCyclePalette();
  return (
    <View
      style={[
        { overflow: 'hidden', borderRadius: radius.xl, borderWidth: 1, borderColor: palette.heroEdge, padding: space.lg, backgroundColor: palette.hero },
        style,
      ]}
    >
      <View pointerEvents="none" style={{ position: 'absolute', top: -38, right: -34, opacity: 0.6 }}>
        <Bloom size={108} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', bottom: -34, left: -30, opacity: 0.45 }}>
        <Bloom size={84} />
      </View>
      {children}
    </View>
  );
}

/** The one primary action: pink here, where the rest of the app uses its gradient. */
export function PinkButton({ label, icon, onPress, disabled }: { label: string; icon?: IconName; onPress: () => void; disabled?: boolean }) {
  const { radius, space } = useTheme();
  const palette = useCyclePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => ({
        minHeight: 50,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.sm,
        paddingHorizontal: space.lg,
        borderRadius: radius.pill,
        backgroundColor: palette.primary,
        opacity: disabled ? 0.4 : pressed ? 0.88 : 1,
      })}
    >
      {icon ? <Ionicons name={icon} size={18} color={palette.onPrimary} /> : null}
      <Text variant="bodyStrong" color={palette.onPrimary}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A quieter pink pill for the second action. */
export function SoftButton({ label, icon, onPress, disabled }: { label: string; icon?: IconName; onPress: () => void; disabled?: boolean }) {
  const { radius, space } = useTheme();
  const { blush: wash, onBlush: ink } = useCyclePalette();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.sm,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radius.pill,
        backgroundColor: wash,
        opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
      })}
    >
      {icon ? <Ionicons name={icon} size={16} color={ink} /> : null}
      <Text variant="small" color={ink} style={{ fontWeight: '700', flexShrink: 1, textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** An icon in a soft circle. */
export function IconBubble({ icon, tone = 'blush', size = 40 }: { icon: IconName; tone?: 'blush' | 'period'; size?: number }) {
  const palette = useCyclePalette();
  const [fill, ink] = tone === 'period' ? [palette.periodSoft, palette.onPeriodSoft] : [palette.blush, palette.onBlush];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: fill, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size * 0.48} color={ink} />
    </View>
  );
}

/** Exactly what the calendar draws for a kind of day, for keys and lists. */
export function KindDot({
  kind,
  goal,
  mark = kindMark(kind, goal),
  size = 24,
}: {
  kind: DayKind;
  goal: Goal;
  /** One day's own icon, where it differs from its kind's. */
  mark?: DayMark | null;
  size?: number;
}) {
  const { colors } = useTheme();
  const look = kindLook(kind, colors, useCyclePalette());
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: look.fill ?? 'transparent',
        borderWidth: look.border || !look.fill ? 1.5 : 0,
        borderStyle: look.border ? 'dashed' : 'solid',
        borderColor: look.border ?? colors.hairlineStrong,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {mark ? <Ionicons name={MARK_ICON[mark]} size={size * 0.56} color={look.ink} /> : null}
    </View>
  );
}

export const HOW_TO: readonly { icon: IconName; title: string; body: string }[] = [
  { icon: 'water-outline', title: 'Log the first day', body: 'When bleeding starts, tap "Period started". When it stops, tap "Period ended".' },
  { icon: 'calendar-outline', title: 'Look at the icons', body: 'Each day has an icon for your goal. Tap any day and it tells you what it means.' },
  { icon: 'sparkles-outline', title: 'Keep logging', body: 'After 4 periods the dates use the real cycle length. An ovulation test sharpens them more.' },
];

/** The whole add-on in three steps. */
export function HowToSteps() {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.lg }}>
      {HOW_TO.map((step, i) => (
        <View key={step.title} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
          <IconBubble icon={step.icon} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong">{`${i + 1}. ${step.title}`}</Text>
            <Text variant="small" tone="secondary">
              {step.body}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** Wrapping chips for a single choice, or a set. */
export function ChipSet<K extends string>({
  label,
  hint,
  options,
  selected,
  onToggle,
}: {
  label: string;
  hint?: string;
  options: readonly { key: K; label: string; icon?: IconName }[];
  selected: ReadonlySet<K>;
  onToggle: (key: K) => void;
}) {
  const { colors, radius, space } = useTheme();
  const { blush: wash, onBlush: ink } = useCyclePalette();
  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      {hint ? (
        <Text variant="caption" tone="secondary">
          {hint}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {options.map((o) => {
          const on = selected.has(o.key);
          return (
            <Pressable
              key={o.key}
              onPress={() => onToggle(o.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={o.label}
              style={({ pressed }) => ({
                minHeight: 40,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
                borderRadius: radius.pill,
                backgroundColor: on ? wash : pressed ? colors.surfaceSunken : colors.surface,
                borderWidth: on ? 1.5 : 1,
                borderColor: on ? ink : colors.hairlineStrong,
              })}
            >
              {on ? <Ionicons name="checkmark" size={14} color={ink} /> : o.icon ? <Ionicons name={o.icon} size={14} color={colors.inkSecondary} /> : null}
              <Text variant="small" color={on ? ink : colors.ink} style={{ fontWeight: on ? '700' : '600' }}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
