import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, View } from 'react-native';
import {
  BottomSheet,
  Button,
  Divider,
  Empty,
  GradientButton,
  GradientCard,
  Section,
  Label,
  Row,
  Surface,
  Text,
} from '~/shared/components/ui';
import { Screen } from '~/shared/components/Screen';
import { AmountField } from '~/shared/components/forms';
import { AccountField } from '~/features/accounts/components/AccountPicker';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { ImageUploader } from '~/shared/components/ImageUploader';
import {
  daysUntil,
  validateRepayment,
  remainingMinor,
  repaidMinor,
  urgencyOf,
  type BuddyLoanLike,
} from '~/features/buddyloans/logic/buddyLoans';
import type { BuddyLoan, BuddyRepayment as RepaymentRow } from '~/db/schema';
import { describeDue, STATUS_LABEL } from '~/features/buddyloans/logic/format';
import { loanHistory, personLedger, type HistoryEvent } from '~/features/buddyloans/logic/history';
import { formatAmountInput, formatMoney, parseAmount, toMajor, validateAmount } from '~/shared/lib/money';
import { miniAppById } from '~/shared/lib/miniApps';
import { useAppStore } from '~/store/useAppStore';
import { resolveImageUri } from '~/shared/lib/imageCache';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** The add-on's accent, from the registry — see the note in `edit.tsx`. */
const BUDDY_LOANS = miniAppById('buddyloans')!;

/**
 * One debt in full: what is left, what has come back, and the ways to close it.
 *
 * The three closing actions are deliberately not equal. Logging a repayment is
 * the common case and gets the primary button; settling in full is one tap
 * beside it; writing off is a quiet, destructive-looking action at the bottom,
 * because deciding money is gone should take a moment's thought.
 */
