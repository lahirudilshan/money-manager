/**
 * Composed, opinionated pieces built from the primitives.
 *
 * These encode product decisions (what a status pill means, how a group tile is
 * laid out) rather than raw visual atoms, which is why they live apart from
 * primitives.tsx even though they are equally shared.
 */

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text as RNText,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STATUS_ICON, statusStyle, type StatusKey } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { Divider, Glyph, Label, Row, Surface, Text } from './primitives';

/**
 * The gradient hero surface — the app's signature card. Used for the board's
 * headline and the nav's centre action. Kept as one component so every
 * gradient in the app draws from the same two stops and diagonal.
 */
export function GradientCard({
  children,
  style,
  padded = true,
  gradient,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  /**
   * Override the brand gradient — used by the headline cards to colour
   * themselves by plan health (see HEALTH_VISUALS). Omit for the brand pair.
   */
  gradient?: readonly [string, string];
}) {
  const { colors, radius, space, shadow } = useTheme();
  return (
    <View style={[{ borderRadius: radius.xl, overflow: 'hidden' }, shadow.lifted, style]}>
      <LinearGradient
        colors={gradient ?? [colors.gradientStart, colors.gradientEnd]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ padding: padded ? space.xl : 0 }}
      >
        {children}
      </LinearGradient>
    </View>
  );
}

/** Primary action button drawn with the same gradient as the hero card. */
export function GradientButton({
  label,
  onPress,
  icon,
  disabled,
  size = 'md',
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, radius, space, type } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => [
        { borderRadius: radius.md, overflow: 'hidden', opacity: disabled ? 0.4 : pressed ? 0.88 : 1 },
        style,
      ]}
    >
      <LinearGradient
        colors={[colors.gradientStart, colors.gradientEnd]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.sm,
          paddingVertical: size === 'sm' ? 9 : 14,
          paddingHorizontal: size === 'sm' ? space.md : space.lg,
        }}
      >
        {icon ? <Ionicons name={icon} size={size === 'sm' ? 15 : 18} color="#FFFFFF" /> : null}
        <RNText
          style={[
            (size === 'sm' ? type.small : type.bodyStrong) as unknown as TextStyle,
            { color: '#FFFFFF', fontWeight: '700' },
          ]}
        >
          {label}
        </RNText>
      </LinearGradient>
    </Pressable>
  );
}

/**
 * Status pill. Always carries an icon and a word — status is never encoded by
 * colour alone, which also keeps it readable in greyscale and for CVD users.
 */
export function StatusPill({
  status,
  compact = false,
}: {
  status: StatusKey;
  compact?: boolean;
}) {
  const { colors, radius, space, type } = useTheme();
  const style = statusStyle(status, colors);

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        backgroundColor: style.bg,
        paddingHorizontal: compact ? space.sm : space.md,
        paddingVertical: compact ? 3 : 5,
        borderRadius: radius.pill,
        alignSelf: 'flex-start',
      }}
    >
      <Ionicons name={STATUS_ICON[status] as never} size={compact ? 11 : 13} color={style.fg} />
      <RNText style={[type.label as unknown as TextStyle, { color: style.fg }]}>
        {style.label.toUpperCase()}
      </RNText>
    </View>
  );
}

/**
 * Compact strip encoding every category's status in one row — the "how is this
 * group doing" glance. Each segment is one category, coloured by its state.
 */
export function StatusStrip({
  counts,
  total,
  height = 6,
}: {
  counts: { pending: number; paid: number };
  total: number;
  height?: number;
}) {
  const { colors, radius } = useTheme();
  if (total === 0) {
    return (
      <View
        style={{
          height,
          borderRadius: radius.pill,
          backgroundColor: colors.surfaceSunken,
        }}
      />
    );
  }

  const segments: { key: string; count: number; color: string }[] = [
    { key: 'paid', count: counts.paid, color: colors.completed },
    { key: 'pending', count: counts.pending, color: colors.pending },
  ];

  return (
    <View
      style={{
        flexDirection: 'row',
        height,
        borderRadius: radius.pill,
        overflow: 'hidden',
        backgroundColor: colors.surfaceSunken,
        // 2px gaps between segments keep adjacent fills legible.
        gap: 2,
      }}
    >
      {segments
        .filter((segment) => segment.count > 0)
        .map((segment) => (
          <View
            key={segment.key}
            style={{
              flex: segment.count,
              backgroundColor: segment.color,
            }}
          />
        ))}
    </View>
  );
}

