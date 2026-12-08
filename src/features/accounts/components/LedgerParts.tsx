import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Button, Divider, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney, type Minor } from '~/shared/lib/money';
import { formatPeriod, shiftPeriod } from '~/features/budget/logic/planning';
import type { Movement, MovementKind } from '~/features/accounts/logic/accountLedger';
import { readableOn, washFor } from '~/shared/theme';
import { useRouter } from 'expo-router';
import { useAppSelector, useAppStore } from '~/store/useAppStore';
import { merchantToShow, smsFromNote } from '~/features/accounts/logic/transactionSms';
import type { BankCheck, StatementLine, StatementMonth } from '~/features/accounts/logic/ledgerStatement';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { waitingFor } from '~/features/accounts/logic/waitingDrafts';

/** What each kind of movement is, in plain words. */
export const MOVEMENT_LABEL: Record<MovementKind, string> = {
  opening: 'Opening balance',
  income: 'Income',
  transfer_in: 'Moved in',
  transfer_out: 'Moved out',
  bill: 'Bill paid',
  spend: 'Spending',
  credit: 'Money received',
  adjustment: 'Correction',
};

/**
 * "‹ November 2026 ›" — steps one account's month, bounded by when tracking
 * started and the current month. Local to the screen: paging an account's
 * history must not move the dashboard's month.
 */
export function MonthStepper({
  period,
  earliest,
  latest,
  onChange,
}: {
  period: string;
  earliest: string;
  latest: string;
  onChange: (period: string) => void;
}) {
  const { colors, space } = useTheme();
  const canBack = period > earliest;
  const canForward = period < latest;
  return (
    <Row
      justify="space-between"
      style={{
        backgroundColor: colors.surfaceSunken,
        borderRadius: 999,
        padding: 3,
        gap: space.sm,
      }}
    >
      <StepButton
        icon="chevron-back"
        label="Previous month"
        disabled={!canBack}
        onPress={() => onChange(shiftPeriod(period, -1))}
      />
      <Text variant="bodyStrong" numberOfLines={1}>
        {formatPeriod(period)}
      </Text>
      <StepButton
        icon="chevron-forward"
        label="Next month"
        disabled={!canForward}
        onPress={() => onChange(shiftPeriod(period, 1))}
      />
    </Row>
  );
}

function StepButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: 'chevron-back' | 'chevron-forward';
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surface : 'transparent',
        opacity: disabled ? 0.35 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.inkSecondary} />
    </Pressable>
  );
}

/**
 * One month as a statement: where it started, what came in and went out, where
 * it ended — the four figures that must tally against the banking app.
 */
export function MonthSummary({
  month,
  currency,
  isCurrent,
}: {
  month: StatementMonth;
  currency: string;
  isCurrent: boolean;
}) {
  const { colors, space } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <SummaryRow label="Start of month" amount={month.openingMinor} currency={currency} />
      <SummaryRow label="Money in" amount={month.inMinor} currency={currency} sign="+" color={colors.completed} />
      <SummaryRow label="Money out" amount={month.outMinor} currency={currency} color={colors.danger} />
      <Divider />
      <SummaryRow
        label={isCurrent ? 'Holds now' : 'End of month'}
        amount={month.closingMinor}
        currency={currency}
        strong
      />
    </View>
  );
}

function SummaryRow({
  label,
  amount,
  currency,
  sign,
  color,
  strong,
}: {
  label: string;
  amount: Minor;
  currency: string;
  sign?: '+' | '−';
  color?: string;
  strong?: boolean;
}) {
  const { colors } = useTheme();
  const negative = !sign && amount < 0;
  return (
    <Row justify="space-between">
      <Text variant={strong ? 'bodyStrong' : 'small'} tone={strong ? undefined : 'secondary'}>
        {label}
      </Text>
      <Text
        variant={strong ? 'bodyStrong' : 'small'}
        color={negative ? colors.danger : color}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {sign && amount !== 0 ? `${sign} ` : ''}
        {formatMoney(amount, { currency, showDecimals: true })}
      </Text>
    </Row>
  );
}

