import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { accountTransferRepo } from '~/db/repositories';
import { EXTERNAL_SOURCE } from '~/db/schema';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { fundingPeriods } from '~/features/accounts/logic/ownMove';
import { formatPeriod } from '~/features/budget/logic/planning';
import { rateBetween } from '~/features/rates/logic/rateTable';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { AmountField, Field } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Label, Row, Text } from '~/shared/components/ui';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { foreignLineRate } from '~/features/budget/logic/foreignPlan';
import { formatAmountInput, parseAmount, toMajor } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { selectCardViews, useAppStore } from '~/store/useAppStore';

interface Leg {
  key: string;
  cardId: string | null;
  leg: 'foreign' | null;
  label: string;
  currency: string;
}

const EXTERNAL_KEY = 'external';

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
  onSaved?: () => void;
}) {
  const { colors, space } = useTheme();
  const state = useAppStore();
  const home = state.currency || 'LKR';

  const legs = useMemo<Leg[]>(() => {
    const out: Leg[] = [];
    for (const card of state.cards) {
      if (card.isCard || card.archivedAt) continue;
      out.push({ key: `${card.id}|`, cardId: card.id, leg: null, label: accountName(card), currency: accountCurrency(card, home) });
      const foreign = card.foreignCurrency?.trim().toUpperCase();
      if (foreign && foreign !== accountCurrency(card, home)) {
        out.push({ key: `${card.id}|foreign`, cardId: card.id, leg: 'foreign', label: `${accountName(card)} · ${foreign}`, currency: foreign });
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

  // Seed each time the sheet opens.
  useEffect(() => {
    if (!visible) return;
    const to = legs.find((l) => l.cardId === toCardId && l.leg === initialToLeg) ?? legs[0];
    const named = initialFromCardId ? legs.find((l) => l.cardId === initialFromCardId && l.leg === initialFromLeg) : null;
    // The account with the most to spare (balance − still due) that is not the destination.
    const spare = new Map(selectCardViews(state).map((v) => [v.card.id, v.balanceMinor - v.committedMinor]));
    const from =
      named ??
      legs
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
            bankRates: state.bankRates,
            rates: state.rates,
            savedUsdRate: state.usdRate,
          })?.rate
        : null;
    const rate = bankRate ?? rateBetween(state.rates, from.currency, to.currency);
    setReceived(rate && sentMinor > 0 ? formatAmountInput(String(toMajor(Math.round(sentMinor * rate)))) : '');
  }, [sent, crossCurrency, receivedTouched, from, to, state.rates, state.bankRates]);

  const sentMinor = parseAmount(sent) ?? 0;
  const receivedMinor = crossCurrency ? (parseAmount(received) ?? 0) : from ? sentMinor : (parseAmount(received) ?? 0);
  const effectiveRate = crossCurrency && sentMinor > 0 && receivedMinor > 0 ? receivedMinor / sentMinor : null;
  // Funding is in the home account's own currency, into its main leg.
  const fundingOptions =
    askFunding && to && to.leg === null && !crossCurrency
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

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Move money"
      eyebrow="Between your accounts"
      icon="swap-horizontal-outline"
      iconColor={colors.accent}
      scroll
      footer={<GradientButton label="Save move" icon="checkmark" onPress={save} disabled={!canSave} />}
    >
      <View style={{ gap: space.sm }}>
        <Label>FROM</Label>
        {chips([...legs.filter((l) => l.key !== toKey), { key: EXTERNAL_KEY, label: 'Not in Dayly' } as Leg], fromKey, setFromKey)}
      </View>
      <View style={{ gap: space.sm }}>
        <Label>TO</Label>
        {chips(legs.filter((l) => l.key !== fromKey), toKey, setToKey)}
      </View>

      {from ? (
        <AmountField label={crossCurrency ? 'Sent' : 'Amount'} value={sent} onChangeText={setSent} currency={from.currency} hero={false} />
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
            hero={false}
          />
          {effectiveRate ? (
            <Text variant="caption" tone="muted">
              {`Rate you got: 1 ${from!.currency} = ${effectiveRate.toFixed(2)} ${to!.currency}. Type what actually arrived if the bank gave a special rate.`}
            </Text>
          ) : null}
        </View>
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
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. Top-up for rent" />
    </BottomSheet>
  );
}