/**
 * Funding meter. Shows how much of a group's plan has been transferred, with
 * an overfill state so a surplus is visible rather than silently clamped.
 */
export function FundingBar({
  pct,
  color,
  height = 8,
  surplus = false,
}: {
  pct: number;
  color: string;
  height?: number;
  surplus?: boolean;
}) {
  const { colors, radius } = useTheme();
  const clamped = Math.max(0, Math.min(100, pct));

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped) }}
      style={{
        height,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceSunken,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: `${clamped}%`,
          height: '100%',
          backgroundColor: surplus ? colors.completed : color,
          borderRadius: radius.pill,
        }}
      />
    </View>
  );
}

/**
 * A stacked progress bar — one track split into coloured parts by value, e.g.
 * paid (green) · overdue (red) · still due (amber). Zero-value parts are
 * dropped; a 2px gap keeps neighbouring colours readable. The colour is never
 * the only carrier of meaning — pair it with a legend.
 */
export function SegmentBar({
  segments,
  height = 10,
}: {
  segments: readonly { key: string; value: number; color: string }[];
  height?: number;
}) {
  const { colors, radius } = useTheme();
  const parts = segments.filter((s) => s.value > 0);
  const total = parts.reduce((sum, s) => sum + s.value, 0);

  return (
    <View
      style={{
        height,
        flexDirection: 'row',
        gap: parts.length > 1 ? 2 : 0,
        borderRadius: radius.pill,
        backgroundColor: colors.surfaceSunken,
        overflow: 'hidden',
      }}
    >
      {total > 0
        ? parts.map((s) => (
            <View key={s.key} style={{ flex: s.value / total, height: '100%', backgroundColor: s.color }} />
          ))
        : null}
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled,
  loading,
  size = 'md',
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  icon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  loading?: boolean;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, radius, space, type } = useTheme();

  const variants = {
    primary: { bg: colors.accent, fg: colors.inkInverse, border: 'transparent' },
    secondary: { bg: colors.surface, fg: colors.ink, border: colors.hairlineStrong },
    ghost: { bg: 'transparent', fg: colors.accent, border: 'transparent' },
    danger: { bg: colors.dangerSoft, fg: colors.danger, border: 'transparent' },
    success: { bg: colors.completed, fg: colors.inkInverse, border: 'transparent' },
  }[variant];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), busy: Boolean(loading) }}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.sm,
          backgroundColor: variants.bg,
          borderColor: variants.border,
          borderWidth: variant === 'secondary' ? 1 : 0,
          paddingVertical: size === 'sm' ? 9 : 14,
          paddingHorizontal: size === 'sm' ? space.md : space.lg,
          borderRadius: radius.md,
          opacity: disabled ? 0.4 : pressed ? 0.86 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={variants.fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={size === 'sm' ? 15 : 18} color={variants.fg} /> : null}
          <RNText
            style={[
              (size === 'sm' ? type.small : type.bodyStrong) as unknown as TextStyle,
              { color: variants.fg, fontWeight: '600' },
            ]}
          >
            {label}
          </RNText>
        </>
      )}
    </Pressable>
  );
}

export function ScreenHeader({
  eyebrow,
  title,
  action,
}: {
  eyebrow: string;
  title: string;
  action?: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void; label: string };
}) {
  const { colors, space } = useTheme();
  return (
    <Row justify="space-between" style={{ marginBottom: space.md }}>
      <View style={{ gap: 1 }}>
        <Label>{eyebrow}</Label>
        <Text variant="title">{title}</Text>
      </View>
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          style={({ pressed }) => ({ borderRadius: 14, overflow: 'hidden', opacity: pressed ? 0.85 : 1 })}
        >
          <LinearGradient
            colors={[colors.gradientStart, colors.gradientEnd]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name={action.icon} size={22} color="#FFFFFF" />
          </LinearGradient>
        </Pressable>
      ) : null}
    </Row>
  );
}