/**
 * A month's movements, newest first, each with the balance it left. With
 * `limit`, only the latest few show, and "View all" opens the full statement.
 */
export function MovementLines({
  lines,
  currency,
  emptyText,
  limit,
  onSeeAll,
}: {
  lines: readonly StatementLine[];
  currency: string;
  emptyText: string;
  limit?: number;
  onSeeAll?: () => void;
}) {
  const { colors, space } = useTheme();
  const lineInfo = useLineInfo();
  if (lines.length === 0) {
    return (
      <Surface>
        <Text variant="small" tone="secondary">
          {emptyText}
        </Text>
      </Surface>
    );
  }
  const shown = limit ? lines.slice(0, limit) : lines;
  return (
    <Surface padded={false} style={{ overflow: 'hidden' }}>
      {shown.map((line, i) => (
        <View key={`${line.movement.kind}-${line.movement.subcategoryId ?? ''}-${i}`}>
          {i > 0 ? <Divider style={{ marginLeft: space.lg + 36 + space.md }} /> : null}
          <MovementRow line={line} currency={currency} lineInfo={lineInfo} showDate />
        </View>
      ))}
      {onSeeAll ? (
        <>
          <Divider />
          <Pressable
            onPress={onSeeAll}
            accessibilityRole="button"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              paddingVertical: space.md,
              backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
            })}
          >
            <Text variant="bodyStrong" color={colors.accentInk}>
              {lines.length > shown.length
                ? `View all ${lines.length} this month`
                : 'View full statement'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.accentInk} />
          </Pressable>
        </>
      ) : null}
    </Surface>
  );
}

/**
 * One statement row, the same on the account screen and the full statement:
 *
 *   [icon]  Name of the entry (up to two lines)        −→  1,234.00   (red)
 *           Budget line · 25 Nov                       Bal 285,817.76
 *
 * Money out is red, money in green with "+"; out carries no minus sign — the
 * colour and the "+" on the other side already say which way it went.
 */
/** Payments by id, built once per store snapshot rather than once per row. */
const byIdCache = new WeakMap<readonly { id: string }[], Map<string, any>>();
function byId<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  let map = byIdCache.get(list);
  if (!map) {
    map = new Map(list.map((t) => [t.id, t]));
    byIdCache.set(list, map);
  }
  return map as Map<string, T>;
}

