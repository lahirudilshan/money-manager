import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { BottomSheet, Button, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import type { UnknownAccount } from '~/store/selectors';
import { rankBillLines } from '~/features/sms/logic/billLineSuggest';
import { readUnknownAccount, type AccountReading } from '~/features/sms/services/unknownAccountAi';

/** How many lines show before "Show all lines". */
const SUGGESTED = 3;

/**
 * An account the bank keeps texting about that is not in Dayly, explained:
 * the messages that named it, then the three things it can be —
 *
 *   - a BILL's account (the credit card being paid, the electricity account):
 *     link it to that line, and every later receipt/statement lands there;
 *   - one of the user's own accounts: add it;
 *   - someone else's: hide it.
 *
 * "Ask AI" pre-selects the answer for messages the parser was never taught.
 */
export function UnknownAccountSheet({
  account,
  onClose,
  onAddAccount,
}: {
  account: UnknownAccount | null;
  onClose: () => void;
  onAddAccount: (account: UnknownAccount) => void;
}) {
  const { colors, radius, space } = useTheme();
  const { linkAccountToBill, ignoreUnknownAccount } = useAppActions();
  const subcategories = useAppSelector((s) => s.subcategories);
  const categories = useAppSelector((s) => s.categories);

  const [chosen, setChosen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [ai, setAi] = useState<{ busy: boolean; reading?: AccountReading; error?: string }>({ busy: false });

  const ranked = useMemo(
    () => (account ? rankBillLines(account, subcategories, categories) : []),
    [account, subcategories, categories],
  );

  // Fresh state per account; pre-pick the guess only when it is a real one.
  useEffect(() => {
    setShowAll(false);
    setAi({ busy: false });
    setChosen(account?.bill && ranked[0]?.score ? ranked[0].id : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.tail]);

  if (!account) return null;

  const tail = account.tail.replace('…', '');
  const lineName = (id: string) => subcategories.find((s) => s.id === id)?.name ?? 'Bill';
  const visible = showAll ? ranked : ranked.slice(0, SUGGESTED);
  if (chosen && !visible.some((r) => r.id === chosen)) visible.push({ id: chosen, score: 0 });

  // What gets linked: the bill's own account numbers, or the raw fragment.
  const linkKeys = account.bill?.accounts.length
    ? account.bill.accounts
    : account.messages.map((m) => m.payeeAccount || m.account).filter(Boolean);
  const canLink = linkKeys.length > 0;

  const intro = account.bill
    ? account.bill.card
      ? `These are payment receipts for the card ending ${tail}. Link it to the bill you pay it from, and every payment to this card is ticked off there.`
      : `This looks like your ${account.bill.biller ?? 'bill'} account. Link it to the bill line, and its bills and payment receipts land there by themselves.`
    : `Your bank sent ${account.count} ${account.count === 1 ? 'message' : 'messages'} about this account. If it is yours, add it. If it is a bill you pay, link it. If it belongs to someone else, hide it.`;

  const askAi = async () => {
    setAi({ busy: true });
    const lines = ranked.map((r) => lineName(r.id));
    const result = await readUnknownAccount(
      account.messages.map((m) => m.raw),
      lines,
    );
    if (!result.ok) {
      setAi({ busy: false, error: result.error });
      return;
    }
    const reading = result.reading;
    setAi({ busy: false, reading });
    const match = reading.line ? subcategories.find((s) => s.name === reading.line) : undefined;
    if (match && (reading.kind === 'credit_card_bill' || reading.kind === 'utility_bill')) {
      setChosen(match.id);
      if (!ranked.slice(0, SUGGESTED).some((r) => r.id === match.id)) setShowAll(true);
    }
  };

  const hide = () =>
    Alert.alert(`Hide ••${tail}?`, 'Its messages stay where they are. This row just stops asking.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Hide',
        style: 'destructive',
        onPress: () => {
          ignoreUnknownAccount(account.tail);
          onClose();
        },
      },
    ]);

  return (
    <BottomSheet
      visible
      onClose={onClose}
      icon={account.bill ? (account.bill.card ? 'card-outline' : 'flash-outline') : 'card-outline'}
      eyebrow="Not in Dayly yet"
      title={account.bill?.card ? `Card ending ${tail}` : `Account ending ${tail}`}
      scroll
      footer={
        chosen && canLink ? (
          <GradientButton
            label={`Link to ${lineName(chosen)}`}
            icon="link"
            onPress={() => {
              linkAccountToBill(linkKeys, chosen);
              onClose();
            }}
          />
        ) : (
          <GradientButton label="Add as my account" icon="add" onPress={() => onAddAccount(account)} />
        )
      }
    >
      <Text variant="body" tone="secondary">
        {intro}
      </Text>

      {canLink ? (
        <View style={{ gap: space.sm }}>
          <Label>LINK TO A BILL</Label>
          {visible.map(({ id, score }) => {
            const on = chosen === id;
            return (
              <Pressable
                key={id}
                onPress={() => setChosen(on ? null : id)}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.sm,
                  padding: space.md,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: on ? colors.accent : colors.hairline,
                  backgroundColor: on ? colors.accentSoft : colors.surface,
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                <Ionicons
                  name={on ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={on ? colors.accent : colors.inkMuted}
                />
                <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                  {lineName(id)}
                </Text>
                {score > 0 && id === ranked[0]?.id ? (
                  <Text variant="caption" color={colors.accent}>
                    Best match
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
          {ranked.length > SUGGESTED ? (
            <Button
              variant="ghost"
              size="sm"
              label={showAll ? 'Show fewer' : `Show all ${ranked.length} lines`}
              onPress={() => setShowAll((v) => !v)}
            />
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>NOT SURE?</Label>
        {ai.reading ? (
          <Surface>
            <Row style={{ gap: space.sm, alignItems: 'flex-start' }}>
              <Ionicons name="sparkles" size={16} color={colors.accent} />
              <Text variant="small" tone="secondary" style={{ flex: 1 }}>
                {ai.reading.why ?? describeKind(ai.reading)}
              </Text>
            </Row>
          </Surface>
        ) : null}
        {ai.error ? (
          <Text variant="small" tone="secondary">
            {ai.error}
          </Text>
        ) : null}
        <Row style={{ gap: space.sm }}>
          <Button
            variant="secondary"
            size="sm"
            icon="sparkles-outline"
            label="Ask AI what this is"
            loading={ai.busy}
            onPress={() => void askAi()}
            style={{ flex: 1 }}
          />
          <Button variant="secondary" size="sm" icon="eye-off-outline" label="Not mine, hide" onPress={hide} style={{ flex: 1 }} />
        </Row>
        {account.bill ? (
          <Button variant="ghost" size="sm" label="It is my own account — add it" onPress={() => onAddAccount(account)} />
        ) : null}
      </View>

      <View style={{ gap: space.sm }}>
        <Label>{account.messages.length === 1 ? 'THE MESSAGE' : 'THE MESSAGES'}</Label>
        {account.messages.slice(0, 10).map((sms, index) => {
          const credit = sms.direction === 'credit';
          return (
            <Surface key={index}>
              <View style={{ gap: space.sm }}>
                <Row style={{ gap: space.sm, alignItems: 'center' }}>
                  <Ionicons
                    name={sms.kind === 'utility' ? 'document-text-outline' : credit ? 'arrow-down-circle' : 'arrow-up-circle'}
                    size={18}
                    color={credit ? colors.completed : colors.inkSecondary}
                  />
                  <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
                    {sms.kind === 'utility'
                      ? `${sms.merchant || 'Bill'} — due`
                      : sms.kind === 'bill_payment'
                        ? `${sms.merchant || 'Bill'} paid`
                        : sms.merchant || (credit ? 'Money in' : 'Money out')}
                  </Text>
                  <Text
                    variant="figure"
                    color={credit ? colors.completed : colors.ink}
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {`${sms.kind === 'utility' ? '' : credit ? '+' : '−'}${formatMoney(sms.amountMinor, sms.currency ? { currency: sms.currency } : undefined)}`}
                  </Text>
                </Row>
                {sms.date ? (
                  <Text variant="caption" tone="muted">
                    {[sms.date, sms.time].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
                <Text variant="small" tone="secondary" numberOfLines={6}>
                  {sms.raw}
                </Text>
              </View>
            </Surface>
          );
        })}
      </View>
    </BottomSheet>
  );
}

function describeKind(reading: AccountReading): string {
  switch (reading.kind) {
    case 'credit_card_bill':
      return `Looks like a credit card${reading.biller ? ` (${reading.biller})` : ''} you pay off.`;
    case 'utility_bill':
      return `Looks like a ${reading.biller ?? 'utility'} bill account.`;
    case 'my_bank_account':
      return 'Looks like one of your own bank accounts — add it.';
    case 'someone_else':
      return 'Looks like someone else’s account — safe to hide.';
    default:
      return 'The messages do not say clearly what this is.';
  }
}