/**
 * Bold tinted tile for a group — the board's primary unit. Colour fills the
 * tile background (not just a dot or hairline) so the grid reads as
 * distinctly coloured buckets at a glance, then every value is still labelled
 * in text so colour is never the only signal.
 */
export function GroupTile({
  icon,
  color,
  tint,
  name,
  amount,
  subtitle,
  progressLabel,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  tint: string;
  name: string;
  amount: string;
  subtitle: string;
  progressLabel: string;
  onPress: () => void;
}) {
  const { colors, radius, space, shadow } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        {
          borderRadius: radius.lg,
          backgroundColor: tint,
          borderWidth: 1,
          borderColor: `${color}33`,
          padding: space.lg,
          gap: space.sm,
          opacity: pressed ? 0.92 : 1,
        },
        shadow.card,
      ]}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: radius.md,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: color,
        }}
      >
        <Ionicons name={icon} size={19} color="#FFFFFF" />
      </View>
      <Text variant="bodyStrong" numberOfLines={1} color={colors.ink}>
        {name}
      </Text>
      <Text variant="figureLarge" color={colors.ink}>
        {amount}
      </Text>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {subtitle}
      </Text>
      <View
        style={{
          alignSelf: 'flex-start',
          paddingHorizontal: space.sm,
          paddingVertical: 3,
          borderRadius: radius.pill,
          backgroundColor: `${color}26`,
        }}
      >
        <Text variant="caption" color={color} style={{ fontWeight: '700' }}>
          {progressLabel}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * The one list-row primitive: a leading visual, a title + optional subtitle
 * column, an optional trailing node (a value, a switch, a badge…), and an
 * optional chevron. Tappable when `onPress` is given. This replaces the ~18
 * hand-rolled `Pressable{row}` variants across the app so every row shares the
 * same height, padding, press feedback and alignment.
 *
 * `leading` is any node (a BankLogo, a Glyph, an icon tile). `trailing` is any
 * node shown right-aligned before the chevron. Keep row-specific decoration in
 * those slots; the shell only owns layout.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  chevron = false,
  onPress,
  titleColor,
  strikethrough = false,
  accessibilityLabel,
  onLongPress,
}: {
  leading?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  trailing?: React.ReactNode;
  chevron?: boolean;
  onPress?: () => void;
  titleColor?: string;
  strikethrough?: boolean;
  accessibilityLabel?: string;
  /** Hold — used to enter a list's arrange mode. */
  onLongPress?: () => void;
}) {
  const { colors, space } = useTheme();

  const body = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
      }}
    >
      {leading}
      {/* `gap` rather than a margin on the subtitle: the row can also take a
          custom ReactNode subtitle, and only the gap spaces that one too. */}
      <View style={{ flex: 1, gap: 4 }}>
        {typeof title === 'string' ? (
          <Text
            variant="bodyStrong"
            numberOfLines={1}
            color={titleColor}
            style={strikethrough ? { textDecorationLine: 'line-through' } : undefined}
          >
            {title}
          </Text>
        ) : (
          title
        )}
        {subtitle != null ? (
          typeof subtitle === 'string' ? (
            /* Two lines, never cut mid-sentence ("we'll s…"). */
            <Text variant="caption" tone="muted" numberOfLines={2}>
              {subtitle}
            </Text>
          ) : (
            subtitle
          )
        ) : null}
      </View>
      {trailing}
      {chevron ? <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} /> : null}
    </View>
  );

  if (!onPress) return body;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      {body}
    </Pressable>
  );
}

/**
 * A labelled figure — the small "LABEL / value" stat repeated across every
 * summary card and hero. `inline` lays it out as a label↔value row (for stacked
 * lists like "This month"); the default stacks the label over the figure (for
 * hero rows). `onDark` switches to white-on-gradient treatment. Replaces the
 * per-screen HeroStat / SummaryStat / StatRow / CardStat re-declarations.
 */