export function MovementRow({
  line,
  currency,
  lineInfo,
  showDate,
}: {
  line: StatementLine;
  currency: string;
  lineInfo: Map<string, LineInfo>;
  /** Off where rows already sit under a date heading. */
  showDate?: boolean;
}) {
  const { colors, space } = useTheme();
  const router = useRouter();
  const transactions = useAppSelector((s) => s.history?.transactions);
  const moves = useAppSelector((s) => s.history?.moves);
  const { movement: m, balanceAfterMinor } = line;
  const incoming = m.amountMinor > 0;
  const balanceBeforeMinor = balanceAfterMinor - m.amountMinor;
  const info = m.subcategoryId ? lineInfo.get(m.subcategoryId) : undefined;
  const txn = m.transactionId && transactions ? byId(transactions).get(m.transactionId) : undefined;
  const merchant = merchantToShow(m.label, smsFromNote(txn?.note));
  // Under the name: the budget line (else what kind it is), the shop the bank
  // named when the row does not already say it, and the day.
  const what = info?.name && info.name !== m.label ? info.name : MOVEMENT_LABEL[m.kind];
  const date =
    showDate && m.date
      ? new Date(m.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
      : null;
  const plain = (minor: Minor) => formatMoney(minor, { currency, showDecimals: true, showCurrency: false });
  const amount = `${incoming ? '+' : ''}${plain(Math.abs(m.amountMinor))}`;

  /*
   * A hand-recorded move opens an undo: a top-up typed against the wrong
   * account must be removable, and it has no transaction to open.
   */
  const handMove =
    m.moveId != null
      ? (moves ?? []).find((mv) => mv.id === m.moveId && mv.fingerprint == null)
      : undefined;
  const confirmRemoveMove = () =>
    Alert.alert('Delete this move?', `${m.label} · ${amount}. Both accounts go back to how they were.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => useAppStore.getState().removeMove(m.moveId!) },
    ]);

  /*
   * Hold a row to remove it. What "remove" means depends on what the row IS:
   * a logged payment is deleted (with Undo), a hand move is undone, a buddy
   * loan is managed in Buddy loans. Rows the app WORKS OUT — a planned bill,
   * the salary, the bank-balance correction — have no record to delete, so
   * the sheet says where to change them instead of offering a button that
   * cannot work.
   */
  const removeRow = () => {
    if (txn) {
      Alert.alert('Remove this payment?', `${m.label} · ${amount}. It comes off its line and this account. You can undo right after.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open it', onPress: () => router.push(`/transaction/view/${txn.id}`) },
        { text: 'Remove', style: 'destructive', onPress: () => useAppStore.getState().deleteTransaction(txn.id) },
      ]);
    } else if (handMove) {
      confirmRemoveMove();
    } else if (m.buddyLoanId) {
      Alert.alert('A buddy loan', 'This row comes from Buddy loans. Change or delete it there.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Buddy loans', onPress: () => router.push(`/mini/buddyloans/detail?id=${m.buddyLoanId}`) },
      ]);
    } else if (m.kind === 'adjustment') {
      Alert.alert(
        'Matched to the bank',
        "This row is the difference between your records and the bank's balance. Record what it was (or confirm it in Smart Detect) and it goes away.",
      );
    } else {
      Alert.alert(
        'Worked out from your plan',
        info?.name
          ? `This comes from "${info.name}". Open the line to change or remove it.`
          : 'This row is calculated, not recorded, so there is nothing to delete here.',
        info && m.subcategoryId
          ? [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open line', onPress: () => router.push(`/subcategory/${m.subcategoryId}`) },
            ]
          : undefined,
      );
    }
  };

  return (
    <Pressable
      onLongPress={removeRow}
      delayLongPress={350}
      onPress={() =>
        txn
          ? router.push(`/transaction/view/${txn.id}`)
          : handMove
            ? confirmRemoveMove()
            : m.buddyLoanId
              ? router.push(`/mini/buddyloans/detail?id=${m.buddyLoanId}`)
              : undefined
      }
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
      accessibilityRole="button"
      accessibilityHint="Hold to remove"
      accessibilityLabel={`${m.label}, ${what}${merchant ? `, ${merchant}` : ''}${date ? `, ${date}` : ''}, ${incoming ? 'money in' : 'money out'} ${amount}, balance from ${plain(balanceBeforeMinor)} to ${plain(balanceAfterMinor)}`}
    >
      <MovementIcon movement={m} line={info} size={36} />
      <View style={{ flex: 1, gap: 3 }}>
        <Row gap={space.sm}>
          {/* One line; a long name shrinks a little rather than truncate. */}
          <Text
            variant="bodyStrong"
            numberOfLines={1}
            style={{ flex: 1 }}
          >
            {m.label}
          </Text>
          <Text
            variant="bodyStrong"
            color={incoming ? colors.completed : colors.danger}
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {amount}
          </Text>
        </Row>
        <Row gap={space.sm}>
          <Text variant="caption" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
            {[what, merchant, date].filter(Boolean).join(' · ')}
          </Text>
          {/* Just where the balance landed; the row above it holds the "before". */}
          <Text
            variant="caption"
            color={balanceAfterMinor < 0 ? colors.danger : colors.inkMuted}
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {`Bal ${plain(balanceAfterMinor)}`}
          </Text>
        </Row>
      </View>
    </Pressable>
  );
}

/**
 * Dayly's balance next to the bank's latest SMS balance, in plain words, with
 * a one-tap fix. Shown on the account screen and the statement.
 *
 *  - they differ → both figures, the difference, and "Use bank's balance"
 *    (a dated correction at the message's time, so later entries still count);
 *  - they agree  → a quiet tick;
 *  - the bank never said, and no balance is set → "Set current balance".
 */
