import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { bankCheck } from '~/features/accounts/logic/ledgerStatement';
import { needsYou, type LegInput, type Notice } from '~/features/accounts/logic/needsYou';
import { waitingFor } from '~/features/accounts/logic/waitingDrafts';
import {
  FOREIGN_SKIP_REASON,
  accountFragmentOf,
  matchAccountLeg,
  ownerOfAccount,
} from '~/features/sms/logic/accountMasks';
import { ownLookingAccounts } from '~/features/accounts/logic/ownLookingAccounts';
import { parseSms } from '~/features/sms/logic/smsParser';
import { alertMoment } from '~/features/accounts/logic/balanceCheckpoints';
import { smsInboxRepo, smsLogRepo } from '~/db/repositories';
import { guessBankId } from '~/shared/data/banks';
import {
  BottomSheet,
  Button,
  DetailRow,
  Divider,
  GradientButton,
  Label,
  Row,
  Surface,
  Text,
} from '~/shared/components/ui';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { confirmUseBankBalance } from '~/features/accounts/components/LedgerParts';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { matchedBankIds, selectAccountLedgers, useAppStore } from '~/store/useAppStore';
import { monthQuestions, rowReason, type MonthQuestion } from '~/features/budget/logic/monthCheck';
import { PillSelect } from '~/shared/components/forms';
import { AccountFormSheet } from '~/features/accounts/components/AccountFormSheet';

const SHOW = 3;
/** Leading tile size for every row. */
const TILE = 32;

/**
 * NEEDS YOU — the accounts that do not match the bank, and the one thing to
 * do about each. Hidden when every account agrees: this is the promise the
 * app keeps, and silence means it is kept.
 */