export function Stat({
  label,
  value,
  color,
  inline = false,
  onDark = false,
  large = false,
  align = 'flex-start',
}: {
  label: string;
  value: string;
  color?: string;
  inline?: boolean;
  onDark?: boolean;
  large?: boolean;
  align?: ViewStyle['alignItems'];
}) {
  const { colors } = useTheme();
  const labelColor = onDark ? 'rgba(255,255,255,0.65)' : undefined;
  const valueColor = color ?? (onDark ? '#FFFFFF' : colors.ink);

  if (inline) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="small" tone={onDark ? undefined : 'secondary'} color={onDark ? 'rgba(255,255,255,0.75)' : undefined}>
          {label}
        </Text>
        <Text variant="figure" color={valueColor}>
          {value}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 2, alignItems: align }}>
      <Label color={labelColor}>{label}</Label>
      <Text variant={large ? 'figureLarge' : 'figure'} color={valueColor} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/**
 * A label ↔ value row for detail sheets (account number, branch, expiry…), with
 * an optional trailing action (e.g. a reveal eye). One definition replaces the
 * byte-identical copies that lived in cards.tsx and account/[id].tsx.
 */
export function DetailRow({
  label,
  value,
  action,
  accessory,
  muted,
  dense,
}: {
  label: string;
  value: string;
  /** Tighter rows, for a long block of short facts (account details). */
  dense?: boolean;
  action?: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void };
  /** A trailing control after the value and action — e.g. a copy button. */
  accessory?: React.ReactNode;
  /**
   * Dim the value, for a placeholder like "Not set".
   *
   * Keeps an unfilled row readable as a gap rather than as data, so a column of
   * details still reads at a glance as "these three are set, this one is not".
   */
  muted?: boolean;
}) {
  const { colors, space } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: space.lg,
        paddingVertical: dense ? 6 : space.md,
        minHeight: dense ? 40 : undefined,
      }}
    >
      <Text variant="small" tone="muted">
        {label}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 1, marginLeft: space.md }}>
        <Text
          variant="small"
          tone={muted ? 'muted' : undefined}
          style={{ fontWeight: muted ? '400' : '600', flexShrink: 1, textAlign: 'right' }}
        >
          {value}
        </Text>
        {action ? (
          <Pressable
            onPress={action.onPress}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={label}
          >
            <Ionicons name={action.icon} size={18} color={colors.accent} />
          </Pressable>
        ) : null}
        {accessory}
      </View>
    </View>
  );
}

/**
 * A fixed screen header — a safe-area-aware bar with an optional back chevron, a
 * title, and an optional right action (or arbitrary `right` node), over a
 * hairline bottom border. Stays put while the body scrolls beneath it. Replaces
 * the hand-rolled fixed headers on the accounts/income/etc. screens so they
 * share one structure, spacing and back-button treatment.
 */