export function BalanceCheck({
  check,
  currency,
  estimated,
  onUseBank,
  onSetBalance,
  cardId,
  leg = null,
}: {
  check: BankCheck | null;
  currency: string;
  estimated: boolean;
  onUseBank: (check: BankCheck) => void;
  onSetBalance: () => void;
  /** The account (and leg) checked — to count what is waiting in Smart Detect for it. */
  cardId?: string;
  leg?: 'foreign' | null;
}) {
  const { colors, space, radius } = useTheme();
  const router = useRouter();
  /*
   * Back to the REAL Home tab, scrolled to Smart Detect. Navigating from inside
   * the account sheet pushed a second Home into the sheet itself; closing the
   * sheets first lands on the tab bar's own Home.
   */
  const reviewInSmartDetect = () => {
    if (router.canDismiss()) router.dismissAll();
    router.navigate(`/(tabs)?focus=detect&req=${Date.now()}`);
  };
  const money = (minor: Minor) => formatMoney(minor, { currency, showDecimals: true });
  const drafts = useAppSelector((s) => s.smsDrafts);
  const cards = useAppSelector((s) => s.cards);
  const checkpoints = useAppSelector((s) => s.history?.checkpoints);
  const waiting = useMemo(() => {
    if (!cardId || !check) return null;
    // Only what happened since the bank's previous balance is in this gap.
    const before = (checkpoints ?? [])
      .filter((cp) => cp.cardId === cardId && (cp.leg ?? null) === leg && new Date(cp.at).getTime() < new Date(check.at).getTime())
      .map((cp) => new Date(cp.at).getTime());
    const after = before.length ? new Date(Math.max(...before)) : null;
    return waitingFor(drafts, cards, cardId, leg, currency, check.at, after);
  }, [drafts, cards, cardId, leg, currency, check, checkpoints]);

  /*
   * The gap is a payment WAITING in Smart Detect, not a missing one: its SMS
   * already told the app the bank's new balance. Confirming it closes the gap
   * properly, so that is the one action offered — "Use bank's balance" here
   * invited a correction for money the draft would then record as well.
   */
  if (check && check.gapMinor !== 0 && waiting && waiting.count > 0 && waiting.minor === check.gapMinor) {
    const what = waiting.names.length ? ` — ${[...new Set(waiting.names)].slice(0, 2).join(', ')}` : '';
    return (
      <View style={{ gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.accentSoft }}>
        <Row gap={space.sm} align="flex-start">
          <Ionicons name="flash-outline" size={18} color={colors.accentInk} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="bodyStrong">{`${waiting.count === 1 ? 'A payment is' : `${waiting.count} payments are`} waiting in Smart Detect`}</Text>
            <Text variant="small" tone="secondary">
              {`${money(Math.abs(waiting.minor))}${what}. Your bank's balance (${shortDate(check.at)}) already includes it — confirm it and this account matches.`}
            </Text>
          </View>
        </Row>
        <Button label="Review in Smart Detect" icon="flash-outline" variant="secondary" size="sm" onPress={reviewInSmartDetect} />
      </View>
    );
  }

  if (check && check.gapMinor === 0) {
    return (
      <Row gap={space.sm}>
        <Ionicons name="checkmark-circle" size={16} color={colors.completed} />
        <Text variant="small" tone="secondary" style={{ flex: 1 }}>
          {`Matches your bank's last balance (${shortDate(check.at)})`}
        </Text>
      </Row>
    );
  }

  if (!check && !estimated) return null;

  return (
    <View style={{ gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.pendingSoft }}>
      <Row gap={space.sm} align="flex-start">
        <Ionicons name="alert-circle" size={18} color={colors.pending} />
        <View style={{ flex: 1, gap: space.sm }}>
          {check ? (
            <>
              <Text variant="bodyStrong">Doesn't match your bank</Text>
              <View style={{ gap: 4 }}>
                <CompareRow label={`Bank said (${shortDate(check.at)})`} value={money(check.bankMinor)} />
                <CompareRow label="Dayly had then" value={money(check.appMinor)} />
                <CompareRow
                  label="Difference"
                  value={`${check.gapMinor > 0 ? '+' : '−'} ${money(Math.abs(check.gapMinor))}`}
                  strong
                />
              </View>
              <Text variant="caption" tone="secondary">
                {estimated
                  ? 'No starting balance is set, so Dayly counts from zero.'
                  : waiting && waiting.count > 0
                    ? `${money(Math.abs(waiting.minor))} of it is waiting in Smart Detect — review that first; only the rest is missing.`
                    : 'Something was missed or counted twice since the balance was last set.'}
              </Text>
            </>
          ) : (
            <>
              <Text variant="bodyStrong">Balance not set</Text>
              <Text variant="small" tone="secondary">
                Dayly is counting from zero. Set it to what your banking app shows and every
                entry after keeps it right.
              </Text>
            </>
          )}
        </View>
      </Row>
      {check && waiting && waiting.count > 0 ? (
        <Button label="Review in Smart Detect" icon="flash-outline" variant="secondary" size="sm" onPress={reviewInSmartDetect} />
      ) : null}
      {check ? (
        <Button
          label="Use bank's balance"
          icon="checkmark-done-outline"
          variant="secondary"
          size="sm"
          onPress={() => onUseBank(check)}
        />
      ) : (
        <Button label="Set current balance" icon="create-outline" variant="secondary" size="sm" onPress={onSetBalance} />
      )}
    </View>
  );
}

function CompareRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Row justify="space-between">
      <Text variant="small" tone="secondary">
        {label}
      </Text>
      <Text variant={strong ? 'bodyStrong' : 'small'} style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </Row>
  );
}

function shortDate(d: Date): string {
  return new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/**
 * Ask, then adopt the bank's figure as a balance the user set, dated at the
 * bank's message. Confirmed first: it books a correction for the difference.
 */
export function confirmUseBankBalance(
  check: BankCheck,
  currency: string,
  apply: (check: BankCheck) => void,
): void {
  const money = (minor: Minor) => formatMoney(minor, { currency, showDecimals: true });
  Alert.alert(
    `Use ${money(check.bankMinor)}?`,
    `Sets this account to what your bank said on ${shortDate(check.at)}. Entries after that still count. ` +
      `A correction of ${check.gapMinor > 0 ? '+' : '−'}${money(Math.abs(check.gapMinor))} is added on that day.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: "Use bank's balance", onPress: () => apply(check) },
    ],
  );
}

/** What a statement row needs to know about the budget line it came from. */
export interface LineInfo {
  name: string;
  color: string;
  icon: string;
}

/** Every budget line by id — name, colour and icon — for statement rows. */
export function useLineInfo(): Map<string, LineInfo> {
  const subcategories = useAppSelector((s) => s.subcategories);
  const info = useMemo(
    () => new Map(subcategories.map((s) => [s.id, { name: s.name, color: s.color, icon: s.icon }])),
    [subcategories],
  );
  return info;
}

/**
 * The round icon that says what a row IS at a glance.
 *
 *  - a payment or receipt on a budget line → that line's own icon and colour,
 *    the same ones it has on the board (fuel looks like fuel everywhere);
 *  - money moved between your accounts     → the "transferred" blue swap;
 *  - a balance correction                  → the amber "pending" tool;
 *  - anything else                          → green arrow in, grey arrow out.
 */
export function MovementIcon({
  movement,
  line,
  size = 36,
}: {
  movement: Movement;
  line?: LineInfo;
  size?: number;
}) {
  const { colors, mode } = useTheme();
  const incoming = movement.amountMinor > 0;
  let icon: string;
  let tint: string;
  let wash: string;
  if (movement.kind === 'transfer_in' || movement.kind === 'transfer_out') {
    icon = 'swap-horizontal';
    tint = colors.transferred;
    wash = colors.transferredSoft;
  } else if (movement.kind === 'adjustment') {
    icon = 'construct-outline';
    tint = colors.pending;
    wash = colors.pendingSoft;
  } else if (line) {
    icon = line.icon;
    wash = washFor(line.color, mode);
    tint = readableOn(line.color, wash, 3);
  } else {
    icon = incoming ? 'arrow-down' : 'arrow-up';
    tint = incoming ? colors.completed : colors.inkSecondary;
    wash = incoming ? colors.completedSoft : colors.surfaceSunken;
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: wash,
      }}
    >
      <Ionicons name={icon as never} size={Math.round(size * 0.47)} color={tint} />
    </View>
  );
}