export default function BuddyLoanDetail() {
  const { colors, space, radius } = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const currency = useAppStore((s) => s.currency);
  const loans = useAppStore((s) => s.buddyLoans);
  const allRepayments = useAppStore((s) => s.buddyRepayments);
  const addBuddyRepayment = useAppStore((s) => s.addBuddyRepayment);
  const deleteBuddyRepayment = useAppStore((s) => s.deleteBuddyRepayment);
  const closeBuddyLoan = useAppStore((s) => s.closeBuddyLoan);
  const reopenBuddyLoan = useAppStore((s) => s.reopenBuddyLoan);

  const loan = useMemo(() => loans.find((l) => l.id === id), [loans, id]);
  const repayments = useMemo<RepaymentRow[]>(
    () => allRepayments.filter((r) => r.loanId === id),
    [allRepayments, id],
  );

  const [logging, setLogging] = useState(false);
  const [viewingImage, setViewingImage] = useState<string | null>(null);

  /*
   * A last-resort fallback, not a screen anyone should reach by deleting.
   *
   * Deleting used to land here for a frame — the row went first and this
   * screen re-rendered against an id that no longer existed. That is fixed at
   * the source (the editor now navigates before it deletes), so what is left
   * is the genuinely odd case: a stale deep link, or a record removed by a
   * restore while this screen sat in the background.
   *
   * It still gets a way OUT. An empty state with no action is a dead end that
   * leaves only the back chevron, and after a restore that chevron can point
   * at another screen showing the same missing record.
   */
  if (!loan) {
    return (
      // The add-on's own name, not a bare "Loan" — with no record to name the
      // screen after, the header should still say where the user is.
      <Screen title="Buddy loans" onBack={() => router.back()}>
        <Empty
          icon="search-outline"
          title="This loan is gone"
          message="It was deleted, or removed when a backup was restored."
          actionLabel="Back to loans"
          onAction={() => router.replace('/mini/buddyloans')}
        />
      </Screen>
    );
  }

  const left = remainingMinor(loan as unknown as BuddyLoanLike, repayments);
  const back = repaidMinor(repayments);
  const open = loan.status === 'outstanding';
  const days = loan.dueOn ? daysUntil(loan.dueOn, new Date()) : null;
  const urgency = days === null ? null : urgencyOf(days);
  const progress = loan.amountMinor > 0 ? Math.min(100, Math.round((back / loan.amountMinor) * 100)) : 0;
  const history = loanHistory(loan, repayments);
  const ledger = personLedger(loans, allRepayments, loan.personName);
  const lastPaid = repayments.reduce<Date | null>((m, r) => (!m || r.paidOn > m ? r.paidOn : m), null);
  const spanDays = Math.max(
    0,
    Math.round(((loan.closedOn ?? new Date()).getTime() - loan.lentOn.getTime()) / 86_400_000),
  );

  function confirmWriteOff() {
    Alert.alert(
      'Write this off?',
      'The loan stays in your history as money you did not get back. You will stop getting reminders. You can undo this later.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Write off', style: 'destructive', onPress: () => closeBuddyLoan(loan!.id, 'written_off') },
      ],
    );
  }

  return (
    <Screen
      title={loan.personName}
      onBack={() => router.back()}
      action={{
        icon: 'create-outline',
        label: 'Edit',
        onPress: () => router.push(`/mini/buddyloans/edit?id=${loan.id}`),
      }}
    >
      <>
        {/*
          The headline, kept short: what is left, how far along, when it is due.
          The bar always shows — an empty bar says "nothing back yet" faster
          than a sentence does.
        */}
        <GradientCard>
          <Row style={{ justifyContent: 'space-between' }} align="center">
            <Label color="rgba(255,255,255,0.65)">
              {open
                ? loan.direction === 'lent'
                  ? 'THEY OWE ME'
                  : 'I OWE THEM'
                : STATUS_LABEL[loan.status].toUpperCase()}
            </Label>
            {open && days !== null ? (
              <View
                style={{
                  paddingHorizontal: space.md,
                  paddingVertical: 4,
                  borderRadius: radius.pill,
                  backgroundColor: 'rgba(255,255,255,0.18)',
                }}
              >
                <Text variant="caption" color="#FFFFFF" style={{ fontWeight: '800' }}>
                  {describeDue(days)}
                </Text>
              </View>
            ) : null}
          </Row>

          <Text variant="display" color="#FFFFFF" style={{ fontVariant: ['tabular-nums'] }}>
            {formatMoney(open ? left : loan.amountMinor)}
          </Text>

          <View
            style={{
              height: 6,
              borderRadius: radius.pill,
              backgroundColor: 'rgba(255,255,255,0.25)',
              overflow: 'hidden',
              marginTop: space.sm,
            }}
          >
            <View style={{ width: `${progress}%`, height: '100%', backgroundColor: '#FFFFFF' }} />
          </View>
          <Row style={{ justifyContent: 'space-between', marginTop: space.xs }}>
            <Text variant="caption" color="rgba(255,255,255,0.85)" style={{ fontVariant: ['tabular-nums'] }}>
              {formatMoney(back)} of {formatMoney(loan.amountMinor)} back
            </Text>
            <Text variant="caption" color="#FFFFFF" style={{ fontWeight: '800' }}>
              {progress}%
            </Text>
          </Row>
        </GradientCard>

        {/* The facts as a 2×2 grid — four tall settings rows said the same in
            twice the height. */}
        <Surface padded={false}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', padding: space.md, rowGap: space.md }}>
            <Fact label={loan.direction === 'lent' ? 'Gave on' : 'Took on'} value={formatDate(loan.lentOn)} />
            <Fact
              label={loan.closedOn ? (loan.status === 'paid' ? 'Settled on' : 'Written off') : 'Pay back by'}
              value={loan.closedOn ? formatDate(loan.closedOn) : loan.dueOn ? formatDate(loan.dueOn) : 'Not set'}
              muted={!loan.closedOn && !loan.dueOn}
              color={!loan.closedOn && urgency === 'overdue' ? colors.danger : undefined}
            />
            <Fact label="How" value={METHOD_LABEL[loan.method]} />
            <Fact label={open ? 'Out for' : 'Took'} value={describeSpan(spanDays)} />
          </View>
          {loan.note || loan.imageUri ? (
            <>
              <Divider />
              <Row style={{ padding: space.md }} gap={space.md} align="center">
                {loan.imageUri ? (
                  <Thumb uri={loan.imageUri} onPress={() => setViewingImage(loan.imageUri)} />
                ) : null}
                <Text variant="small" tone="secondary" style={{ flex: 1 }} numberOfLines={3}>
                  {loan.note ?? 'Photo of the slip'}
                </Text>
              </Row>
            </>
          ) : null}
        </Surface>

        <Section
          title="History"
          note={
            repayments.length === 0
              ? 'Nothing paid back yet.'
              : `${repayments.length} ${repayments.length === 1 ? 'repayment' : 'repayments'} · last ${formatDate(lastPaid!)}`
          }
        >
          <View style={{ paddingVertical: space.sm }}>
            {history.map((event, index) => (
              <TimelineRow
                key={event.kind === 'repayment' ? event.id : event.kind}
                event={event}
                direction={loan.direction}
                person={loan.personName}
                first={index === 0}
                last={index === history.length - 1}
                onViewImage={setViewingImage}
                onPress={
                  event.kind === 'repayment'
                    ? () =>
                        Alert.alert(
                          `${formatMoney(event.amountMinor)} on ${formatDate(event.on)}`,
                          'Remove it if it was logged by mistake. The amount owed goes back up.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Remove', style: 'destructive', onPress: () => deleteBuddyRepayment(event.id) },
                          ],
                        )
                    : undefined
                }
              />
            ))}
          </View>
        </Section>

        {ledger.lines.length > 1 ? (
          <Section
            title={`All loans with ${loan.personName}`}
            note={
              ledger.netMinor > 0
                ? `${loan.personName} owes me ${formatMoney(ledger.netMinor)} on ${ledger.openCount} open ${ledger.openCount === 1 ? 'loan' : 'loans'}`
                : ledger.netMinor < 0
                  ? `I owe ${loan.personName} ${formatMoney(-ledger.netMinor)} on ${ledger.openCount} open ${ledger.openCount === 1 ? 'loan' : 'loans'}`
                  : `${ledger.lines.length} loans · all square`
            }
          >
            <Row style={{ padding: space.md, paddingHorizontal: space.lg }} gap={space.lg}>
              <PersonStat label="I gave" value={formatMoney(ledger.gaveMinor)} />
              <PersonStat label="I took" value={formatMoney(ledger.tookMinor)} />
              <PersonStat
                label={ledger.netMinor < 0 ? 'I owe now' : 'Owed now'}
                value={formatMoney(Math.abs(ledger.netMinor))}
                color={ledger.netMinor > 0 ? colors.completed : ledger.netMinor < 0 ? colors.danger : undefined}
              />
            </Row>
            {ledger.lines.map((line) => (
              <React.Fragment key={line.loan.id}>
                <Divider style={{ marginLeft: space.lg }} />
                <PersonLoanRow
                  line={line}
                  current={line.loan.id === loan.id}
                  onPress={() => router.push(`/mini/buddyloans/detail?id=${line.loan.id}`)}
                />
              </React.Fragment>
            ))}
          </Section>
        ) : null}

        {open ? (
          <View style={{ gap: space.sm }}>
            <GradientButton
              label={loan.direction === 'lent' ? 'They paid me some' : 'I paid some back'}
              onPress={() => setLogging(true)}
            />
            <Row gap={space.sm}>
              <Button
                label="Fully paid"
                variant="secondary"
                icon="checkmark-circle-outline"
                onPress={() => closeBuddyLoan(loan.id, 'paid')}
                style={{ flex: 1 }}
              />
              <Button label="Write off" variant="ghost" onPress={confirmWriteOff} style={{ flex: 1 }} />
            </Row>
          </View>
        ) : (
          <Button
            label="Reopen this loan"
            variant="secondary"
            icon="refresh-outline"
            onPress={() => reopenBuddyLoan(loan.id)}
          />
        )}
      </>

      <LogRepaymentSheet
        visible={logging}
        currency={currency}
        suggested={left}
        onClose={() => setLogging(false)}
        onSave={(amountMinor, paidOn, imageUri, note, cardId) => {
          addBuddyRepayment({
            loanId: loan.id,
            amountMinor,
            paidOn,
            imageUri,
            note,
            cardId,
            cardLeg: null,
            accountAmountMinor: null,
          });
          setLogging(false);
        }}
      />

      {/* `scroll` for the same reason as the repayment sheet: it is what
          supplies the sheet's padding, so the photo is inset rather than
          bleeding to the edges. */}
      <BottomSheet
        visible={viewingImage !== null}
        scroll
        onClose={() => setViewingImage(null)}
        title="Photo"
        icon="image-outline"
        iconColor={BUDDY_LOANS.color}
      >
        {viewingImage ? (
          <Image
            source={{ uri: viewingImage }}
            style={{ width: '100%', height: 420, borderRadius: radius.lg }}
            resizeMode="contain"
          />
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  transfer: 'Bank transfer',
  other: 'Other',
};

function Fact({ label, value, muted, color }: { label: string; value: string; muted?: boolean; color?: string }) {
  const { space } = useTheme();
  return (
    <View style={{ width: '50%', paddingHorizontal: space.xs, gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="bodyStrong" tone={muted ? 'muted' : 'ink'} color={color}>
        {value}
      </Text>
    </View>
  );
}

function Thumb({ uri, onPress }: { uri: string; onPress: () => void }) {
  const { colors, radius } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="View photo" hitSlop={6}>
      <Image
        source={{ uri: resolveImageUri(uri) ?? uri }}
        style={{ width: 44, height: 44, borderRadius: radius.sm, backgroundColor: colors.surfaceSunken }}
        resizeMode="cover"
      />
    </Pressable>
  );
}

function PersonStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="bodyStrong" color={color} numberOfLines={1} adjustsFontSizeToFit style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  );
}