export function AppHeader({
  title,
  onBack,
  action,
  right,
  inModal = false,
}: {
  title: string;
  onBack?: () => void;
  action?: {
    icon: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
    label: string;
    /** An add-on with its own look; the accent otherwise. */
    color?: string;
  };
  right?: React.ReactNode;
  /**
   * Drop the status-bar inset, for a header inside a presented sheet.
   *
   * A `presentation: 'modal'` screen is ALREADY inset below the status bar by
   * iOS — it starts partway down the display with the previous screen showing
   * above it. Adding `insets.top` on top of that counted the notch twice and
   * left a tall empty band above the title, which is why the health forms sat
   * noticeably lower than every other sheet in the app.
   *
   * An explicit flag rather than trying to detect the presentation: a header
   * cannot know how its screen was routed, and guessing from `insets.top === 0`
   * fails on the devices that have no notch.
   */
  inModal?: boolean;
}) {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  /*
   * A screen opened straight from a link (a notification, Shortcuts, Spotlight)
   * has nothing under it, so `router.back()` is a no-op that logs a GO_BACK
   * error and leaves the user stuck. Land them on the dashboard instead.
   */
  const handleBack = onBack
    ? () => (router.canGoBack() ? onBack() : router.replace('/'))
    : undefined;
  return (
    <View
      style={{
        paddingTop: (inModal ? 0 : insets.top) + space.md,
        paddingHorizontal: space.lg,
        paddingBottom: space.sm,
        backgroundColor: colors.canvas,
        borderBottomWidth: 1,
        borderBottomColor: colors.hairline,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      {onBack ? (
        <Pressable
          onPress={handleBack}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
      ) : (
        <View style={{ width: 24 }} />
      )}
      {/* Wraps rather than truncating or pushing the action off screen: a
          collection or trip name is the user's own and can be long. */}
      <Text variant="title" style={{ flex: 1, textAlign: 'center', marginHorizontal: space.sm }}>
        {title}
      </Text>
      {right ??
        (action ? (
          <Pressable
            onPress={action.onPress}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Ionicons name={action.icon} size={28} color={action.color ?? colors.accent} />
          </Pressable>
        ) : (
          <View style={{ width: 24 }} />
        ))}
    </View>
  );
}

/**
 * A titled group: a section label (with an optional note) over a Surface that
 * holds a set of rows, divided from the header. The standard way to present a
 * grouped list — replaces the per-screen `<Label>` + `<Surface padded={false}>`
 * reimplementations (settings, income, accounts, category/account detail…).
 */
/**
 * The header every onboarding step opens with: "STEP N OF 5", a progress bar,
 * a title and a line of explanation.
 *
 * One component rather than the same four elements pasted into five screens —
 * the bar has to advance in lockstep with the label, and two copies of that
 * pairing is two chances for a screen to say "step 3" while filling four
 * segments.
 *
 * The bar sits directly under the label because they are the same statement
 * twice: "STEP 2 OF 5" is a number to parse, the filled bar is a glance. Split
 * apart — the label above the title and the bar below the description — they
 * read as two unrelated pieces of chrome.
 *
 * ## It is pinned, not scrolled
 *
 * This renders as a SIBLING of the step's scroll area rather than its first
 * child, so "where am I in setup?" stays answerable after the first flick.
 * Steps 1, 3 and 4 are long enough to scroll the header away entirely, and a
 * progress bar you have to scroll back up to find is not doing its job.
 *
 * Because it sits outside the scroll area it also owns the top safe-area inset
 * and paints the canvas — content passing underneath must not show through the
 * notch — which is why each screen's scroll container no longer adds
 * `insets.top` of its own.
 *
 * ## Going back
 *
 * `onBack` puts a back control on the step label's row. Onboarding is a forward
 * push stack with no native header, so without this the ONLY way back was the
 * iOS edge-swipe — undiscoverable, and unavailable on Android. Steps that have
 * nowhere to go back to (the first one) simply omit the prop and the row keeps
 * its layout.
 */
export function StepHeader({
  step,
  total = 5,
  title,
  onBack,
  children,
}: {
  step: number;
  total?: number;
  title: string;
  /** Shows a back control. Omit on the first step, which has no previous one. */
  onBack?: () => void;
  /** The line of explanation under the title. */
  children?: React.ReactNode;
}) {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={{
        gap: 2,
        backgroundColor: colors.canvas,
        paddingTop: insets.top + space.lg,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
      }}
    >
      {onBack ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          {/*
            Pulled left by its own padding so the arrow's optical edge lines up
            with the title below it, while the tap target stays a comfortable
            size rather than shrinking to the glyph.
          */}
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={8}
            style={({ pressed }) => ({
              marginLeft: -space.xs,
              paddingVertical: 2,
              paddingHorizontal: space.xs,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Ionicons name="chevron-back" size={18} color={colors.inkMuted} />
          </Pressable>
          <Label>{`STEP ${step} OF ${total}`}</Label>
        </View>
      ) : (
        <Label>{`STEP ${step} OF ${total}`}</Label>
      )}

      <View
        accessibilityRole="progressbar"
        accessibilityLabel={`Step ${step} of ${total}`}
        style={{ flexDirection: 'row', gap: space.xs, paddingVertical: space.xs }}
      >
        {Array.from({ length: total }, (_, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: 4,
              borderRadius: 2,
              backgroundColor: i < step ? colors.accent : colors.hairline,
            }}
          />
        ))}
      </View>

      <Text variant="title">{title}</Text>
      {typeof children === 'string' ? (
        <Text variant="small" tone="muted">
          {children}
        </Text>
      ) : (
        children
      )}
    </View>
  );
}

export function Section({
  title,
  note,
  children,
  accent,
  icon,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
  /**
   * Tint the card's border and its heading, marking the section as belonging to
   * a named feature rather than being ordinary settings chrome.
   *
   * Kept to the border and the label on purpose: a tinted background or a
   * thicker rule would make the section shout for attention it does not need,
   * and every row inside it still has to read as a plain settings row.
   */
  accent?: string;
  /**
   * A glyph beside the heading, for a section that belongs to a named feature.
   *
   * Takes `accent`'s colour when one is set, so the icon, the label and the
   * border stay a single deliberate accent rather than three near-matches.
   */
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  const { colors, space } = useTheme();
  return (
    <Surface style={accent ? { gap: space.xs, borderColor: accent } : { gap: space.xs }} padded={false}>
      <View style={{ padding: space.lg, paddingBottom: note ? space.xs : space.md, gap: space.xs }}>
        {icon ? (
          <Row gap={6}>
            <Ionicons name={icon} size={12} color={accent ?? colors.inkMuted} />
            <Label color={accent}>{title}</Label>
          </Row>
        ) : (
          <Label color={accent}>{title}</Label>
        )}
        {note ? (
          <Text variant="caption" tone="muted">
            {note}
          </Text>
        ) : null}
      </View>
      <Divider />
      {children}
    </Surface>
  );
}

export function Empty({
  icon,
  title,
  message,
  actionLabel,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { colors, space } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xxxl, gap: space.sm }}>
      <Glyph icon={icon} color={colors.inkMuted} size={52} />
      <Text variant="heading">{title}</Text>
      <Text variant="small" tone="muted" style={{ textAlign: 'center', maxWidth: 280 }}>
        {message}
      </Text>
      {actionLabel && onAction ? (
        <Button label={actionLabel} onPress={onAction} variant="ghost" />
      ) : null}
    </View>
  );
}

