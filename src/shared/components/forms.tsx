import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CATEGORY_COLORS } from '../data/categoryColors';
import { ALL_ICONS, CATEGORY_ICONS } from '../data/categoryIcons';
import {
  CATEGORY_DEFAULT_FREQUENCIES,
  FREQUENCY_SHORT_LABEL,
  FREQUENCY_HINT,
  FREQUENCY_LABEL,
  SUBCATEGORY_FREQUENCIES,
  type SubcategoryFrequency,
} from '~/db/schema';
import { formatAmountInput, formatMoney } from '~/shared/lib/money';
import {
  evaluateAmountExpression,
  formatAmountExpression,
} from '~/shared/lib/amountExpression';
import { useTheme } from '../theme/ThemeProvider';
import { BottomSheet, Label, Row, Text } from './ui';

/**
 * The round ✕ that empties a text input — the one clear affordance every input
 * in the app uses.
 *
 * Fixed 32×32 box and `flexShrink: 0`, so dropped into a `flexDirection: 'row'`
 * beside a `flex: 1` input it takes its own room and never squeezes or wraps
 * the row. Render it only while the input has text; callers pass `style` to
 * absolutely position it over an input that is not in a row.
 */
export function ClearTextButton({
  onPress,
  label,
  style,
  size = 18,
}: {
  onPress: () => void;
  /** What is being cleared, for VoiceOver: "Clear Search". */
  label?: string;
  style?: StyleProp<ViewStyle>;
  size?: number;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={`Clear ${label || 'text'}`}
      style={({ pressed }) => [
        { width: 32, height: 32, flexShrink: 0, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 },
        style,
      ]}
    >
      <Ionicons name="close-circle" size={size} color={colors.inkMuted} />
    </Pressable>
  );
}

/**
 * `ClearTextButton` pinned to the right edge of a standalone (non-row) input.
 *
 * Wrap the input and this in a plain `<View>` and give the input
 * `paddingRight: CLEAR_INSET` so typed text never runs under the ✕.
 * Renders nothing while `visible` is false.
 */
export const CLEAR_INSET = 44;
export function ClearOverlay({
  visible,
  onClear,
  label,
  multiline,
}: {
  visible: boolean;
  onClear: () => void;
  label?: string;
  multiline?: boolean;
}) {
  if (!visible) return null;
  return (
    <View
      style={{
        position: 'absolute',
        right: 6,
        top: multiline ? 8 : 0,
        bottom: multiline ? undefined : 0,
        justifyContent: 'center',
      }}
    >
      <ClearTextButton onPress={onClear} label={label} size={20} />
    </View>
  );
}

