import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { shortWhen } from '~/shared/lib/dates';
import { formatMoney } from '~/shared/lib/money';
import { draftHintMeta, draftKindLabel } from '~/features/sms/logic/draftLabels';
import { accountFragmentOf } from '~/features/sms/logic/accountMasks';
import { extractStatementBill, type StatementBill } from '~/features/sms/logic/smsParser';
import { accountLabelFor, cardForAccount, statedForeign, type SmsDraft } from '~/features/sms/logic/smsReconcile';
import { useAppSelector } from '~/store/useAppStore';
import type { Card } from '~/db/schema';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { Text } from '~/shared/components/ui';

/**
 * A statement's arithmetic, in one line: "189 units · Rs 9,071.79 + 23.84 due".
 *
 * Built as parts and joined, so a statement missing any of them (not every
 * utility prints units, and a bill with no arrears has no outstanding row)
 * degrades to the parts it does have rather than showing a gap or a zero.
 */
function statementSummary(bill: StatementBill): string {
  const parts: string[] = [];

  if (bill.units !== null) parts.push(`${bill.units} units`);

  /*
   * The arrears are shown as an ADDITION to this month's charge, not as a
   * separate total, because that is the sum the amount on the card represents.
   * Omitted entirely when there are none — "+ Rs 0.00 carried over" is noise on
   * the overwhelming majority of bills.
   */
  if (bill.monthlyBillMinor !== null) {
    const carried =
      bill.outstandingMinor !== null && bill.outstandingMinor > 0
        ? ` + ${formatMoney(bill.outstandingMinor, { showDecimals: true })} carried over`
        : '';
    parts.push(`${formatMoney(bill.monthlyBillMinor, { showDecimals: true })}${carried}`);
  }

  return parts.join(' · ');
}

/**
 * One parsed-from-SMS draft, as a compact card built around three tiers.
 *
 * These arrive in a stack, so the card is organised by what a reviewer needs
 * rather than by what the message contains:
 *
 *   1. What and how much — merchant and amount, one line, the heaviest weight.
 *   2. What it maps to — the suggestion band, full width, immediately above the
 *      buttons that accept or replace it. This is the card's question.
 *   3. Where it came from — account and date/time, the quietest line, there to
 *      be confirmed at a glance rather than decided on. When the SMS's digits
 *      match one of the user's accounts it is named, which is the strongest
 *      available evidence that the draft is really theirs.
 *
 * Both the body tap and the left button open the detail modal
 * (app/sms/[id].tsx); keeping all editing there is what lets the card stay this
 * small.
 */