/** One loan with the same person: which way, how much, where it stands. */
function PersonLoanRow({
  line,
  current,
  onPress,
}: {
  line: { loan: BuddyLoan; backMinor: number; leftMinor: number };
  current: boolean;
  onPress: () => void;
}) {
  const { colors, space, radius } = useTheme();
  const { loan, backMinor, leftMinor } = line;
  const lent = loan.direction === 'lent';
  const open = loan.status === 'outstanding';
  const days = open && loan.dueOn ? daysUntil(loan.dueOn, new Date()) : null;

  const where = open
    ? [backMinor > 0 ? `${formatMoney(leftMinor)} left` : 'Nothing back yet', days !== null ? describeDue(days) : null]
        .filter(Boolean)
        .join(' · ')
    : loan.status === 'paid'
      ? `Paid back${loan.closedOn ? ` ${formatDate(loan.closedOn)}` : ''}`
      : `Written off${loan.closedOn ? ` ${formatDate(loan.closedOn)}` : ''}`;

  const status = open
    ? { icon: 'ellipse-outline' as const, color: days !== null && days < 0 ? colors.danger : colors.pending }
    : loan.status === 'paid'
      ? { icon: 'checkmark-circle' as const, color: colors.completed }
      : { icon: 'close-circle' as const, color: colors.inkMuted };

  return (
    <Pressable
      onPress={current ? undefined : onPress}
      disabled={current}
      accessibilityRole="button"
      style={{ backgroundColor: current ? colors.surfaceSunken : 'transparent' }}
    >
      <Row style={{ paddingVertical: space.md, paddingHorizontal: space.lg }} gap={space.md} align="center">
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: radius.sm,
            backgroundColor: colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={lent ? 'arrow-up' : 'arrow-down'} size={16} color={colors.accent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {lent ? 'I gave' : 'I took'} {formatMoney(loan.amountMinor)}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {formatDate(loan.lentOn)} · {where}
          </Text>
        </View>
        {current ? (
          <Text variant="caption" tone="secondary" style={{ fontWeight: '700' }}>
            This one
          </Text>
        ) : (
          <Row gap={space.sm} align="center">
            <Ionicons name={status.icon} size={16} color={status.color} />
            <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
          </Row>
        )}
      </Row>
    </Pressable>
  );
}

function describeSpan(days: number): string {
  if (days <= 0) return 'Same day';
  if (days === 1) return '1 day';
  if (days < 60) return `${days} days`;
  const months = Math.round(days / 30);
  return months < 24 ? `${months} months` : `${Math.round(days / 365)} years`;
}

/**
 * One step of the loan's story on a rail.
 *
 * Money keeps the statement colours from the owner's side: the loan going out
 * is red, money coming in is green with "+". So for money I gave, repayments
 * are green; for money I took, my repayments are red.
 */
function TimelineRow({
  event,
  direction,
  person,
  first,
  last,
  onPress,
  onViewImage,
}: {
  event: HistoryEvent;
  direction: 'lent' | 'borrowed';
  person: string;
  first: boolean;
  last: boolean;
  onPress?: () => void;
  onViewImage: (uri: string) => void;
}) {
  const { colors, space } = useTheme();
  const lent = direction === 'lent';

  let icon: keyof typeof Ionicons.glyphMap;
  let tint: string;
  let wash: string;
  let title: string;
  let detail: string;
  let amount: { text: string; color: string } | null = null;
  let after: string | null = null;
  let image: string | null = null;

  switch (event.kind) {
    case 'start':
      icon = lent ? 'arrow-up' : 'arrow-down';
      tint = colors.accent;
      wash = colors.accentSoft;
      title = lent ? `Gave ${person}` : `Took from ${person}`;
      detail = formatDate(event.on); // the note already sits in the facts card
      amount = lent
        ? { text: formatMoney(event.amountMinor), color: colors.danger }
        : { text: `+${formatMoney(event.amountMinor)}`, color: colors.completed };
      image = event.imageUri;
      break;
    case 'repayment':
      icon = 'cash-outline';
      tint = colors.completed;
      wash = colors.completedSoft;
      title = event.balanceAfter === 0 ? 'Paid in full' : `Repayment ${event.number}`;
      detail = [formatDate(event.on), event.daysIn === 0 ? 'same day' : `day ${event.daysIn}`, event.note]
        .filter(Boolean)
        .join(' · ');
      amount = lent
        ? { text: `+${formatMoney(event.amountMinor)}`, color: colors.completed }
        : { text: formatMoney(event.amountMinor), color: colors.danger };
      after = event.balanceAfter === 0 ? 'Cleared' : `${formatMoney(event.balanceAfter)} left`;
      image = event.imageUri;
      break;
    case 'closed':
      icon = event.status === 'paid' ? 'checkmark-circle' : 'close-circle';
      tint = event.status === 'paid' ? colors.completed : colors.inkMuted;
      wash = event.status === 'paid' ? colors.completedSoft : colors.surfaceSunken;
      title = event.status === 'paid' ? 'Marked fully paid' : 'Written off';
      detail = `${formatDate(event.on)} · after ${describeSpan(event.daysIn).toLowerCase()}`;
      if (event.amountMinor > 0) {
        after = event.status === 'paid' ? `${formatMoney(event.amountMinor)} settled` : `${formatMoney(event.amountMinor)} lost`;
      }
      break;
    case 'due': {
      const d = daysUntil(event.on, new Date());
      const late = d < 0;
      icon = late ? 'alert-circle' : 'calendar-outline';
      tint = late ? colors.danger : colors.pending;
      wash = late ? colors.dangerSoft : colors.pendingSoft;
      // Not a thing that happened — the promised date, and whether it was kept.
      // "Was due back" read as "was given back", so say plainly who has not paid.
      title = late ? 'Not paid back' : lent ? 'Expected back' : 'I pay back by';
      detail = late
        ? `Promised by ${formatDate(event.on)} · ${describeDue(d)}`
        : `${formatDate(event.on)} · ${describeDue(d)}`;
      after = `${formatMoney(event.balanceAfter)} owed`;
      break;
    }
  }

  const rail = colors.hairlineStrong;
  const body = (
    <Row gap={space.md} align="stretch" style={{ paddingHorizontal: space.lg }}>
      <View style={{ width: 28, alignItems: 'center' }}>
        <View style={{ width: 2, height: space.sm, backgroundColor: first ? 'transparent' : rail }} />
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            backgroundColor: wash,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={15} color={tint} />
        </View>
        <View style={{ width: 2, flex: 1, backgroundColor: last ? 'transparent' : rail }} />
      </View>
      <Row gap={space.sm} style={{ flex: 1, paddingVertical: space.sm }} align="center">
        <View style={{ flex: 1, gap: 2, paddingTop: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {title}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={2}>
            {detail}
          </Text>
        </View>
        {image ? <Thumb uri={image} onPress={() => onViewImage(image!)} /> : null}
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          {amount ? (
            <Text variant="figure" color={amount.color} style={{ fontVariant: ['tabular-nums'] }}>
              {amount.text}
            </Text>
          ) : null}
          {after ? (
            <Text variant="caption" tone={amount ? 'muted' : 'secondary'} style={{ fontVariant: ['tabular-nums'] }}>
              {after}
            </Text>
          ) : null}
        </View>
      </Row>
    </Row>
  );

  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityHint="Shows options for this repayment">
      {body}
    </Pressable>
  ) : (
    body
  );
}

function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Log one part payment.
 *
 * Pre-filled with the FULL outstanding balance, because paying the rest is by
 * far the most common case — the user confirms rather than types. Anyone
 * settling part of it edits the figure, which is one field away.
 */
function LogRepaymentSheet({
  visible,
  currency,
  suggested,
  onClose,
  onSave,
}: {
  visible: boolean;
  currency: string;
  suggested: number;
  onClose: () => void;
  onSave: (
    amountMinor: number,
    paidOn: Date,
    imageUri: string | null,
    note: string | null,
    cardId: string | null,
  ) => void;
}) {
  const { colors } = useTheme();
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(new Date());
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const cards = useAppStore((s) => s.cards);
  const accounts = useMemo(() => cards.filter((card) => !card.isCard && !card.archivedAt), [cards]);
  const [showErrors, setShowErrors] = useState(false);

  // Re-seed each time it opens, so a cancelled entry never leaks into the next.
  React.useEffect(() => {
    if (!visible) return;
    /*
     * Seeded through the SAME formatter the field applies to typing.
     *
     * `String(minor / 100)` produced "9000" where every other amount in the app
     * reads "9,000" — the field only reshapes what the user types, so a value
     * put in programmatically bypassed it. `toMajor` also replaces an
     * open-coded `/ 100`, which is the app's one conversion rule and belongs in
     * its helper rather than repeated here.
     */
    setAmount(suggested > 0 ? formatAmountInput(String(toMajor(suggested))) : '');
    setPaidOn(new Date());
    setImageUri(null);
    setAccountId(null);
    setShowErrors(false);
  }, [visible, suggested]);

  /*
   * Two checks, not one.
   *
   * `validateAmount` only asks whether the text is a usable figure. It has no
   * idea what this loan is worth, so it happily accepted a repayment ten times
   * the debt — see `validateRepayment`.
   */
  const tooMuchError = validateRepayment(parseAmount(amount) ?? 0, suggested);
  const error = validateAmount(amount) ?? tooMuchError;

  return (
    /*
     * `scroll` and `footer`, like every other sheet in the app.
     *
     * Without `scroll` the chrome renders its children BARE — no padding, no
     * gap — so the fields sat flush against the sheet's edges while every other
     * sheet inset them by `space.lg`. Wrapping them in a `View` with only a
     * `gap` fixed the spacing BETWEEN fields and not the margin around them,
     * which is why it looked half-right.
     *
     * The button moves into `footer` for the same reason it does elsewhere: it
     * pins to the foot of the sheet above the keyboard, rather than scrolling
     * away with the content.
     */
    <BottomSheet
      visible={visible}
      scroll
      onClose={onClose}
      title="Log a repayment"
      icon="cash-outline"
      iconColor={BUDDY_LOANS.color}
      footer={
        <GradientButton
          label="Save repayment"
          icon="checkmark"
          disabled={Boolean(error)}
          onPress={() => {
            if (error) {
              setShowErrors(true);
              return;
            }
            onSave(parseAmount(amount)!, paidOn, imageUri, null, accountId);
          }}
        />
      }
    >
      {/*
        The "too much" error shows IMMEDIATELY, not only after a failed save.

        Every other error here is a typo the user can see for themselves — an
        empty field, a stray letter. This one is a fact about a loan they may
        not have in mind, so a disabled button with no stated reason reads as
        the app being broken. `showErrors` still gates the ordinary ones.
      */}
      <AmountField
        value={amount}
        onChangeText={setAmount}
        currency={currency}
        error={showErrors ? error : tooMuchError}
      />
      <DatePickerField label="Paid on" value={paidOn} onChange={setPaidOn} />
      <AccountField
        label="Where did the money go?"
        cards={accounts}
        selectedId={accountId}
        onSelect={setAccountId}
        allowNone
        noneLabel="Cash in hand (pocket money)"
        noneDetail="Not tracked — no account balance changes"
      />
      <Text variant="caption" tone="muted">
        Paid back into a bank or wallet? Pick it and its balance goes up — the
        bank's SMS for it is matched, not counted twice. Cash in hand just
        settles the loan.
      </Text>
      <ImageUploader label="Photo" value={imageUri} onChange={setImageUri} />
    </BottomSheet>
  );
}
