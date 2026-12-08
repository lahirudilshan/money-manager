import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { accountTransferRepo } from '~/db/repositories';
import { EXTERNAL_SOURCE } from '~/db/schema';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { defaultWallet, SECTION_LABELS, sectionOf, type AccountSection } from '~/features/accounts/logic/wallets';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { fundingPeriods } from '~/features/accounts/logic/ownMove';
import { formatPeriod } from '~/features/budget/logic/planning';
import { rateBetween } from '~/features/rates/logic/rateTable';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { AmountField, Field } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { foreignLineRate } from '~/features/budget/logic/foreignPlan';
import { formatAmountInput, formatMoney, parseAmount, toMajor } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { selectAccountLedgers, selectCardViews, useAppStore } from '~/store/useAppStore';

interface Leg {
  key: string;
  cardId: string | null;
  leg: 'foreign' | null;
  label: string;
  currency: string;
  section: AccountSection;
}

const EXTERNAL_KEY = 'external';

/**
 * The everyday shapes of a move, offered as one-tap starting points. Each only
 * picks the two ends — the user can still change either.
 */
export type MoveRoute = 'between' | 'withdraw' | 'deposit' | 'payCard';

const ROUTES: { key: MoveRoute; icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
  { key: 'between', icon: 'swap-horizontal-outline', label: 'Between accounts' },
  { key: 'withdraw', icon: 'cash-outline', label: 'Withdraw cash' },
  { key: 'deposit', icon: 'arrow-down-circle-outline', label: 'Deposit cash' },
  { key: 'payCard', icon: 'card-outline', label: 'Pay a card' },
];

/**
 * Move money between your own accounts — whenever, as often as needed.
 *
 * The monthly tick says "this month's funding went across"; real months also
 * have top-ups (Online overspent, rent due today), rebalancing, and salary
 * converted from USD at whatever rate the bank gave that day. Each is one
 * move: what LEFT (in the sending account's currency) and what ARRIVED (in the
 * receiving one's). The two figures differ only across currencies, and that
 * difference is the rate — recorded as it really was, not today's estimate.
 */