export function SmsDraftCard({
  draft,
  cards,
  matchedBillName,
  onOpen,
  onConfirm,
  onDismiss,
  repayment,
  onRepay,
  cashWalletName,
  canCreateLine = true,
  moneyIntoName,
}: {
  /**
   * A transfer in with no line to file it on, that landed in this account of
   * yours. The card's answer is "Money into <account>" and confirming records
   * it there — see `logDraftAsMoneyIn`.
   */
  moneyIntoName?: string;
  /**
   * False when the hint has nowhere to go (no catalog line, or the user
   * archived it — see `draftCanCreateLine`). The hint then does not count as
   * a match: "Yes, log this" stays off and the card asks for a category.
   */
  canCreateLine?: boolean;
  /**
   * ATM cash: the wallet it goes into. Set, the card's one answer is "Keep in
   * <wallet>" and confirming moves it there — never a spending category.
   */
  cashWalletName?: string;
  draft: SmsDraft;
  /**
   * An open buddy loan this transfer pays back EXACTLY — see
   * `suggestedRepayment`. Offered only when no category was found, so a
   * transfer to the friend who covered dinner reads "Pays back Nuwan" instead
   * of "Needs a category".
   */
  repayment?: { personName: string; direction: 'lent' | 'borrowed' } | null;
  /** Record the draft as that repayment. */
  onRepay?: () => void;
  /** All accounts, used to name which one the SMS's digits point at. */
  cards: readonly Card[];
  /** Name of the currently-matched bill, or undefined when none is chosen. */
  matchedBillName?: string;
  /** Open the detail modal — fired by tapping the body or the left action. */
  onOpen: () => void;
  /**
   * Discard this detection without logging it — a duplicate alert, a misread
   * promo, a transfer between the user's own accounts.
   */
  onDismiss: () => void;
  /** Log the draft against its current mapping. */
  onConfirm: () => void;
}) {
  const { colors, radius, space } = useTheme();

  const { parsed, hint } = draft;
  const hintMeta = draftHintMeta(draft);
  const isCredit = parsed.direction === 'credit';
  /**
   * Whether "Yes, log this" has somewhere to put the money.
   *
   * A matched BILL is the obvious case. A detected HINT counts too, even with no
   * bill behind it: the hint names a category, and confirming creates or reuses
   * the line it points at (see `createLineForDraft`).
   *
   * Previously this required a bill, so a draft reading "Looks like Groceries"
   * showed its own suggestion next to a dead button — the app had detected the
   * category and then refused to act on it, which reads as broken.
   */
  const hasBill = draft.subcategoryId !== '' || Boolean(matchedBillName);
  const isMatched =
    hasBill || (Boolean(hint) && canCreateLine) || Boolean(cashWalletName) || Boolean(moneyIntoName);
  /** No category, but an open loan matches this amount exactly. */
  const repays = !isMatched && repayment && onRepay ? repayment : null;
  // A learned rule fired on this exact merchant — the user has confirmed this
  // mapping before, so committing is genuinely a one-tap confirmation.
  const isExact = draft.confidence === 'exact';

  const kindLabel = draftKindLabel(parsed.kind, isCredit);

  // A recognised account is named in full ("HNB Salary ••4150"); an unrecognised
  // one keeps the bare digits. `matchedCard` is kept alongside the label so the
  // row can style the two cases differently.
  const fragment = accountFragmentOf(parsed);
  const matchedCard = cardForAccount(fragment, cards);
  const accountLabel = accountLabelFor(fragment, cards);

  // Date and time read as one fact, space-joined so they are not split by a dot
  // as though unrelated. The year is dropped for anything in the current year —
  // "22 Jul 8:54 PM" rather than "22 Jul 2026 8:54 PM" — since these are reviewed
  // within days of arriving and the year is what pushed the time off the line.
  const whenLabel = shortWhen(parsed.date, parsed.time);

  /*
   * Re-read from `raw` rather than stored on the draft.
   *
   * The breakdown is presentation, and `raw` is already the source of truth the
   * queue re-parses on every load — so deriving it here keeps the extra figures
   * out of both the ParsedSms shape and the inbox table, and a statement queued
   * by an older build gains the breakdown as soon as this screen renders it.
   */
  const statement = parsed.kind === 'utility' ? extractStatementBill(parsed.raw) : null;

  /*
   * A USD message reads in USD — "+USD 5.51", as the bank said it — with the
   * rupee figure the budget counts beneath it. Leading with the converted
   * rupees made USD interest and a USD salary look like rupee money.
   */
  const homeCurrency = useAppSelector((s) => s.currency);
  const foreign = statedForeign(draft, homeCurrency);
  const figure = `${isCredit ? '+' : ''}${
    foreign
      ? formatMoney(foreign.amountMinor, { currency: foreign.currency, showDecimals: true })
      : formatMoney(draft.amountMinor, { showDecimals: true })
  }`;

  // Two things are deliberately off the provenance line: the detected category,
  // which is the suggestion being proposed and so belongs in the highlighted
  // band; and the kind ("Purchase"), which for a recognised merchant only repeats
  // what the icon and the merchant name already say. Kind survives as the
  // merchant fallback below, where it is the only name we have.

  return (
    /* A plain hairline: the gradient edge belongs to the section that groups
       these rows, not to each row inside it. */
    <View
      style={{
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.hairline,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}
    >
      {/* Tap the body to open the detail modal — the same destination as the
          left action, so the whole card is a safe, non-committing target. */}
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${kindLabel}, ${parsed.merchant || 'transaction'}${parsed.detail ? ` ${parsed.detail}` : ''}, ${figure}${accountLabel ? `, ${accountLabel}` : ''}. Tap for details.`}
        style={({ pressed }) => ({
          paddingHorizontal: space.md,
          paddingTop: space.md,
          paddingBottom: space.sm,
          gap: space.sm,
          backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
        })}
      >
        {/* Icon column, then a two-line text block. The icon spans both lines so
            the text left-aligns as one unit rather than stepping in and out. */}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: radius.sm,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: isCredit ? colors.completedSoft : colors.accentSoft,
            }}
          >
            <Ionicons
              name={(hintMeta?.icon ?? 'chatbox-ellipses-outline') as never}
              size={17}
              color={isCredit ? colors.completed : colors.accent}
            />
          </View>

          <View style={{ flex: 1, gap: 3 }}>
            {/* The merchant gets the whole line — the amount lives in the
                suggestion band below, paired with the category.

                A `detail` follows it in a lighter weight: an ATM receipt yields
                two rows sharing one name, and "HNB ATM Withdrawal — Txn Fee"
                says which half this is. Same Text so the qualifier wraps and
                truncates with the name rather than being clipped separately. */}
            <Text variant="bodyStrong" numberOfLines={1}>
              {parsed.merchant || kindLabel}
              {parsed.detail ? (
                <Text variant="bodyStrong" tone="muted" style={{ fontWeight: '500' }}>
                  {` — ${parsed.detail}`}
                </Text>
              ) : null}
            </Text>

            {/* Provenance. Deliberately the quietest line on the card: facts to
                confirm at a glance, not decisions. The account shrinks first
                because a matched one carries bank, name and digits; the date and
                time hold their width and stay complete. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              {accountLabel ? (
                <>
                  <Ionicons
                    name={matchedCard ? 'card' : 'card-outline'}
                    size={11}
                    color={matchedCard ? colors.inkSecondary : colors.inkMuted}
                  />
                  {/* A recognised account reads a step stronger than an unknown
                      one: it is evidence the draft belongs to the user. */}
                  <Text
                    variant="caption"
                    tone={matchedCard ? 'secondary' : 'muted'}
                    numberOfLines={1}
                    style={{ flexShrink: 1, fontWeight: matchedCard ? '600' : '500' }}
                  >
                    {accountLabel}
                  </Text>
                </>
              ) : null}
              {accountLabel && whenLabel ? (
                <Text variant="caption" color={colors.inkFaint}>
                  ·
                </Text>
              ) : null}
              {whenLabel ? (
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {whenLabel}
                </Text>
              ) : null}
            </View>

            {/* A utility statement's own arithmetic.

                The amount on the right is `Total Due`, and on a statement that
                figure is a SUM — this month's charge plus whatever was carried
                over. Without the breakdown the user has a number they cannot
                tie back to the bill they just read, and no way to see that 24
                rupees of it is last month's arrears. The units come along
                because they are the one figure that explains why the charge
                moved. */}
            {statement ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="flash-outline" size={11} color={colors.inkMuted} />
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  {statementSummary(statement)}
                </Text>
              </View>
            ) : null}

            {/* What the bank actually said, when it said it in another currency.
                The figure on the right is the converted, home-currency amount
                that will be logged — without this line the user cannot reconcile
                it against the message they just read on their phone. */}
            {foreign && draft.foreign ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="swap-horizontal" size={11} color={colors.inkMuted} />
                <Text variant="caption" tone="muted" numberOfLines={1}>
                  ≈ {formatMoney(draft.amountMinor, { showDecimals: true })} in your budget
                </Text>
              </View>
            ) : null}
          </View>

          {/*
            Discard, as a quiet × in the header rather than a third button
            beside the two below.

            Dismissing is not one of the card's two real answers ("this belongs
            to X" / "this is wrong") — it is the exit for a message that should
            never have become a draft. Giving it equal weight would make every
            card look like a three-way decision. Its own Pressable so the tap
            does not fall through to the card body, which opens the detail page.
          */}
          <Pressable
            onPress={onDismiss}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Delete this detection"
            style={({ pressed }) => ({ opacity: pressed ? 0.4 : 1, padding: 2 })}
          >
            <Ionicons name="close" size={16} color={colors.inkMuted} />
          </Pressable>
        </View>

        {/* The card's actual question — category on the left, amount on the
            right — full width and directly above the buttons that answer it, so
            proposal and response read as one block. */}
        <MatchChip
          billName={matchedBillName}
          cashWalletName={cashWalletName}
          moneyIntoName={hasBill ? undefined : moneyIntoName}
          hintLabel={hintMeta?.label}
          isExact={isExact}
          needsBill={!hasBill}
          repaysLabel={
            repays
              ? repays.direction === 'borrowed'
                ? `paying back ${repays.personName}`
                : `${repays.personName} paying you back`
              : undefined
          }
          figure={figure}
          figureColor={isCredit ? colors.completed : colors.ink}
        />
      </Pressable>

      {/* Two actions, fixed positions: remap on the left, commit on the right. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: space.md,
          paddingBottom: space.md,
        }}
      >
        {/*
          Same picker either way, but the label names the actual task.

          Keyed on `isMatched` alone, NOT on the hint. A hint is a *category*
          guess with no bill behind it, so the confirm button stays disabled and
          this is the only way forward — "Wrong category" would ask the user to
          correct something they cannot yet accept. Only a genuinely matched
          bill makes this a correction.
        */}
        <CardAction
          label={cashWalletName ? 'Spent it already' : isMatched || repays ? 'Wrong category' : 'Choose category'}
          icon="swap-horizontal-outline"
          variant="secondary"
          onPress={onOpen}
        />
        {/*
          Disabled until a category exists, rather than quietly re-routing to
          the picker.
          
          It used to say "Yes, log this" and then open the picker instead — a
          button whose label promised one thing and did another. Disabling it
          makes the dependency legible: "Wrong category" is the only live action
          until the draft has somewhere to go, and this one lights up once it
          does.
        */}
        <CardAction
          label={cashWalletName ? 'Keep in wallet' : 'Yes, log this'}
          accessibilityLabel={
            cashWalletName
              ? `Keep it in ${cashWalletName}`
              : repays
              ? 'Yes, record this loan repayment'
              : isMatched
                ? 'Yes, log this'
                : 'Choose a category first, using Wrong category'
          }
          icon="checkmark"
          variant="primary"
          disabled={!isMatched && !repays}
          onPress={repays ? onRepay! : onConfirm}
        />
      </View>
    </View>
  );
}

/**
 * The card's question, as one highlighted band: what this maps to, and for how
 * much.
 *
 * Whatever we worked out goes on the left in full strength — a confirmed bill, a
 * suggested bill, or (when no bill matched) the category the message text points
 * at, which is still a useful head start on the picker. The amount sits opposite
 * it, so the two facts the user weighs against each other share a line.
 */
function MatchChip({
  billName,
  hintLabel,
  isExact,
  needsBill,
  repaysLabel,
  figure,
  figureColor,
  cashWalletName,
  moneyIntoName,
}: {
  /** A transfer in recorded straight onto this account. */
  moneyIntoName?: string;
  billName?: string;
  /** ATM cash: "Keep in <wallet>" — see SmsDraftCard. */
  cashWalletName?: string;
  /** Set when this transfer settles an open buddy loan, e.g. "paying back Nuwan". */
  repaysLabel?: string;
  /** Category detected from the SMS text, shown when no bill matched. */
  hintLabel?: string;
  isExact: boolean;
  needsBill: boolean;
  /** Pre-formatted amount, shown at the band's right edge. */
  figure: string;
  /**
   * Ink (or the credit green) rather than the band's own state colour — the
   * amount is a fact about the transaction, so it must not appear to change with
   * how confident the match is.
   */
  figureColor: string;
}) {
  const { colors, radius, space } = useTheme();

  // `prefix` frames what the name is (a guess vs. a settled mapping) so the
  // highlighted word is never ambiguous on its own.
  //
  /*
   * Colour tracks how settled the mapping is, across FOUR states:
   *
   *   green   confirmed — a learned rule resolved this outright
   *   blue    a matched bill, offered as a guess to check
   *   amber   a category was detected but no bill is chosen yet — needs a
   *           decision before it can be logged
   *   grey    nothing was detected; the user must choose from scratch
   *
   * The amber/grey split is the important one: a draft carrying a hint
   * ("Looks like Water") HAS a recommendation and only needs confirming, while
   * one with no hint is an empty prompt. Colouring both the same hid a real
   * suggestion behind the styling for "nothing here".
   */
  const { icon, fg, bg, prefix, label } = moneyIntoName
    ? {
        icon: 'arrow-down-circle' as const,
        fg: colors.completed,
        bg: colors.completedSoft,
        prefix: 'Money into',
        label: moneyIntoName,
      }
    : cashWalletName
    ? {
        icon: 'wallet' as const,
        fg: colors.completed,
        bg: colors.completedSoft,
        prefix: 'Keep in',
        label: cashWalletName,
      }
    : needsBill
    ? repaysLabel && !hintLabel
      ? {
          // An open loan matches the amount exactly — a real suggestion,
          // styled like any other guess to confirm.
          icon: 'people' as const,
          fg: colors.accent,
          bg: colors.accentSoft,
          prefix: 'Looks like',
          label: repaysLabel,
        }
      : hintLabel
      ? {
          // A detected category with no bill behind it yet. Amber because it
          // is genuinely awaiting an action — the same "not finished" role the
          // board uses for a bill that still needs paying.
          icon: 'sparkles' as const,
          fg: colors.pending,
          bg: colors.pendingSoft,
          prefix: 'Looks like',
          label: hintLabel,
        }
      : {
          // Nothing recognised — the only genuinely empty state.
          icon: 'help-circle' as const,
          fg: colors.inkSecondary,
          bg: colors.surfaceSunken,
          prefix: 'Needs',
          label: 'a category',
        }
    : isExact
      ? {
          icon: 'checkmark-circle' as const,
          fg: colors.completed,
          bg: colors.completedSoft,
          prefix: 'Goes to',
          label: billName ?? 'a matched bill',
        }
      : {
          icon: 'sparkles' as const,
          fg: colors.accent,
          bg: colors.accentSoft,
          prefix: 'Maybe',
          label: billName ?? 'a suggestion',
        };

  /*
   * Category and amount on ONE row — but the category wraps rather than being
   * cut.
   *
   * The original band capped the label at a single line so it could never push
   * the figure off the right edge. That protected the layout by sacrificing the
   * words: "Phone / Internet bill" and any user-named bill of normal length
   * arrived truncated, and a suggestion the user cannot fully read is not one
   * they can accept.
   *
   * The fix is not to stack them but to let the label take a second LINE inside
   * its own column. `flex: 1` on the text group plus `flexShrink: 0` on the
   * figure is what makes that work: the figure claims exactly the width it
   * needs, the label gets the rest, and when the rest is too narrow it wraps
   * downward instead of eating into the amount.
   *
   * `alignItems: 'flex-start'` so a wrapped label grows downward while the
   * figure stays level with the first line, rather than both drifting to a
   * shared centre.
   */
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
        paddingHorizontal: space.sm,
        paddingVertical: 7,
        borderRadius: radius.sm,
        backgroundColor: bg,
      }}
    >
      {/* The prefix is the quiet half; the name it points at carries the weight,
          since that is the word the user is being asked to accept or replace.

          Sized one step above the provenance line and one below the amount: this
          is the decision the card is asking for, so it should not read as small
          print, but it must not out-shout the figure either. */}
      {/*
        The category name moves to the next line WHOLE.

        Three arrangements were tried against real labels, and only this one
        reads right:

          - one flex row, label capped at a line: "Phone / Internet bill" was
            truncated, and a suggestion you cannot read is not one you can
            accept;
          - prefix and label as separate wrapping children: the break landed
            BETWEEN them, orphaning "Looks like" alone above the category;
          - both in a single Text run: the break landed mid-phrase — "Health &"
            on one line, "medicine" on the next — splitting the very name the
            user is being asked to judge.

        So the label is its own block with `flexWrap` on the container: it sits
        beside the prefix while it fits, and drops entire to the next line when
        it does not. `flexBasis: 'auto'` with no shrink is what forces the whole
        move rather than a squeeze — the name is either on this line or the one
        below, never halved.
      */}
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          columnGap: 5,
          rowGap: 1,
        }}
      >
        <Ionicons name={icon} size={15} color={fg} />
        <Text variant="small" color={fg} style={{ opacity: 0.8 }}>
          {prefix}
        </Text>
        {/*
          Never shrunk, so "too long to sit beside the prefix" means it moves
          to its own line rather than being squeezed on this one.

          Two lines, not one. A name that does not fit BESIDE the prefix wraps
          below and usually fits there — but a user-named bill can be longer
          than a whole line ("Internet and telephone monthly bill" clipped to
          "Internet and telephone mon…" on test), and capping it at one line
          reintroduced the truncation this whole layout exists to remove. Two
          lines is still bounded, so a runaway name cannot grow the card without
          limit.
        */}
        <Text
          variant="small"
          color={fg}
          numberOfLines={2}
          style={{ flexShrink: 0, fontWeight: '800' }}
        >
          {label}
        </Text>
      </View>

      {/* The amount is the one thing in the band that is not a suggestion, so it
          carries the heaviest weight here — against a tinted ground the default
          figure weight read as washed out next to the bold category name.

          `flexShrink: 0` is what protects it: the figure is never abbreviated,
          so the label is the side that gives way. */}
      <Text
        variant="figureLarge"
        color={figureColor}
        style={{ fontSize: 16, flexShrink: 0 }}
      >
        {figure}
      </Text>
    </View>
  );
}

/**
 * One of the card's two footer actions. Both are outlined — a stack of drafts
 * would otherwise carry a column of filled blue blocks, which shouts far louder
 * than a review queue should. The primary is marked by accent border and text
 * against the secondary's neutral grey, which keeps the hierarchy without the
 * fill.
 */
function CardAction({
  label,
  accessibilityLabel,
  icon,
  variant,
  onPress,
  disabled = false,
}: {
  label: string;
  /**
   * Spoken label, when the visible one would mislead. An uncategorised draft's
   * primary button reads "Yes, log this" but actually opens the picker, so the
   * screen reader is told what the tap really does.
   */
  accessibilityLabel?: string;
  icon: keyof typeof Ionicons.glyphMap;
  variant: 'primary' | 'secondary';
  onPress: () => void;
  /** Dims the button and blocks the press — see the primary branch below. */
  disabled?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const isPrimary = variant === 'primary';

  const body = (fg: string) => (
    <>
      <Ionicons name={icon} size={14} color={fg} />
      <Text variant="caption" color={fg} numberOfLines={1} style={{ fontWeight: '700' }}>
        {label}
      </Text>
    </>
  );

  const layout = {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 5,
    // 36 stays inside the 44pt touch target because the card's own padding and
    // the body Pressable above it absorb the slop.
    height: 36,
    paddingHorizontal: space.sm,
  };

  /*
   * The confirming action is filled with the Smart Detect gradient — the same
   * pair as the badge and the card's own edge — so the button that completes a
   * detection is visibly part of that feature rather than generic chrome.
   *
   * Filled rather than outlined: it is the only action here that writes
   * anything, and beside an outlined "Wrong category" the fill is what says
   * which one finishes the job.
   */
  if (isPrimary) {
    return (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled }}
        style={({ pressed }) => ({
          flex: 1,
          borderRadius: radius.sm,
          overflow: 'hidden',
          // Dimmed rather than hidden: the button staying visible is what tells
          // the user logging is the next step once a category is chosen.
          opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
        })}
      >
        <LinearGradient
          colors={[colors.gradientStart, colors.gradientEnd]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={layout}
        >
          {body('#FFFFFF')}
        </LinearGradient>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => ({
        ...layout,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: colors.hairlineStrong,
        // Only the pressed state fills, so the tap still lands visibly.
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      {body(colors.inkSecondary)}
    </Pressable>
  );
}
