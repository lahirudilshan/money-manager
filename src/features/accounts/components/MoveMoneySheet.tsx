import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { EXTERNAL_SOURCE } from '~/db/schema';
import { smsInboxRepo } from '~/db/repositories';
import { bankInflowsFor, type BankInflow } from '~/features/accounts/logic/bankInflow';
import { parseSms } from '~/features/sms/logic/smsParser';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { AmountField } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Label, Row, Text } from '~/shared/components/ui';
import { accountName } from '~/shared/data/banks';
import { formatAmountInput, formatMoney, parseAmount, toMajor } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { selectSourceCardId, useAppStore } from '~/store/useAppStore';

/**
 * "Money moved" — recorded as it actually happened, not as planned.
 *
 * A tick used to book the PLANNED figure into the account, dated when ticked,
 * out of the salary account. Each of those was a guess, and on the user's
 * board the guesses put Online 294,533.59 up on a day the bank shows nothing.
 * So the tick asks: how much, when, and from where — starting from what the
 * bank texted when it did, and from the plan when it did not.
 */
export function MoveMoneySheet({
  cardId,
  plannedMinor,
  currency,
  onClose,
}: {
  /** The receiving account; null closes the sheet. */
  cardId: string | null;
  plannedMinor: number;
  currency: string;
  onClose: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const state = useAppStore();
  const card = state.cards.find((c) => c.id === cardId) ?? null;

  const inflows: BankInflow[] = useMemo(() => {
    if (!cardId) return [];
    return bankInflowsFor({
      cardId,
      period: state.period,
      accounts: state.cards,
      messages: smsInboxRepo.everyMessageWithStatus(),
      parse: parseSms,
      movedFingerprints: new Set((state.history?.moves ?? []).map((m) => m.fingerprint).filter(Boolean) as string[]),
      plannedMinor,
    });
  }, [cardId, state.period, state.cards, state.history, plannedMinor]);

  const defaultSource = selectSourceCardId(state);
  const sources = state.cards.filter((c) => !c.isCard && c.id !== cardId);

  const [picked, setPicked] = useState<BankInflow | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date());
  const [fromCardId, setFromCardId] = useState<string>(EXTERNAL_SOURCE);

  // Re-seed every time the sheet opens for an account.
  useEffect(() => {
    if (!cardId) return;
    const first = inflows[0] ?? null;
    setPicked(first);
    setAmount(formatAmountInput(String(toMajor(first ? first.amountMinor : plannedMinor))));
    setDate(first ? first.at : new Date());
    setFromCardId(defaultSource && defaultSource !== cardId ? defaultSource : (sources[0]?.id ?? EXTERNAL_SOURCE));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId]);

  const amountMinor = parseAmount(amount) ?? 0;
  const save = () => {
    if (!cardId || amountMinor <= 0) return;
    state.recordAccountTransfer(cardId, {
      amountMinor,
      at: date,
      fromCardId,
      matchedAmountMinor: picked && picked.amountMinor === amountMinor ? amountMinor : null,
    });
    onClose();
  };

  const choose = (inflow: BankInflow | null) => {
    setPicked(inflow);
    setAmount(formatAmountInput(String(toMajor(inflow ? inflow.amountMinor : plannedMinor))));
    setDate(inflow ? inflow.at : new Date());
  };

  const option = (key: string, label: string, sub: string | null, selected: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        padding: space.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.hairline,
        backgroundColor: selected ? colors.surfaceSunken : 'transparent',
      }}
    >
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={18} color={selected ? colors.accent : colors.inkMuted} />
      <View style={{ flex: 1 }}>
        <Text variant="body">{label}</Text>
        {sub ? (
          <Text variant="caption" tone="muted">
            {sub}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );

  return (
    <BottomSheet
      visible={cardId !== null}
      onClose={onClose}
      title={card ? accountName(card) : ''}
      eyebrow="Money moved in"
      icon="swap-horizontal-outline"
      iconColor={colors.accent}
      scroll
      footer={<GradientButton label="Save" icon="checkmark" onPress={save} disabled={amountMinor <= 0} />}
    >
      {inflows.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>THE BANK SAYS</Label>
          {inflows.slice(0, 3).map((inflow) =>
            option(
              inflow.fingerprint,
              `${formatMoney(inflow.amountMinor, { currency, showDecimals: true })} arrived`,
              `${inflow.at.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${inflow.label}`,
              picked?.fingerprint === inflow.fingerprint,
              () => choose(inflow),
            ),
          )}
          {option('plan', 'Something else', `The plan asked for ${formatMoney(plannedMinor, { currency })}`, picked === null, () => choose(null))}
        </View>
      ) : (
        <Text variant="caption" tone="secondary">
          No incoming transfer from the bank this month, so this starts from the plan. Change it to what actually moved.
        </Text>
      )}

      <AmountField label="How much arrived" value={amount} onChangeText={setAmount} currency={currency} hero={false} />
      <DatePickerField label="When" value={date} onChange={setDate} />

      <View style={{ gap: space.sm }}>
        <Label>FROM</Label>
        <Row gap={space.sm} style={{ flexWrap: 'wrap' }}>
          {[...sources.map((c) => ({ id: c.id, label: accountName(c) })), { id: EXTERNAL_SOURCE, label: 'Not in Dayly' }].map((s) => {
            const selected = fromCardId === s.id;
            return (
              <Pressable
                key={s.id}
                onPress={() => setFromCardId(s.id)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                style={{
                  paddingVertical: 8,
                  paddingHorizontal: space.md,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.hairline,
                  backgroundColor: selected ? colors.accent : 'transparent',
                }}
              >
                <Text variant="caption" color={selected ? colors.inkInverse : colors.ink} style={{ fontWeight: '600' }}>
                  {s.label}
                </Text>
              </Pressable>
            );
          })}
        </Row>
        <Text variant="caption" tone="muted">
          {fromCardId === EXTERNAL_SOURCE
            ? "An account you haven't added: only this account's balance changes."
            : 'Taken out of that account, so both balances stay right.'}
        </Text>
      </View>
    </BottomSheet>
  );
}