/** The single styled input used by every form. */
export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  money = false,
  autoFocus,
  multiline,
  style,
  error,
  editable = true,
  clearable = true,
  maxLength,
  secure,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'decimal-pad';
  /**
   * Treat this as a money field: reshape every keystroke through
   * `formatAmountInput`, so thousands separators appear as the figure grows and
   * nothing but a valid partial number can be typed.
   *
   * Opt-in rather than inferred from `keyboardType`, because plenty of numeric
   * fields are NOT money — an odometer reading, a litre count, a percentage
   * rate, a term in months — and grouping those would be wrong. The caller
   * knows which it is; the keyboard does not.
   *
   * Implies `decimal-pad`: the numeric pad offers punctuation this field would
   * only strip again.
   *
   * The caller therefore always holds a display-formatted string, and
   * `parseAmount` strips the separators again on save. It already tolerates
   * them, so callers need no other change.
   */
  money?: boolean;
  autoFocus?: boolean;
  multiline?: boolean;
  style?: StyleProp<ViewStyle>;
  /**
   * Why the current value cannot be used, shown under the field.
   *
   * The caller decides WHEN to pass this — usually not while the field is still
   * being typed into, since flagging "Enter an amount" against a half-typed
   * value is nagging rather than helping.
   */
  error?: string | null;
  /**
   * Set false for a value this screen SHOWS but does not own — a loan
   * installment, derived from the loan's terms.
   *
   * Rendered as a visibly inert field (sunken ground, muted text) rather than
   * simply ignoring taps: a field that looks editable and silently discards
   * what you type reads as a bug, and the caller is expected to say alongside
   * it where the value does come from.
   */
  editable?: boolean;
  /**
   * Show a round ✕ inside the field while it has text: one tap empties it.
   * On by default — every text field gets one. Pass false only where emptying
   * the field would be meaningless.
   */
  clearable?: boolean;
  maxLength?: number;
  /**
   * A password field: dots instead of characters, no autocorrect, no
   * keyboard learning. `newPassword` lets iOS offer a strong generated one.
   */
  secure?: 'password' | 'newPassword';
}) {
  const { colors, radius, space } = useTheme();
  const showClear = clearable && editable && value.length > 0;
  const handleChange = money ? (next: string) => onChangeText(formatAmountInput(next)) : onChangeText;

  return (
    <View style={[{ gap: space.sm }, style]}>
      {/* An empty label renders nothing — a blank `Label` still occupies a line
          and the container's gap, leaving a stray space above the input for
          the fields that sit inside a sentence and need no caption. */}
      {label ? <Label>{label}</Label> : null}
      <View>
      <TextInput
        value={value}
        onChangeText={handleChange}
        maxLength={maxLength}
        placeholder={placeholder}
        placeholderTextColor={colors.inkMuted}
        keyboardType={money ? 'decimal-pad' : keyboardType}
        autoFocus={autoFocus}
        multiline={multiline}
        editable={editable}
        accessibilityLabel={label}
        {...(secure
          ? {
              secureTextEntry: true,
              autoCapitalize: 'none' as const,
              autoCorrect: false,
              spellCheck: false,
              textContentType: secure,
              autoComplete: secure === 'newPassword' ? ('new-password' as const) : ('current-password' as const),
            }
          : {})}
        style={{
          backgroundColor: editable ? colors.surface : colors.surfaceSunken,
          borderRadius: radius.md,
          borderWidth: 1,
          // The border carries the error too, so the field itself is marked
          // rather than only the sentence beneath it.
          borderColor: error ? colors.danger : colors.hairline,
          paddingHorizontal: space.md,
          paddingRight: showClear ? CLEAR_INSET : space.md,
          paddingVertical: 13,
          fontSize: 16,
          fontWeight: '400' as const,
          // Explicit zero so placeholder + typed text read as plain body text,
          // never picking up a wide tracking from a parent/label style.
          letterSpacing: 0,
          color: editable ? colors.ink : colors.inkSecondary,
          minHeight: multiline ? 88 : undefined,
          textAlignVertical: multiline ? 'top' : 'center',
        }}
      />
      <ClearOverlay visible={showClear} onClear={() => onChangeText('')} label={label} multiline={multiline} />
      </View>
      {error ? (
        <Text variant="caption" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The category identity field: the chosen icon as a leading tile INSIDE the
 * input box, then the name. One aligned control (tile height = input height) so
 * create- and edit-category read identically, and the live-suggested icon sits
 * right where you type. The tile is tappable to jump to the icon picker.
 */
export function NameWithIconField({
  label = 'Name',
  value,
  onChangeText,
  icon,
  iconColor,
  placeholder,
  autoFocus,
  onPressIcon,
  editable = true,
}: {
  label?: string;
  value: string;
  onChangeText: (text: string) => void;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  placeholder?: string;
  autoFocus?: boolean;
  /** Optional: tap the leading tile (e.g. to open the icon picker). */
  onPressIcon?: () => void;
  /**
   * Set false for a name this screen SHOWS but does not own — a loan line's
   * name is derived from the loan's terms. Rendered inert the same way `Field`
   * does it, so the two read alike on a screen that uses both.
   */
  editable?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const Tile = onPressIcon ? Pressable : View;
  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: editable ? colors.surface : colors.surfaceSunken,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: colors.hairline,
          paddingLeft: space.md,
          paddingRight: space.md,
        }}
      >
        {/* Plain suggested-icon glyph (no tinted tile), with a hairline divider
            separating it from the text so it reads as a leading affordance. */}
        <Tile
          {...(onPressIcon ? { onPress: onPressIcon, accessibilityRole: 'button' as const, accessibilityLabel: 'Change icon', hitSlop: 8 } : {})}
          style={{ alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name={icon} size={22} color={iconColor} />
        </Tile>
        <View
          style={{
            width: StyleSheet.hairlineWidth,
            alignSelf: 'stretch',
            marginVertical: 10,
            marginLeft: space.md,
            backgroundColor: colors.hairline,
          }}
        />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.inkMuted}
          autoFocus={autoFocus}
          editable={editable}
          accessibilityLabel={label}
          style={{
            flex: 1,
            paddingLeft: space.md,
            paddingVertical: 14,
            fontSize: 16,
            fontWeight: '400',
            letterSpacing: 0,
            color: editable ? colors.ink : colors.inkSecondary,
          }}
        />
        {editable && value.length > 0 ? (
          <ClearTextButton onPress={() => onChangeText('')} label={label} style={{ marginRight: -6 }} />
        ) : null}
      </View>
    </View>
  );
}

export interface SelectOption {
  key: string;
  label: string;
  /**
   * What a screen reader says, when the visible label is an abbreviation.
   *
   * A pill in a one-row selector is shortened to fit ("Budget" for "Spending
   * budget"), and abbreviating for space is a visual compromise that should not
   * reach someone who cannot see the layout it was made for. Defaults to
   * `label`.
   */
  spokenLabel?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  color?: string;
}

/** Wrapping pill selector. Selection shows as fill + weight, not colour alone. */
export function PillSelect({
  label,
  options,
  selectedKey,
  onSelect,
  singleRow = false,
}: {
  label?: string;
  options: readonly SelectOption[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /**
   * Keep every option on ONE line, sharing the width equally.
   *
   * Opt-in rather than the default because it only suits short, comparable
   * labels. A wrapped set of pills reads as a loose bag of choices, which is
   * right for something like an icon picker but wrong for a small fixed set
   * that is really one decision — those read better as a single segmented row,
   * where the options line up and can be compared at a glance.
   *
   * Labels are allowed to shrink and truncate rather than pushing the row wider
   * than its container, since the hint line underneath carries the full meaning.
   */
  singleRow?: boolean;
}) {
  const { colors, radius, space } = useTheme();

  return (
    <View style={{ gap: space.sm }}>
      {label ? <Label>{label}</Label> : null}
      <View
        style={{
          flexDirection: 'row',
          gap: singleRow ? 6 : space.sm,
          flexWrap: singleRow ? 'nowrap' : 'wrap',
        }}
      >
        {options.map((option) => {
          const selected = selectedKey === option.key;
          const accent = option.color ?? colors.accent;
          return (
            <Pressable
              key={option.key}
              onPress={() => onSelect(option.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.spokenLabel ?? option.label}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: singleRow ? 'center' : undefined,
                gap: 6,
                paddingVertical: 9,
                // Equal shares of the row, and `minWidth: 0` so a long label
                // truncates inside its pill instead of forcing an overflow.
                ...(singleRow
                  ? { flex: 1, minWidth: 0, paddingHorizontal: space.sm }
                  : { paddingHorizontal: space.md }),
                borderRadius: radius.pill,
                backgroundColor: selected ? accent : colors.surface,
                borderWidth: 1,
                borderColor: selected ? accent : colors.hairline,
              }}
            >
              {option.icon ? (
                <Ionicons
                  name={option.icon}
                  size={14}
                  color={selected ? colors.inkInverse : colors.inkSecondary}
                />
              ) : null}
              <Text
                variant="small"
                color={selected ? colors.inkInverse : colors.inkSecondary}
                style={{ fontWeight: selected ? '700' : '500' }}
                // One line only in row mode, shrinking to fit before it clips —
                // a long label beside shorter siblings would otherwise either
                // wrap the pill to two lines or push the row too wide.
                numberOfLines={singleRow ? 1 : undefined}
                adjustsFontSizeToFit={singleRow || undefined}
                minimumFontScale={singleRow ? 0.85 : undefined}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * A currency amount input. Two looks from one component:
 *  - `hero` (default): a large, centered figure with the currency as a muted
 *    prefix — the headline "how much" on add/log screens.
 *  - non-hero: a bordered field like any other, for a secondary amount.
 * Replaces the four separately-tuned big-number inputs across the app so the
 * headline amount looks identical everywhere.
 */
export function AmountField({
  value,
  onChangeText,
  currency,
  label,
  hero = true,
  autoFocus,
  placeholder = '0',
  error,
  allowExpression = false,
}: {
  value: string;
  onChangeText: (text: string) => void;
  currency: string;
  label?: string;
  hero?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  /** Why the amount cannot be saved. See `validateAmount` in core/money. */
  error?: string | null;
  /**
   * Accept a sum — "100 + 5,000 + 1,000" — and show the running total.
   *
   * Opt-in, because most money fields record ONE figure that already happened:
   * a payment's amount is what the receipt says, and arithmetic there invites
   * typing a calculation where a fact belongs. A plan amount is the opposite —
   * it is assembled from parts the user knows separately — so the screens that
   * set one turn this on. See `amountExpression.ts`.
   *
   * The caller still holds a plain string; it is the expression text, and
   * `amountExpressionTotal` turns it into minor units on save.
   */
  allowExpression?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);

  /*
   * Every keystroke is reshaped before it reaches the caller, so thousands
   * separators appear as the number grows and nothing but a valid partial
   * number can be typed. Done HERE rather than in each screen so every money
   * field in the app behaves identically — there are several, and they had
   * drifted into accepting whatever the keyboard emitted.
   *
   * The caller therefore always holds a display-formatted string; `parseAmount`
   * strips the separators again on save.
   */
  const handleChange = (next: string) =>
    onChangeText(allowExpression ? formatAmountExpression(next) : formatAmountInput(next));

  /*
   * The running total, shown only once the field holds an actual sum.
   *
   * A single figure needs no total — it would just repeat the number already on
   * screen, which reads as the field having misunderstood something.
   */
  const expression = allowExpression ? evaluateAmountExpression(value) : null;
  const showTotal = Boolean(expression?.isSum && expression.total !== null);

  /*
   * The headline shrinks as the number grows.
   *
   * `TextInput` has no `adjustsFontSizeToFit` — that is a `Text` prop — so the
   * size is stepped from the character count instead. Without it a seven-figure
   * amount ran past both edges of the sheet and the user could not read the
   * figure they had just typed.
   *
   * Stepped rather than continuous so the digits do not jitter on every
   * keystroke: the size holds until the number genuinely needs more room.
   */
  const heroFontSize = value.length > 12 ? 28 : value.length > 9 ? 34 : 42;
  const currencyChip = (ghost: boolean) => (
    <View
      // The ghost copy only reserves width; hidden from screen readers.
      accessibilityElementsHidden={ghost}
      importantForAccessibility={ghost ? 'no-hide-descendants' : 'auto'}
      pointerEvents="none"
      style={{
        opacity: ghost ? 0 : 1,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: radius.pill,
        backgroundColor: focused ? colors.accentSoft : colors.surfaceRaised,
      }}
    >
      <Text
        variant="caption"
        style={{ fontWeight: '700', letterSpacing: 0.6, color: focused ? colors.accentInk : colors.inkSecondary }}
      >
        {currency}
      </Text>
    </View>
  );
  const showHint = !focused && value.length === 0;

  if (!hero) {
    return (
      <View style={{ gap: space.sm }}>
        {label ? <Label>{label}</Label> : null}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            backgroundColor: colors.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: error ? colors.danger : colors.hairline,
            paddingHorizontal: space.md,
          }}
        >
          <Text variant="small" tone="muted">
            {currency}
          </Text>
          <TextInput
            value={value}
            onChangeText={handleChange}
            /*
              `numbers-and-punctuation` rather than `decimal-pad` when a sum is
              allowed: the decimal pad has no `+`, so the feature would be
              unreachable on the keyboard the field itself opens.
            */
            keyboardType={allowExpression ? 'numbers-and-punctuation' : 'decimal-pad'}
            autoFocus={autoFocus}
            placeholder={placeholder}
            placeholderTextColor={colors.inkMuted}
            accessibilityLabel={label ?? 'Amount'}
            style={{ flex: 1, paddingVertical: 13, fontSize: 16, fontWeight: '400', color: colors.ink, letterSpacing: 0 }}
          />
          {value.length > 0 ? (
            <ClearTextButton onPress={() => onChangeText('')} label={label ?? 'Amount'} style={{ marginRight: -6 }} />
          ) : null}
        </View>

        {/* The total of a sum, under the field that produced it. */}
        {showTotal ? (
          <Row align="center" gap={space.xs}>
            <Ionicons name="calculator-outline" size={13} color={colors.inkMuted} />
            <Text variant="caption" tone="muted">
              {expression!.terms.length} amounts ={' '}
            </Text>
            <Text variant="caption" style={{ fontWeight: '700', color: colors.ink }}>
              {/* Decimals shown only when the total has them: "6,100" for a sum
                  of round figures, "12.75" when the cents are real. Rounding
                  them away here would make the total contradict the terms. */}
              {currency}{' '}
              {formatMoney(expression!.total!, {
                showCurrency: false,
                showDecimals: expression!.total! % 100 !== 0,
              })}
            </Text>
          </Row>
        ) : null}

        {error ? (
          <Text variant="caption" color={colors.danger}>
            {error}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={{ gap: space.sm }}>
      {label ? <Label>{label}</Label> : null}
      {/*
        The figure sits in a sunken "well" so it reads as a field, not a label.

        A bare centred "LKR 0" looked like a read-only total: nothing said it
        could be typed into. The well keeps the big centred figure but gives it
        an edge, the whole well focuses the input on tap (the digits alone were
        a small target), and the border turns accent while editing so the user
        sees where the keyboard is writing.

        Padded and width-bounded so a big figure cannot reach the edges;
        symmetric horizontal padding leaves room for the ✕ at the right without
        pulling the figure off centre.
      */}
      <Pressable
        onPress={() => inputRef.current?.focus()}
        accessible={false}
        style={{
          alignSelf: 'stretch',
          // Left-aligned like every other field: the figure starts where the
          // label does, and grows rightward toward the ✕.
          alignItems: 'flex-start',
          gap: 6,
          paddingLeft: space.lg,
          paddingRight: 48,
          paddingTop: space.md,
          paddingBottom: showHint ? space.sm + 2 : space.md,
          minHeight: 84,
          justifyContent: 'center',
          borderRadius: radius.xl,
          // A faint accent wash while typing — the field visibly "lights up"
          // without a loud fill (soft tiles, never solid brand colour).
          backgroundColor: focused && !error ? `${colors.accent}12` : colors.surfaceSunken,
          borderWidth: 1.5,
          borderColor: error ? colors.danger : focused ? colors.accent : colors.hairline,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          {/* Currency as a soft chip: it reads as the unit of the field rather
              than a second, competing number beside the digits. */}
          {currencyChip(false)}
          <TextInput
            ref={inputRef}
            value={value}
            onChangeText={handleChange}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            // `decimal-pad` rather than `numeric`: the numeric pad on iOS offers
            // punctuation this field would only strip again, and no minus sign is
            // wanted on an amount.
            keyboardType="decimal-pad"
            autoFocus={autoFocus}
            placeholder={placeholder}
            placeholderTextColor={colors.inkFaint}
            selectionColor={colors.accent}
            cursorColor={colors.accent}
            accessibilityLabel={label ?? 'Amount'}
            style={{
              fontSize: heroFontSize,
              fontWeight: '800',
              letterSpacing: -1.2,
              color: error ? colors.danger : colors.ink,
              // Sized to its CONTENT, not a fixed floor: a min width left slack
              // right of the digits and pushed the figure off centre.
              flexShrink: 1,
              textAlign: 'left',
              padding: 0,
            }}
          />
          {/* An invisible twin of the chip balances the row, so the DIGITS sit
              on the well's centre line (over the hint) instead of the
              chip+digits group — which pushed the figure right of centre. */}
          {currencyChip(true)}
        </View>
        {/* Says outright that this is where the amount goes — only while it is
            empty and idle, so it never sits under a real figure. */}
        {showHint ? (
          <Row align="center" gap={5}>
            <Ionicons name="keypad-outline" size={12} color={colors.inkMuted} />
            <Text variant="caption" tone="muted">
              Tap to enter amount
            </Text>
          </Row>
        ) : null}
        {value.length > 0 ? (
          <View style={{ position: 'absolute', right: 10, top: 0, bottom: 0, justifyContent: 'center' }}>
            <ClearTextButton onPress={() => onChangeText('')} label={label ?? 'Amount'} size={20} />
          </View>
        ) : null}
      </Pressable>
      {error ? (
        <Text variant="caption" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** A single tappable icon tile — shared by the inline row and the picker sheet. */
function IconTile({
  icon,
  selected,
  accent,
  onPress,
  label,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  selected: boolean;
  accent: string;
  onPress: () => void;
  label?: string;
}) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={{
        width: 52,
        height: 52,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: selected ? accent : colors.hairline,
        backgroundColor: selected ? `${accent}1F` : colors.surface,
      }}
    >
      <Ionicons name={icon} size={22} color={selected ? accent : colors.inkSecondary} />
    </Pressable>
  );
}

/**
 * The one category icon picker. Shows a SINGLE row: the currently-selected icon
 * first (so a name-suggested icon leads), then the common quick-pick icons, then
 * a "more" tile that opens a searchable sheet over the full catalog. Keeps the
 * form compact while still giving access to every icon. Used by create- and
 * edit-category so they always offer the same icons.
 */
/**
 * Pick a category colour from the curated set.
 *
 * A wrapping grid of swatches rather than a row with a "more" tile: there are
 * only nineteen and they are the whole vocabulary, so hiding any of them behind
 * a second tap would make the user hunt for a colour they can see is missing.
 * Icons need the overflow because there are hundreds; colours do not.
 *
 * Selection is drawn as a RING around the swatch plus a tick inside it, not as
 * a border colour change. Colour alone cannot signal selection in a control
 * whose every option is a different colour — and the tick is what makes the
 * state legible to someone who cannot separate two adjacent hues.
 */
export function ColorPicker({
  label = 'Colour',
  value,
  onChange,
  /**
   * Set when the shown colour came from the name rather than from a tap, so
   * the control can say so. Without it a swatch lights up on its own as the
   * user types and reads as a bug rather than as help.
   */
  suggested = false,
}: {
  label?: string;
  value: string;
  onChange: (color: string) => void;
  suggested?: boolean;
}) {
  const { colors, space } = useTheme();

  return (
    <View style={{ gap: space.sm }}>
      <Row justify="space-between">
        <Label>{label}</Label>
        {suggested ? (
          <Row gap={4}>
            <Ionicons name="sparkles" size={11} color={colors.inkMuted} />
            <Text variant="caption" tone="muted">
              Suggested from the name
            </Text>
          </Row>
        ) : null}
      </Row>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {CATEGORY_COLORS.map((colour) => {
          const selected = colour.value.toUpperCase() === value.toUpperCase();
          return (
            <Pressable
              key={colour.value}
              onPress={() => onChange(colour.value)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={colour.label}
              hitSlop={4}
              style={({ pressed }) => ({
                width: 38,
                height: 38,
                borderRadius: 19,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colour.value,
                opacity: pressed ? 0.7 : 1,
                /*
                 * The ring is drawn as a border in the CANVAS colour with an
                 * outer shadow-free outline, so it reads as a gap between the
                 * swatch and a thin accent ring regardless of which hue sits
                 * underneath — a single contrasting border would disappear
                 * against whichever swatch happened to match it.
                 */
                borderWidth: selected ? 3 : 0,
                borderColor: colors.canvas,
                ...(selected
                  ? {
                      outlineWidth: 2,
                      outlineColor: colour.value,
                      outlineStyle: 'solid',
                    }
                  : null),
              })}
            >
              {selected ? <Ionicons name="checkmark" size={17} color="#FFFFFF" /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function IconPicker({
  label = 'Icon',
  value,
  onChange,
  accent,
}: {
  label?: string;
  value: keyof typeof Ionicons.glyphMap;
  onChange: (icon: keyof typeof Ionicons.glyphMap) => void;
  accent: string;
}) {
  const { colors, radius, space } = useTheme();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [query, setQuery] = useState('');

  // The inline row: selected icon first, then the quick-pick set, de-duped, so
  // the chosen icon (which may be from the full catalog) is always visible.
  const quick = CATEGORY_ICONS.map((e) => e.icon);
  const row = [value, ...quick.filter((i) => i !== value)].slice(0, 5);

  const results = ALL_ICONS.filter((e) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return e.label.toLowerCase().includes(q) || e.icon.toLowerCase().includes(q);
  });

  return (
    <View style={{ gap: space.sm }}>
      <Label>{label}</Label>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {row.map((icon) => (
          <IconTile
            key={icon}
            icon={icon}
            selected={icon === value}
            accent={accent}
            onPress={() => onChange(icon)}
          />
        ))}
        {/* "More" tile — opens the searchable catalog. */}
        <Pressable
          onPress={() => setSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="More icons"
          style={{
            width: 52,
            height: 52,
            borderRadius: radius.md,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1.5,
            borderStyle: 'dashed',
            borderColor: colors.hairlineStrong,
            backgroundColor: colors.surface,
          }}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.inkSecondary} />
        </Pressable>
      </View>

      <BottomSheet bare
        visible={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          setQuery('');
        }}
        title="Choose an icon"
      >
        <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.sm,
              backgroundColor: colors.surfaceSunken,
              borderRadius: radius.md,
              paddingHorizontal: space.md,
            }}
          >
            <Ionicons name="search" size={16} color={colors.inkMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search icons…"
              placeholderTextColor={colors.inkMuted}
              accessibilityLabel="Search icons"
              style={{ flex: 1, paddingVertical: 11, fontSize: 15, color: colors.ink }}
            />
            {query.length > 0 ? (
              <ClearTextButton onPress={() => setQuery('')} label="Search icons" style={{ marginRight: -6 }} />
            ) : null}
          </View>
        </View>
        <ScrollView contentContainerStyle={{ padding: space.lg, paddingTop: 0 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            {results.map((entry) => (
              <IconTile
                key={entry.icon}
                icon={entry.icon}
                selected={entry.icon === value}
                accent={accent}
                label={entry.label}
                onPress={() => {
                  onChange(entry.icon);
                  setSheetOpen(false);
                  setQuery('');
                }}
              />
            ))}
            {results.length === 0 ? (
              <Text variant="small" tone="muted">
                No icons match “{query}”.
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

/**
 * The one frequency selector used everywhere a subcategory/bill cadence is
 * chosen. Draws its options and labels from the schema's canonical source
 * (FREQUENCY_LABEL / CATEGORY_DEFAULT_FREQUENCIES) so ordering and wording can
 * never drift between screens. `includeOngoing` adds the ongoing option for
 * per-bill pickers; leave it off for a category's *default* cadence.
 */
export function FrequencyPicker({
  label = 'Frequency',
  value,
  onChange,
  includeOngoing = false,
}: {
  label?: string;
  value: SubcategoryFrequency;
  onChange: (value: SubcategoryFrequency) => void;
  includeOngoing?: boolean;
}) {
  const options = (includeOngoing ? SUBCATEGORY_FREQUENCIES : CATEGORY_DEFAULT_FREQUENCIES).map(
    // Short labels: these sit four-across on one row, and the hint line below
    // carries the full meaning of whichever is selected. The full wording is
    // kept for screen readers, which have no such constraint.
    (key) => ({ key, label: FREQUENCY_SHORT_LABEL[key], spokenLabel: FREQUENCY_LABEL[key] }),
  );
  return (
    <View style={{ gap: 6 }}>
      <PillSelect
        label={label}
        options={options}
        selectedKey={value}
        onSelect={(key) => onChange(key as SubcategoryFrequency)}
        // One row: these are four alternatives to one question, and wrapping
        // them onto two lines made the set read as two groups.
        singleRow
      />
      {/* One line saying what the chosen cadence actually does. "Spending
          budget" especially needs it: it behaves unlike the other three (many
          entries summed, never ticked off as a whole) and a two-word pill
          cannot carry that. */}
      <Text variant="caption" tone="muted">
        {FREQUENCY_HINT[value]}
      </Text>
    </View>
  );
}