/**
 * A two-or-three-way exclusive choice, rendered as one pill with the selected
 * segment raised out of a sunken track.
 *
 * For a small, FIXED set of modes where seeing the alternatives matters — the
 * account/card switch, the manual/paste switch on the entry form. Anything
 * longer belongs in a picker: segments divide the width evenly, so a fourth
 * option starts truncating labels.
 *
 * Lived inside the Accounts screen until a second caller needed it; shared here
 * so the two cannot drift into looking like different controls.
 */
export function Segmented({
  options,
  selectedKey,
  onSelect,
}: {
  options: { key: string; label: string; icon: keyof typeof Ionicons.glyphMap }[];
  selectedKey: string;
  onSelect: (key: string) => void;
}) {
  const { colors, radius, space } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: colors.surfaceSunken,
        borderRadius: radius.md,
        padding: 4,
        gap: 4,
      }}
    >
      {options.map((option) => {
        const selected = selectedKey === option.key;
        return (
          <Pressable
            key={option.key}
            onPress={() => onSelect(option.key)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              paddingVertical: 11,
              borderRadius: radius.sm,
              backgroundColor: selected ? colors.surface : 'transparent',
              ...(selected
                ? {
                    borderWidth: 1,
                    borderColor: colors.hairline,
                    shadowColor: '#000',
                    shadowOpacity: 0.06,
                    shadowRadius: 4,
                    shadowOffset: { width: 0, height: 1 },
                  }
                : {}),
            }}
          >
            <Ionicons
              name={option.icon}
              size={17}
              color={selected ? colors.accent : colors.inkSecondary}
            />
            <Text
              variant="small"
              color={selected ? colors.ink : colors.inkSecondary}
              style={{ fontWeight: selected ? '800' : '600' }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