export function NeedsYou() {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const state = useAppStore();
  const [showAll, setShowAll] = useState(false);
  /** The row whose explanation is open. */
  const [open, setOpen] = useState<Notice | null>(null);
  /** The "looks like yours" account whose explanation is open. */
  const [openStranger, setOpenStranger] = useState<Stranger | null>(null);
  /** The early/late payment whose month is being asked. */
  const [openMonth, setOpenMonth] = useState<MonthQuestion | null>(null);
  /*
   * What to do once the sheet has gone. iOS will not present a screen or an
   * alert while a sheet is still up or dismissing — it leaves the navigator
   * stuck — so every fix closes the sheet first and runs from `onDismiss`.
   */
  const afterClose = useRef<(() => void) | null>(null);
  const [form, setForm] = useState<{ editId: string | null; prefill?: { accountNumber?: string; bankId?: string } } | null>(null);
  const closeThen = (next: () => void) => {
    afterClose.current = next;
    setOpen(null);
    setOpenStranger(null);
    setOpenMonth(null);
  };
  const runAfterClose = () => {
    const next = afterClose.current;
    afterClose.current = null;
    next?.();
  };

  const notices = useMemo(() => {
    const home = state.currency || 'LKR';
    const ledgers = selectAccountLedgers(state);
    const checkpoints = state.history?.checkpoints ?? [];
    const accounts = state.cards.filter((c) => !c.isCard && !c.archivedAt);
    /*
     * Smart Detect messages for this leg the bank's figure already includes
     * (dated up to it), and what confirming them would move the records by —
     * so a difference they explain is left to Smart Detect, not repeated here.
     *
     * The SHARED helper, which reads the account from the masked number in the
     * message (`accountFragmentOf`). A private copy here matched the bare
     * parsed tail "50" against nothing, so an HNB LKR 25 debit sat in Smart
     * Detect AND showed as "LKR 25 doesn't match the bank" in Needs you.
     */
    const waitingOn = (
      cardId: string,
      leg: 'foreign' | null,
      currency: string,
      upTo: Date | null,
      after: Date | null = null,
    ) => waitingFor(state.smsDrafts, state.cards, cardId, leg, currency, upTo, after);
    const matched = new Set(matchedBankIds(state));
    const legs: LegInput[] = [];
    for (const card of accounts) {
      const sides: ('foreign' | null)[] = card.foreignCurrency ? [null, 'foreign'] : [null];
      for (const leg of sides) {
        const ledger = ledgers.get(leg ? foreignLegId(card.id) : card.id);
        if (!ledger) continue;
        const own = checkpoints.filter((cp) => cp.cardId === card.id && (cp.leg ?? null) === leg);
        const currency = leg ? card.foreignCurrency!.toUpperCase() : accountCurrency(card, home);
        const check = bankCheck(ledger, own);
        /*
         * With "Always match the bank" on, every earlier alert already booked
         * its "Unrecorded — per bank" correction — the messages still waiting
         * from before it are inside the records' figure. Subtracting them as
         * well counted them twice: an ATM withdrawal and a burger shop waiting
         * in Smart Detect showed as 9.8K "missing money in".
         */
        const waiting = waitingOn(
          card.id,
          leg,
          currency,
          check?.at ?? null,
          matched.has(card.id) ? (check?.previousAt ?? null) : null,
        );
        legs.push({
          cardId: card.id,
          leg,
          name: leg ? `${accountName(card)} · ${card.foreignCurrency!.toUpperCase()}` : accountName(card),
          currency,
          check,
          // Typed, started from the bank's figure, or kept matched to it: the start is known.
          balanceSet:
            own.some((cp) => cp.source === 'manual') || Boolean(ledger.startedFromBank) || matched.has(card.id),
          waiting: waiting.count,
          waitingMinor: waiting.minor,
        });
      }
    }
    return needsYou(legs);
  }, [state]);

  /*
   * Accounts that are clearly the user's but not in Dayly: money leaves them
   * and lands in one of theirs the same day. Every alert for them was
   * skipped, so the moves and the conversions through them are missing.
   */
  const strangers = useMemo(() => {
    const foreignRows = smsLogRepo.recent(5000, 'skipped').filter((row) => row.reason === FOREIGN_SKIP_REASON);
    if (foreignRows.length === 0) return [];
    const owned = [...smsInboxRepo.everyMessageWithStatus(), ...smsLogRepo.recent(5000)];
    const found = ownLookingAccounts({
      foreign: foreignRows,
      owned,
      parse: parseSms,
      ownerOf: (sms) => ownerOfAccount(state.cards, accountFragmentOf(sms))?.id ?? null,
      tailOf: (sms) => accountFragmentOf(sms).replace(/\D/g, '').slice(-4) || null,
    });
    return found.map((f) => {
      const rows = foreignRows.filter((r) => r.raw.includes(f.tail));
      const raws = rows.map((r) => r.raw);
      const twin = state.cards.find((c) => c.id === f.sameBankAs) ?? null;
      return {
        ...f,
        examples: raws.slice(0, 2),
        messages: rows.map((r) => ({
          id: r.id,
          raw: r.raw,
          seenAt: r.seen_at,
        })),
        skipped: raws.length,
        bankId: guessBankId(raws.join(' ')) ?? twin?.bankId ?? null,
        bankName: twin ? accountName(twin).split(' ')[0] : null,
      };
    });
  }, [state.cards, state.smsDrafts]);

  /*
   * Payments filed into a month because they came early or late — June's
   * salary landing 1 Jul. Counted where the guess put them; asked here until
   * the user says which month they are for. See `monthCheck` in schema.ts.
   */
  const months = useMemo(
    () => monthQuestions(state.history?.transactions ?? [], state.subcategories),
    [state.history, state.subcategories],
  );

  if (notices.length === 0 && strangers.length === 0 && months.length === 0) return null;
  const shown = showAll ? notices : notices.slice(0, SHOW);

  /** Why it differs and what tapping does — short, it sits on the home screen. */
  const why = (n: Notice) => {
    if (n.action === 'set-balance') return 'Opening balance not set';
    const missing = n.gapMinor > 0 ? 'Missing money in' : 'Missing payment';
    return missing;
  };

  const total = notices.length + strangers.length + months.length;
  const brandOf = (cardId: string) => {
    const card = state.cards.find((c) => c.id === cardId);
    return card ? resolveBrand({ bankId: card.bankId, bankName: card.bankName }) : null;
  };

  return (
    <View style={{ gap: space.sm }}>
      <Row gap={space.sm} align="center">
        <Label>NEEDS YOU</Label>
        <View
          style={{
            minWidth: 20,
            height: 20,
            paddingHorizontal: 6,
            borderRadius: radius.pill,
            backgroundColor: colors.pendingSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text variant="label" color={colors.pending} style={{ letterSpacing: 0 }}>
            {String(total)}
          </Text>
        </View>
      </Row>
      <Surface padded={false} style={{ overflow: 'hidden' }}>
        {strangers.map((a, i) => (
          <React.Fragment key={`stranger-${a.tail}`}>
            {i > 0 ? <Divider style={{ marginLeft: space.lg + TILE + space.sm + 4 }} /> : null}
            <NeedsRow
              onPress={() => setOpenStranger(a)}
              accessibilityLabel={`Account ending ${a.tail} looks like yours. Open details.`}
              leading={
                <View
                  style={{
                    width: TILE,
                    height: TILE,
                    borderRadius: radius.md,
                    backgroundColor: colors.accentSoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="add" size={18} color={colors.accentInk} />
                </View>
              }
              title={`New account ••${a.tail}`}
              singleLineTitle
              subtitle={`May be yours · ${a.skipped} alert${a.skipped === 1 ? '' : 's'} skipped`}
              subtitleColor={colors.accentInk}
              trailing={
                <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700' }}>
                  Add
                </Text>
              }
            />
          </React.Fragment>
        ))}
        {months.map((q, i) => (
          <React.Fragment key={`month-${q.transactionId}`}>
            {i > 0 || strangers.length > 0 ? <Divider style={{ marginLeft: space.lg + TILE + space.sm + 4 }} /> : null}
            <NeedsRow
              onPress={() => setOpenMonth(q)}
              accessibilityLabel={`${q.lineName}: which month is it for? ${rowReason(q)}. Open to confirm.`}
              leading={
                <View
                  style={{
                    width: TILE,
                    height: TILE,
                    borderRadius: radius.md,
                    backgroundColor: colors.pendingSoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="calendar-outline" size={16} color={colors.pending} />
                </View>
              }
              title={q.lineName}
              subtitle={`Which month? ${rowReason(q)}`}
              subtitleColor={colors.pending}
              trailing={<MonthAmount q={q} compact />}
            />
          </React.Fragment>
        ))}
        {shown.map((n, i) => {
          const brand = brandOf(n.cardId);
          const more = n.gapMinor > 0;
          return (
            <React.Fragment key={n.key}>
              {i > 0 || strangers.length > 0 || months.length > 0 ? <Divider style={{ marginLeft: space.lg + TILE + space.sm + 4 }} /> : null}
              <NeedsRow
                onPress={() => setOpen(n)}
                accessibilityLabel={`${n.name} differs from the bank by ${formatMoney(Math.abs(n.gapMinor), { currency: n.currency })}. ${why(n)}`}
                leading={
                  <View style={{ width: TILE, height: TILE }}>
                    {brand ? (
                      <BankLogo brand={brand} size={TILE} />
                    ) : (
                      <View
                        style={{
                          width: TILE,
                          height: TILE,
                          borderRadius: radius.md,
                          backgroundColor: colors.surfaceSunken,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Ionicons name="wallet-outline" size={16} color={colors.inkSecondary} />
                      </View>
                    )}
                    <View
                      style={{
                        position: 'absolute',
                        right: -3,
                        bottom: -3,
                        width: 14,
                        height: 14,
                        borderRadius: 7,
                        backgroundColor: colors.surface,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons
                        name={n.action === 'set-balance' ? 'create' : 'alert-circle'}
                        size={14}
                        color={colors.pending}
                      />
                    </View>
                  </View>
                }
                title={n.name}
                subtitle={why(n)}
                subtitleColor={colors.pending}
                trailing={
                  <View style={{ alignItems: 'flex-end', gap: 2 }}>
                    <Text
                      variant="bodyStrong"
                      color={more ? colors.completed : colors.danger}
                      style={{ fontVariant: ['tabular-nums'] }}
                    >
                      {`${more ? '+' : ''}${formatMoney(Math.abs(n.gapMinor), { currency: n.currency, compact: true })}`}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {more ? 'more at bank' : 'less at bank'}
                    </Text>
                  </View>
                }
              />
            </React.Fragment>
          );
        })}
        {notices.length > SHOW ? (
          <>
            <Divider />
            <Pressable
              onPress={() => setShowAll((v) => !v)}
              accessibilityRole="button"
              style={({ pressed }) => ({
                paddingVertical: space.sm + 2,
                backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
              })}
            >
              <Row gap={space.xs} align="center" justify="center">
                <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
                  {showAll ? 'Show fewer' : `Show all ${notices.length}`}
                </Text>
                <Ionicons name={showAll ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accentInk} />
              </Row>
            </Pressable>
          </>
        ) : null}
      </Surface>

      <NoticeSheet
        notice={open}
        matched={open ? matchedBankIds(state).includes(open.cardId) : false}
        onClose={() => setOpen(null)}
        onDismiss={runAfterClose}
        onSetBalance={(n) => closeThen(() => setForm({ editId: n.cardId }))}
        onOpenAccount={(n) => closeThen(() => router.push(`/account/${n.cardId}`))}
        onUseBank={(n) =>
          closeThen(() =>
            confirmUseBankBalance(n.check, n.currency, (ok) =>
              state.setAccountBalance(n.cardId, ok.bankMinor, n.leg ?? undefined, {
                at: ok.at,
                note: 'Unrecorded — matched to bank',
              }),
            ),
          )
        }
      />

      <MonthSheet
        question={openMonth}
        onClose={() => setOpenMonth(null)}
        onSettle={(q, period) => {
          state.settleMonthCheck(q.transactionId, period);
          setOpenMonth(null);
        }}
      />

      <StrangerSheet
        account={openStranger}
        onClose={() => setOpenStranger(null)}
        onDismiss={runAfterClose}
        onAdd={(a) =>
          closeThen(() => setForm({ editId: null, prefill: { accountNumber: a.tail, bankId: a.bankId ?? undefined } }))
        }
      />

      {/* Set balance / add account open the form right here, not on the Accounts tab. */}
      {form ? <AccountFormSheet editId={form.editId} prefill={form.prefill} onClose={() => setForm(null)} /> : null}
    </View>
  );
}

/** The payment's figure — money in GREEN with +, money out RED without a sign. */
function MonthAmount({ q, compact = false }: { q: MonthQuestion; compact?: boolean }) {
  const { colors } = useTheme();
  const foreign = q.foreignAmountMinor != null && q.foreignCurrency;
  const figure = foreign
    ? formatMoney(q.foreignAmountMinor!, { currency: q.foreignCurrency!, compact })
    : formatMoney(q.amountMinor, { compact });
  return (
    <Text variant="bodyStrong" color={q.income ? colors.completed : colors.danger}>
      {q.income ? `+${figure}` : figure}
    </Text>
  );
}

/**
 * "Which month is this for?" — the guess explained, the month before / of /
 * after to pick from, and one button. Picking the month it is already in just
 * confirms it; another month moves it (the money stays on the day it moved).
 */
function MonthSheet({
  question,
  onClose,
  onSettle,
}: {
  question: MonthQuestion | null;
  onClose: () => void;
  onSettle: (q: MonthQuestion, period: string) => void;
}) {
  const { space } = useTheme();
  const last = useRef<MonthQuestion | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  if (question && last.current?.transactionId !== question.transactionId) {
    last.current = question;
    if (picked !== null) setPicked(null);
  }
  const q = question ?? last.current;
  if (!q) return null;
  const choice = picked ?? q.period;
  const chosen = q.choices.find((c) => c.period === choice)!;
  const month = chosen.label.split(' ')[0];

  return (
    <BottomSheet
      visible={question !== null}
      onClose={onClose}
      onDismiss={() => setPicked(null)}
      eyebrow="NEEDS YOU"
      title={`${q.lineName} — which month?`}
      footer={
        <GradientButton
          label={choice === q.period ? `Yes, count it for ${month}` : `Move it to ${month}`}
          icon="checkmark-circle-outline"
          onPress={() => onSettle(q, choice)}
        />
      }
    >
      <View style={{ gap: space.md }}>
        <Row justify="space-between" align="center">
          <Text variant="body" tone="secondary">
            {q.date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
          </Text>
          <MonthAmount q={q} />
        </Row>
        <Text variant="body">{q.explanation}</Text>
        <PillSelect
          label="COUNTS FOR"
          singleRow
          options={q.choices.map((c) => ({ key: c.period, label: c.label.split(' ')[0] }))}
          selectedKey={choice}
          onSelect={setPicked}
        />
        <Text variant="caption" tone="muted">
          {chosen.taken
            ? `${chosen.label} already has a ${q.lineName.toLowerCase()} payment — both will count there.`
            : choice === q.period
              ? 'Your balances don’t change either way — only which month’s budget it counts in.'
              : `${q.choices.find((c) => c.period === q.period)!.label} will show it as not ${q.income ? 'received' : 'paid'} again. Balances don’t change.`}
        </Text>
      </View>
    </BottomSheet>
  );
}

/** One tappable line of the card: tile, title + reason (both wrap), trailing figure, chevron. */
function NeedsRow({
  leading,
  title,
  subtitle,
  trailing,
  onPress,
  accessibilityLabel,
  singleLineTitle = true,
  subtitleColor,
}: {
  leading: React.ReactNode;
  title: string;
  /** The reason's colour — says at a glance what KIND of thing needs you. */
  subtitleColor?: string;
  /** Keep the title AND reason on one line each (truncating) instead of wrapping. */
  singleLineTitle?: boolean;
  subtitle: string;
  trailing: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const { colors, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => ({
        paddingHorizontal: space.lg,
        paddingVertical: space.sm + 2,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Row gap={space.sm + 4} align="center">
        {leading}
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={singleLineTitle ? 1 : undefined}>
            {title}
          </Text>
          <Text
            variant="caption"
            tone={subtitleColor ? undefined : 'secondary'}
            color={subtitleColor}
            style={subtitleColor ? { fontWeight: '600' } : undefined}
            numberOfLines={singleLineTitle ? 1 : undefined}
          >
            {subtitle}
          </Text>
        </View>
        {trailing}
        <Ionicons name="chevron-forward" size={16} color={colors.inkMuted} />
      </Row>
    </Pressable>
  );
}

interface Stranger {
  tail: string;
  mirrors: number;
  skipped: number;
  examples: string[];
  /** Every skipped alert for this account, newest first — the sheet's second step. */
  messages: { id: string; raw: string; seenAt: number }[];
  bankId: string | null;
  bankName: string | null;
}

/** What "looks like yours" means, the evidence, and the fix: add it. */
function StrangerSheet({
  account,
  onClose,
  onDismiss,
  onAdd,
}: {
  account: Stranger | null;
  onClose: () => void;
  onDismiss: () => void;
  onAdd: (a: Stranger) => void;
}) {
  const { colors, radius, space } = useTheme();
  const last = useRef<Stranger | null>(null);
  /*
   * The skipped messages are a second step INSIDE this sheet, not the
   * Detection log screen. Closing the sheet to push that screen lost the
   * context the user was reading, and the log showed every message rather
   * than just this account's.
   */
  const [showMessages, setShowMessages] = useState(false);
  if (account) last.current = account;
  const a = account ?? last.current;
  if (!a) return null;

  return (
    <BottomSheet
      visible={account !== null}
      onClose={onClose}
      onDismiss={() => {
        setShowMessages(false);
        onDismiss();
      }}
      eyebrow={showMessages ? `ACCOUNT ••${a.tail}` : 'NEEDS YOU'}
      title={showMessages ? 'Skipped messages' : `Account ••${a.tail}`}
      onBack={showMessages ? () => setShowMessages(false) : undefined}
      scroll
      footer={<GradientButton label={`Add account ••${a.tail}`} icon="add-circle-outline" onPress={() => onAdd(a)} />}
    >
      {showMessages ? (
        <View style={{ gap: space.sm }}>
          <Text variant="caption" tone="muted">
            {`${a.messages.length} alert${a.messages.length === 1 ? '' : 's'} skipped because ••${a.tail} isn't one of your accounts. Add it and they come back to Smart Detect.`}
          </Text>
          {a.messages.map((m) => (
            <View
              key={m.id}
              style={{
                gap: 4,
                padding: space.md,
                borderRadius: radius.md,
                backgroundColor: colors.surfaceSunken,
              }}
            >
              <Text variant="caption" tone="muted">
                {new Date(m.seenAt).toLocaleString(undefined, {
                  day: 'numeric',
                  month: 'short',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </Text>
              <Text variant="caption" tone="secondary" selectable>
                {m.raw}
              </Text>
            </View>
          ))}
        </View>
      ) : (
        <View style={{ gap: space.lg }}>
          <Surface style={{ gap: space.xs }}>
            {a.bankName ? <DetailRow label="Bank" value={a.bankName} /> : null}
            <DetailRow label="Moves with your accounts" value={String(a.mirrors)} />
            <DetailRow label="Its alerts skipped" value={String(a.skipped)} />
          </Surface>

          <View style={{ gap: space.xs }}>
            <Label>WHAT THIS MEANS</Label>
            <Text variant="body" tone="secondary">
              {`Your bank texts about an account ending ${a.tail} that isn't in Dayly, so its ${a.skipped} alert${a.skipped === 1 ? ' was' : 's were'} skipped. Money moved between it and your own accounts ${a.mirrors} time${a.mirrors === 1 ? '' : 's'} on the same day — so it is almost certainly yours. Until it is added, those moves look like money appearing or vanishing, and your balances won't match the bank.`}
            </Text>
          </View>

          {a.examples.length > 0 ? (
            <View style={{ gap: space.xs }}>
              <Label>FROM YOUR BANK</Label>
              {a.examples.map((raw) => (
                <View
                  key={raw}
                  style={{
                    padding: space.md,
                    borderRadius: radius.md,
                    backgroundColor: colors.surfaceSunken,
                  }}
                >
                  <Text variant="caption" tone="secondary">
                    {raw}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          <View style={{ gap: space.sm }}>
            <Label>FIX IT</Label>
            <Text variant="caption" tone="muted">
              Opens a new account with the number and bank filled in. Once saved, its skipped alerts come back to Smart
              Detect for you to confirm.
            </Text>
            <Button
              variant="ghost"
              label={`See ${a.skipped} skipped message${a.skipped === 1 ? '' : 's'}`}
              icon="list-outline"
              onPress={() => setShowMessages(true)}
            />
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const when = (d: Date) =>
  new Date(d).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * What a NEEDS YOU row means, in full, and the ways to fix it — the likeliest
 * first. Tapping the row used to jump straight to the account page, which
 * showed a statement but never said what was wrong or what to do about it.
 */
function NoticeSheet({
  notice,
  onClose,
  onDismiss,
  onSetBalance,
  onOpenAccount,
  onUseBank,
  matched,
}: {
  notice: Notice | null;
  /** "Always match the bank" is on: the balance already follows the bank. */
  matched: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onSetBalance: (n: Notice) => void;
  onOpenAccount: (n: Notice) => void;
  onUseBank: (n: Notice) => void;
}) {
  const { space } = useTheme();
  // Kept through the closing animation, so the sheet does not blank as it slides away.
  const last = useRef<Notice | null>(null);
  if (notice) last.current = notice;
  const n = notice ?? last.current;
  if (!n) return null;

  const money = (minor: number) => formatMoney(minor, { currency: n.currency, showDecimals: true });
  const more = n.gapMinor > 0;
  const gap = money(Math.abs(n.gapMinor));

  const meaning =
    n.action === 'set-balance'
      ? "This account's starting balance was never set, so Dayly counts it from zero. Every figure after that is off by the same amount."
      : more
        ? `The bank has ${gap} more than Dayly's records. Money came in that was never recorded — a transfer in, a refund, or a message you dismissed.`
        : `The bank has ${gap} less than Dayly's records. Money went out that was never recorded — a payment without an SMS, a bank charge, or a message you dismissed.`;

  return (
    <BottomSheet
      visible={notice !== null}
      onClose={onClose}
      onDismiss={onDismiss}
      eyebrow="NEEDS YOU"
      title={n.name}
      scroll
      footer={
        n.action === 'set-balance' ? (
          <GradientButton label="Set its balance" icon="create-outline" onPress={() => onSetBalance(n)} />
        ) : (
          <GradientButton label="See where it differs" icon="search-outline" onPress={() => onOpenAccount(n)} />
        )
      }
    >
      <View style={{ gap: space.lg }}>
        <Surface style={{ gap: space.xs }}>
          <DetailRow label={`Bank said · ${when(n.check.at)}`} value={money(n.check.bankMinor)} />
          <DetailRow label="Dayly had at that time" value={money(n.check.appMinor)} />
          {n.waiting > 0 ? (
            <DetailRow
              label={`In Smart Detect · ${n.waiting} message${n.waiting === 1 ? '' : 's'}`}
              value={`${n.waitingMinor >= 0 ? '+' : '−'}${money(Math.abs(n.waitingMinor))}`}
            />
          ) : null}
          <DetailRow label={more ? 'Still more at the bank' : 'Still less at the bank'} value={gap} />
        </Surface>

        <View style={{ gap: space.xs }}>
          <Label>WHAT THIS MEANS</Label>
          <Text variant="body" tone="secondary">
            {meaning}
          </Text>
          {n.waiting > 0 ? (
            <Text variant="caption" tone="muted">
              {`The ${n.waiting} message${n.waiting === 1 ? '' : 's'} waiting in Smart Detect cover${n.waiting === 1 ? 's' : ''} the rest — confirm ${n.waiting === 1 ? 'it' : 'them'} there. This is only what they don't explain.`}
            </Text>
          ) : null}
          {matched ? (
            <Text variant="caption" tone="muted">
              {`The balance already follows the bank (Always match the bank); the difference is booked as "Unrecorded — per bank". Log what it really was and that correction shrinks away.`}
            </Text>
          ) : null}
        </View>

        {matched && n.action === 'find' ? null : (
          <View style={{ gap: space.sm }}>
            <Label>OTHER WAYS TO FIX IT</Label>
            {matched ? null : (
              <>
                <Button
                  variant="secondary"
                  label={`Use the bank's ${money(n.check.bankMinor)}`}
                  icon="checkmark-done-outline"
                  onPress={() => onUseBank(n)}
                />
                <Text variant="caption" tone="muted">
                  {`Adds a ${more ? '+' : '−'}${gap} correction on ${when(n.check.at)} so Dayly matches the bank. Use it when you can't find the missing ${more ? 'money in' : 'payment'}.`}
                </Text>
              </>
            )}
            {n.action !== 'find' ? (
              <Button variant="ghost" label="Open the account" icon="wallet-outline" onPress={() => onOpenAccount(n)} />
            ) : null}
          </View>
        )}
      </View>
    </BottomSheet>
  );
}