export function TransferSheet({
  visible,
  onClose,
  toCardId,
  amountMinor,
  note: initialNote,
  at: initialAt,
  fromCardId: initialFromCardId,
  fromLeg: initialFromLeg = null,
  toLeg: initialToLeg = null,
  sentMinor: initialSentMinor,
  askFunding = false,
  route: initialRoute,
  onSaved,
}: {
  visible: boolean;
  onClose: () => void;
  /** Pre-select the receiving account (the account that is short). */
  toCardId?: string | null;
  /** Pre-fill what should arrive, in the receiving account's currency. */
  amountMinor?: number | null;
  note?: string | null;
  /** Pre-fill when it happened (a gap the bank shows). */
  at?: Date | null;
  /** Pre-select the sending account (a bank message said money left it). */
  fromCardId?: string | null;
  fromLeg?: 'foreign' | null;
  toLeg?: 'foreign' | null;
  /** Pre-fill what LEFT, in the sending account's currency (USD 1,800 converted). */
  sentMinor?: number | null;
  /**
   * Ask which month's money this is. Money sent on the 30th is usually next
   * month's funding: counted there, that month's "money to move" reads done.
   */
  askFunding?: boolean;
  /** Start from one of the everyday shapes (Accounts tab shortcuts). */
  route?: MoveRoute;
  onSaved?: () => void;
}) {
  const { colors, space } = useTheme();
  const state = useAppStore();
  const home = state.currency || 'LKR';

  const legs = useMemo<Leg[]>(() => {
    const out: Leg[] = [];
    // Bank accounts, then wallets, then credit cards (a card is only ever paid INTO).
    const order: AccountSection[] = ['accounts', 'wallets', 'cards'];
    const live = state.cards
      .filter((card) => !card.archivedAt)
      .sort((a, b) => order.indexOf(sectionOf(a)) - order.indexOf(sectionOf(b)));
    for (const card of live) {
      const section = sectionOf(card);
      out.push({ key: `${card.id}|`, cardId: card.id, leg: null, label: accountName(card), currency: accountCurrency(card, home), section });
      const foreign = card.foreignCurrency?.trim().toUpperCase();
      if (!card.isCard && foreign && foreign !== accountCurrency(card, home)) {
        out.push({ key: `${card.id}|foreign`, cardId: card.id, leg: 'foreign', label: `${accountName(card)} · ${foreign}`, currency: foreign, section });
      }
    }
    return out;
  }, [state.cards, home]);

  const [fromKey, setFromKey] = useState<string>(EXTERNAL_KEY);
  const [toKey, setToKey] = useState<string>('');
  const [sent, setSent] = useState('');
  const [received, setReceived] = useState('');
  const [receivedTouched, setReceivedTouched] = useState(false);
  const [date, setDate] = useState(new Date());
  const [note, setNote] = useState('');
  /** The month this move funds; '' = just a move. */
  const [fundsPeriod, setFundsPeriod] = useState('');
  /** Which end is being chosen — a step inside this sheet (iOS won't stack a second modal). */
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [route, setRoute] = useState<MoveRoute | null>(null);

  const ledgers = selectAccountLedgers(state);
  const balanceOf = (l: Leg | null) =>
    l?.cardId ? (ledgers.get(l.leg === 'foreign' ? foreignLegId(l.cardId) : l.cardId)?.balanceMinor ?? null) : null;
  const spare = useMemo(
    () => new Map(selectCardViews(state).map((v) => [v.card.id, v.balanceMinor - v.committedMinor])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, state.cards],
  );
  const sources = legs.filter((l) => l.section !== 'cards');
  /** The bank account with the most to spare, other than `not`. */
  const richestBank = (not?: string | null, currency?: string) =>
    sources
      .filter((l) => l.section === 'accounts' && l.leg === null && l.key !== not && (!currency || l.currency === currency))
      .sort((a, b) => (spare.get(b.cardId!) ?? 0) - (spare.get(a.cardId!) ?? 0))[0] ?? null;

  /** Point both ends at a route's usual accounts. */
  const applyRoute = (next: MoveRoute) => {
    setRoute(next);
    setReceivedTouched(false);
    const wallet = defaultWallet(state.cards);
    const walletLeg = wallet ? legs.find((l) => l.cardId === wallet.id && l.leg === null) ?? null : null;
    let f: Leg | null = null;
    let t: Leg | null = null;
    if (next === 'withdraw') {
      t = walletLeg;
      f = richestBank(null, t?.currency);
    } else if (next === 'deposit') {
      f = walletLeg;
      t = richestBank(null, f?.currency);
    } else if (next === 'payCard') {
      // The card owing the most first.
      t =
        legs
          .filter((l) => l.section === 'cards')
          .sort((a, b) => (balanceOf(a) ?? 0) - (balanceOf(b) ?? 0))[0] ?? null;
      f = richestBank(null, t?.currency);
    } else {
      t = legs.find((l) => l.key === toKey && l.section === 'accounts') ?? richestBank();
      f = richestBank(t?.key, t?.currency);
    }
    if (t) setToKey(t.key);
    setFromKey(f?.key ?? EXTERNAL_KEY);
    if (next === 'payCard' && t) {
      const owed = -(balanceOf(t) ?? 0);
      if (owed > 0) {
        const v = formatAmountInput(String(toMajor(owed)));
        setSent(v);
        setReceived(v);
      }
    }
  };

  // Seed each time the sheet opens.
  useEffect(() => {
    if (!visible) return;
    const named = initialFromCardId ? sources.find((l) => l.cardId === initialFromCardId && l.leg === initialFromLeg) : null;
    const to =
      legs.find((l) => l.cardId === toCardId && l.leg === initialToLeg) ??
      (named ? richestBank(named.key, named.currency) : null) ??
      sources[0];
    // The account with the most to spare (balance − still due) that is not the destination.
    const from =
      named ??
      sources
        .filter((l) => l.key !== to?.key && l.leg === null && l.currency === to?.currency)
        .sort((a, b) => (spare.get(b.cardId!) ?? 0) - (spare.get(a.cardId!) ?? 0))[0] ?? null;
    setToKey(to?.key ?? '');
    setFromKey(from?.key ?? EXTERNAL_KEY);
    const seed = amountMinor && amountMinor > 0 ? formatAmountInput(String(toMajor(amountMinor))) : '';
    setReceived(seed);
    setSent(initialSentMinor && initialSentMinor > 0 ? formatAmountInput(String(toMajor(initialSentMinor))) : seed);
    setReceivedTouched(false);
    setFundsPeriod('');
    setDate(initialAt ?? new Date());
    setNote(initialNote ?? '');
    setPicking(null);
    setRoute(to?.section === 'cards' ? 'payCard' : null);
    if (initialRoute) applyRoute(initialRoute);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const from = fromKey === EXTERNAL_KEY ? null : (legs.find((l) => l.key === fromKey) ?? null);
  const to = legs.find((l) => l.key === toKey) ?? null;
  const crossCurrency = Boolean(from && to && from.currency !== to.currency);

  // Across currencies, suggest what arrives at today's rate until the user types it.
  useEffect(() => {
    if (!crossCurrency || receivedTouched || !from || !to) return;
    const sentMinor = parseAmount(sent) ?? 0;
    // Into the home currency, the sending bank's own buying rate is what
    // really arrives (DFCC pays ~328 when the market says ~333).
    const fromCard = state.cards.find((c) => c.id === from.cardId) ?? null;
    const brand = fromCard ? resolveBrand(fromCard) : null;
    const bankRate =
      to.currency === home
        ? foreignLineRate(from.currency, brand && brand.id !== 'other' ? brand.id : null, {
            homeCurrency: home,
            bankRatesByCurrency: state.bankRatesByCurrency,
            rates: state.rates,
            savedUsdRate: state.usdRate,
          })?.rate
        : null;
    const rate = bankRate ?? rateBetween(state.rates, from.currency, to.currency);
    setReceived(rate && sentMinor > 0 ? formatAmountInput(String(toMajor(Math.round(sentMinor * rate)))) : '');
  }, [sent, crossCurrency, receivedTouched, from, to, state.rates, state.bankRatesByCurrency]);

  const sentMinor = parseAmount(sent) ?? 0;
  const receivedMinor = crossCurrency ? (parseAmount(received) ?? 0) : from ? sentMinor : (parseAmount(received) ?? 0);
  const effectiveRate = crossCurrency && sentMinor > 0 && receivedMinor > 0 ? receivedMinor / sentMinor : null;
  // Funding is in the home account's own currency, into its main leg.
  const fundingOptions =
    askFunding && to && to.leg === null && to.section !== 'cards' && !crossCurrency
      ? fundingPeriods({
          at: date,
          isFunded: (p) => accountTransferRepo.byPeriod(p).get(to.cardId!)?.status === 'transferred',
        })
      : [];
  useEffect(() => {
    setFundsPeriod(fundingOptions[0] ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fundingOptions.join(',')]);

  const canSave = Boolean(to) && receivedMinor > 0 && (from === null || sentMinor > 0) && from?.key !== to?.key;

  const save = () => {
    if (!to || !canSave) return;
    if (fundsPeriod && fundingOptions.includes(fundsPeriod)) {
      // The month's funding tick IS the move — recording both would count it twice.
      state.recordAccountTransfer(
        to.cardId!,
        // "Not in Dayly" must say so: a tick with no source comes out of the salary account.
        { amountMinor: receivedMinor, matchedAmountMinor: receivedMinor, at: date, fromCardId: from?.cardId ?? EXTERNAL_SOURCE },
        fundsPeriod,
      );
      onSaved?.();
      onClose();
      return;
    }
    state.moveMoney({
      fromCardId: from?.cardId ?? null,
      fromLeg: from?.leg ?? null,
      toCardId: to.cardId!,
      toLeg: to.leg,
      sentMinor: from ? sentMinor : receivedMinor,
      receivedMinor,
      at: date,
      note,
    });
    onSaved?.();
    onClose();
  };


  const chips = (options: { key: string; label: string }[], selected: string, onSelect: (key: string) => void) => (
    <Row gap={space.sm} style={{ flexWrap: 'wrap' }}>
      {options.map((o) => {
        const on = o.key === selected;
        return (
          <Pressable
            key={o.key}
            onPress={() => onSelect(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{
              paddingVertical: 8,
              paddingHorizontal: space.md,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: on ? colors.accent : colors.hairline,
              backgroundColor: on ? colors.accent : 'transparent',
            }}
          >
            <Text variant="caption" color={on ? colors.inkInverse : colors.ink} style={{ fontWeight: '600' }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </Row>
  );

  /** "Holds LKR 42,000" / "Owes LKR 18,500" — what the account has now. */
  const standing = (l: Leg | null): string | null => {
    const b = balanceOf(l);
    if (!l || b === null) return null;
    if (l.section === 'cards') return b < 0 ? `Owes ${formatMoney(-b, { currency: l.currency })}` : 'Nothing owed';
    return `Holds ${formatMoney(b, { currency: l.currency })}`;
  };

  const mark = (l: Leg | null, size: number) => {
    const card = l?.cardId ? state.cards.find((c) => c.id === l.cardId) : null;
    if (card) return <BankLogo brand={resolveBrand({ bankId: card.bankId, bankName: card.bankName })} size={size} />;
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 3.4,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.surfaceSunken,
        }}
      >
        <Ionicons name="globe-outline" size={size * 0.5} color={colors.inkSecondary} />
      </View>
    );
  };

  // ── The picker step: one end being chosen ───────────────────────────────
  if (picking) {
    const choosingFrom = picking === 'from';
    const other = choosingFrom ? toKey : fromKey;
    const options = (choosingFrom ? sources : legs).filter((l) => l.key !== other);
    const sections = (['accounts', 'wallets', 'cards'] as AccountSection[])
      .map((section) => ({ section, items: options.filter((l) => l.section === section) }))
      .filter((g) => g.items.length > 0);
    const selected = choosingFrom ? fromKey : toKey;
    const choose = (key: string) => {
      if (choosingFrom) setFromKey(key);
      else setToKey(key);
      setRoute(null);
      setReceivedTouched(false);
      setPicking(null);
    };
    const row = (key: string, l: Leg | null, title: string, detail: string | null) => {
      const on = key === selected;
      return (
        <Pressable
          key={key}
          onPress={() => choose(key)}
          accessibilityRole="button"
          accessibilityState={{ selected: on }}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.md,
            paddingVertical: space.md,
            paddingHorizontal: space.md,
            borderRadius: 12,
            backgroundColor: on ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
          })}
        >
          {mark(l, 36)}
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong" color={on ? colors.accentInk : colors.ink} numberOfLines={1}>
              {title}
            </Text>
            {detail ? (
              <Text variant="caption" tone="muted" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
                {detail}
              </Text>
            ) : null}
          </View>
          {on ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : null}
        </Pressable>
      );
    };
    return (
      <BottomSheet
        visible={visible}
        onClose={onClose}
        onBack={() => setPicking(null)}
        title={choosingFrom ? 'Move from' : 'Move to'}
        eyebrow="Choose an account"
        scroll
      >
        {sections.map((g) => (
          <View key={g.section} style={{ gap: 2 }}>
            <Label>{SECTION_LABELS[g.section]}</Label>
            {g.items.map((l) => row(l.key, l, l.label, standing(l)))}
          </View>
        ))}
        {choosingFrom ? (
          <View style={{ gap: 2 }}>
            <Label>ELSEWHERE</Label>
            {row(EXTERNAL_KEY, null, 'Not in Dayly', 'Salary, someone else, an account you don\'t track')}
          </View>
        ) : null}
      </BottomSheet>
    );
  }

  // ── The move itself ─────────────────────────────────────────────────────
  const hasWallet = legs.some((l) => l.section === 'wallets');
  const hasCard = legs.some((l) => l.section === 'cards');
  const routes = ROUTES.filter(
    (r) => (r.key !== 'withdraw' && r.key !== 'deposit') || hasWallet,
  ).filter((r) => r.key !== 'payCard' || hasCard);
  const canSwap = Boolean(from && to && to.section !== 'cards');
  const swap = () => {
    if (!from || !to || !canSwap) return;
    setFromKey(to.key);
    setToKey(from.key);
    setSent(crossCurrency ? received : sent);
    setReceived(crossCurrency ? sent : received);
    setRoute(null);
  };

  // What each end will hold after the move — the "did I get it right" check.
  const fromAfter = from && balanceOf(from) !== null && sentMinor > 0 ? balanceOf(from)! - sentMinor : null;
  const toAfter = to && balanceOf(to) !== null && receivedMinor > 0 ? balanceOf(to)! + receivedMinor : null;
  const afterText = (l: Leg, after: number) =>
    l.section === 'cards'
      ? after < 0
        ? `owes ${formatMoney(-after, { currency: l.currency })}`
        : 'paid off'
      : formatMoney(after, { currency: l.currency });
  const owedOnCard = to?.section === 'cards' ? -(balanceOf(to) ?? 0) : 0;
  const cardLine = to?.section === 'cards' ? state.subcategories.find((s) => s.paysCardId === to.cardId) : null;

  const end = (which: 'from' | 'to', l: Leg | null) => (
    <Pressable
      onPress={() => setPicking(which)}
      accessibilityRole="button"
      accessibilityLabel={`${which === 'from' ? 'From' : 'To'}: ${l ? l.label : 'Not in Dayly'}. Change.`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
        paddingHorizontal: space.md,
        borderRadius: 12,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      {mark(l, 40)}
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="label" tone="muted">
          {which === 'from' ? 'FROM' : 'TO'}
        </Text>
        <Text variant="bodyStrong" numberOfLines={1}>
          {l ? l.label : which === 'from' ? 'Not in Dayly' : 'Choose an account'}
        </Text>
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
          {l ? standing(l) ?? l.currency : 'Money from outside — salary, someone else'}
        </Text>
      </View>
      <Ionicons name="chevron-down" size={16} color={colors.inkMuted} />
    </Pressable>
  );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Move money"
      eyebrow="Between your accounts, cash and cards"
      icon="swap-horizontal-outline"
      iconColor={colors.accent}
      scroll
      footer={
        <GradientButton
          label={to?.section === 'cards' ? 'Save card payment' : route === 'withdraw' ? 'Save withdrawal' : route === 'deposit' ? 'Save deposit' : 'Save move'}
          icon="checkmark"
          onPress={save}
          disabled={!canSave}
        />
      }
    >
      {routes.length > 1 ? (
        <Row gap={space.sm} style={{ flexWrap: 'wrap' }}>
          {routes.map((r) => {
            const on = r.key === route;
            return (
              <Pressable
                key={r.key}
                onPress={() => applyRoute(r.key)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingVertical: 8,
                  paddingHorizontal: space.md,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: on ? colors.accent : colors.hairline,
                  backgroundColor: on ? colors.accentSoft : pressed ? colors.surfaceSunken : colors.surface,
                })}
              >
                <Ionicons name={r.icon} size={15} color={on ? colors.accentInk : colors.inkSecondary} />
                <Text variant="caption" color={on ? colors.accentInk : colors.ink} style={{ fontWeight: '600' }}>
                  {r.label}
                </Text>
              </Pressable>
            );
          })}
        </Row>
      ) : null}

      {/* The two ends, with the swap between them. */}
      <Surface padded={false} style={{ paddingVertical: space.xs, paddingHorizontal: space.xs }}>
        {end('from', from)}
        <View style={{ height: 1, backgroundColor: colors.hairline, marginHorizontal: space.md }}>
          <Pressable
            onPress={swap}
            disabled={!canSwap}
            accessibilityRole="button"
            accessibilityLabel="Swap from and to"
            hitSlop={8}
            style={({ pressed }) => ({
              position: 'absolute',
              right: space.xl,
              top: -16,
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: colors.hairline,
              backgroundColor: pressed ? colors.surfaceSunken : colors.surface,
              opacity: canSwap ? 1 : 0.4,
            })}
          >
            <Ionicons name="swap-vertical" size={16} color={colors.accent} />
          </Pressable>
        </View>
        {end('to', to)}
      </Surface>

      {from ? (
        <AmountField label={crossCurrency ? 'Sent' : 'Amount'} value={sent} onChangeText={setSent} currency={from.currency} />
      ) : null}
      {crossCurrency || !from ? (
        <View style={{ gap: 4 }}>
          <AmountField
            label={from ? 'Arrived' : 'Amount'}
            value={received}
            onChangeText={(v) => {
              setReceived(v);
              setReceivedTouched(true);
            }}
            currency={to?.currency ?? home}
            hero={!from}
          />
          {effectiveRate ? (
            <Text variant="caption" tone="muted">
              {`Rate you got: 1 ${from!.currency} = ${effectiveRate.toFixed(2)} ${to!.currency}. Type what actually arrived if the bank gave a special rate.`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {owedOnCard > 0 && from && !crossCurrency ? (
        chips(
          [{ key: 'all', label: `Pay all owed · ${formatMoney(owedOnCard, { currency: to!.currency })}` }],
          (parseAmount(sent) ?? 0) === owedOnCard ? 'all' : '',
          () => {
            const v = formatAmountInput(String(toMajor(owedOnCard)));
            setSent(v);
            setReceived(v);
          },
        )
      ) : null}

      {(fromAfter !== null || toAfter !== null) && from?.key !== to?.key ? (
        <View style={{ gap: 4 }}>
          <Label>AFTER THIS MOVE</Label>
          {from && fromAfter !== null ? (
            <Row justify="space-between">
              <Text variant="small" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
                {from.label}
              </Text>
              <Text
                variant="small"
                color={fromAfter < 0 ? colors.danger : colors.ink}
                style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}
              >
                {afterText(from, fromAfter)}
              </Text>
            </Row>
          ) : null}
          {to && toAfter !== null ? (
            <Row justify="space-between">
              <Text variant="small" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
                {to.label}
              </Text>
              <Text variant="small" style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                {afterText(to, toAfter)}
              </Text>
            </Row>
          ) : null}
        </View>
      ) : null}

      {cardLine ? (
        <Text variant="caption" tone="muted">
          {`Paying the card's monthly bill? Log it on "${cardLine.name}" instead so the bill ticks off too. This records an extra payment.`}
        </Text>
      ) : null}

      <DatePickerField label="When" value={date} onChange={setDate} />
      {fundingOptions.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>WHICH MONTH'S MONEY</Label>
          {chips(
            [
              ...fundingOptions.map((p) => ({ key: p, label: `${formatPeriod(p)} funding` })),
              { key: '', label: 'Just a move' },
            ],
            fundsPeriod,
            setFundsPeriod,
          )}
          <Text variant="caption" tone="muted">
            {fundsPeriod
              ? `Ticks ${to!.label} as funded for ${formatPeriod(fundsPeriod)} in "Money to move". The balance changes today.`
              : 'A top-up or rebalance — no month\'s funding changes.'}
          </Text>
        </View>
      ) : null}
      <Field
        label="Note (optional)"
        value={note}
        onChangeText={setNote}
        placeholder={route === 'withdraw' ? 'e.g. ATM cash' : to?.section === 'cards' ? 'e.g. Card payment' : 'e.g. Top-up for rent'}
      />
    </BottomSheet>
  );
}
