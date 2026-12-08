import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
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
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import type { UnknownAccount } from '~/store/selectors';
import type { ParsedSms } from '~/features/sms/logic/smsParser';
import { accountFragmentOf } from '~/features/sms/logic/accountMasks';
import { rankBillLines } from '~/features/sms/logic/billLineSuggest';
import { readUnknownAccount, type AccountReading } from '~/features/sms/services/unknownAccountAi';
import { BillAccountFields } from '~/features/bills/components/BillAccountFields';
import { suggestNickname } from '~/features/bills/logic/billAccounts';
import { defaultHouseId } from '~/features/budget/logic/houses';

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
  account: open,
  onClose,
  onDismiss,
  onAddAccount,
}: {
  account: UnknownAccount | null;
  onClose: () => void;
  /** Fires once the sheet has animated away — where the next sheet opens from. */
  onDismiss?: () => void;
  onAddAccount: (account: UnknownAccount) => void;
}) {
  /*
   * The sheet stays mounted with the last account while it animates out, so
   * `onDismiss` fires and the caller can present the add-account form next
   * (iOS refuses a second sheet while this one is still dismissing).
   */
  const last = useRef<UnknownAccount | null>(null);
  if (open) last.current = open;
  const account = open ?? last.current;
  const { colors, radius, space } = useTheme();
  const { linkAccountToBill, ignoreUnknownAccount, saveBillAccount } = useAppActions();
  const subcategories = useAppSelector((s) => s.subcategories);
  const categories = useAppSelector((s) => s.categories);
  const houses = useAppSelector((s) => s.houses);

  const [what, setWhat] = useState<What | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showMessages, setShowMessages] = useState(false);
  const [houseId, setHouseId] = useState<string | null>(null);
  // null = follow the suggestion as the user picks; a string = what they typed.
  const [typedNickname, setTypedNickname] = useState<string | null>(null);
  const [ai, setAi] = useState<{
    busy: boolean;
    reading?: AccountReading;
    error?: string;
  }>({ busy: false });

  const ranked = useMemo(
    () => (account ? rankBillLines(account, subcategories, categories) : []),
    [account, subcategories, categories],
  );

  // Fresh state per account; pre-pick the guess only when it is a real one.
  useEffect(() => {
    setShowAll(false);
    setShowMessages(false);
    setAi({ busy: false });
    setWhat(account?.bill ? 'bill' : null);
    const line = account?.bill && ranked[0]?.score ? ranked[0].id : null;
    setChosen(line);
    const lineRow = subcategories.find((s) => s.id === line);
    setHouseId(account?.bill && !account.bill.card ? defaultHouseId(houses, lineRow?.houseId ?? null) : null);
    setTypedNickname(null);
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
  const isCard = account.bill?.card === true;
  const biller = account.bill?.biller ?? null;

  const latest = account.messages[0] ?? null;
  // The number in full, as the messages print it — a bill's own account
  // number first (the electricity account), else the fragment the bank sent.
  const number = account.bill?.accounts[0] || (latest ? fullAccountOf(latest, tail) : `••${tail}`);
  const older = account.messages.slice(1);

  const houseName = houses.find((h) => h.id === houseId)?.name ?? null;
  const suggestedName =
    suggestNickname({
      houseName,
      lineName: chosen ? lineName(chosen) : null,
      biller,
    }) ?? `${biller ?? (isCard ? 'Card' : 'Bill')} ${number}`;
  const nickname = typedNickname ?? suggestedName;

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
    if (reading.kind === 'my_bank_account') setWhat('mine');
    else if (reading.kind === 'someone_else') setWhat('other');
    else if (reading.kind === 'credit_card_bill' || reading.kind === 'utility_bill') setWhat('bill');
    const match = reading.line ? subcategories.find((s) => s.name === reading.line) : undefined;
    if (match && (reading.kind === 'credit_card_bill' || reading.kind === 'utility_bill')) {
      setChosen(match.id);
      if (!ranked.slice(0, SUGGESTED).some((r) => r.id === match.id)) setShowAll(true);
    }
  };

  const saveBill = () => {
    if (!chosen) return;
    linkAccountToBill(linkKeys, chosen);
    for (const number of linkKeys) {
      saveBillAccount({
        accountNumber: number,
        biller,
        nickname: nickname.trim() || suggestedName,
        houseId: isCard ? null : houseId,
      });
    }
    onClose();
  };

  const footer =
    what === 'bill' ? (
      <GradientButton
        label={chosen ? 'Save' : 'Pick the bill it pays'}
        icon="checkmark"
        disabled={!chosen || !canLink}
        onPress={saveBill}
      />
    ) : what === 'mine' ? (
      <GradientButton label="Add as my account" icon="add" onPress={() => onAddAccount(account)} />
    ) : what === 'other' ? (
      <GradientButton
        label={`Hide ${number}`}
        icon="eye-off-outline"
        onPress={() => {
          ignoreUnknownAccount(account.tail);
          onClose();
        }}
      />
    ) : undefined;

  const choices: {
    key: What;
    icon: keyof typeof Ionicons.glyphMap;
    title: string;
    hint: string;
  }[] = [
    {
      key: 'bill',
      icon: isCard ? 'card-outline' : 'flash-outline',
      title: isCard ? 'A card I pay off' : 'A bill I pay',
      hint: isCard ? 'Payments to it tick off its bill' : 'Electricity, water, phone — for any house',
    },
    {
      key: 'mine',
      icon: 'wallet-outline',
      title: 'My own bank account',
      hint: 'Money I move in and out',
    },
    {
      key: 'other',
      icon: 'eye-off-outline',
      title: 'Someone else’s',
      hint: 'Stop asking about it',
    },
  ];

  return (
    <BottomSheet
      visible={open !== null}
      onClose={onClose}
      onDismiss={onDismiss}
      icon={account.bill ? (isCard ? 'card-outline' : 'flash-outline') : 'card-outline'}
      eyebrow="Smart Detect found"
      title={account.bill ? `${isCard ? 'Card' : (biller ?? 'Bill')} ${number}` : `Account ${number}`}
      scroll
      footer={footer}
    >
      {latest ? (
        <>
          {/* 0 — the message itself, whole, first: the user recognises the text
          faster than any summary of it. The account number is highlighted. */}
          <View style={{ gap: space.sm }}>
            <Label>{account.count === 1 ? 'THE MESSAGE' : `LATEST OF ${account.count} MESSAGES`}</Label>
            <Surface>
              <View style={{ gap: space.sm }}>
                {latest.date ? (
                  <Text variant="caption" tone="muted">
                    {[latest.date, latest.time].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
                <Highlighted text={latest.raw} marks={marksFor(latest, tail, number)} color={colors.accentInk} />
              </View>
            </Surface>
          </View>

          {/* What Dayly read from it, in plain words. */}
          <View style={{ gap: space.sm }}>
            <Label>WHAT DAYLY READ</Label>
            <Surface padded={false}>
              {readOut(latest, number, biller).map((row, index) => (
                <React.Fragment key={row.label}>
                  {index > 0 ? <Divider /> : null}
                  <DetailRow label={row.label} value={row.value} muted={row.muted} />
                </React.Fragment>
              ))}
            </Surface>
            <Text variant="small" tone="secondary">
              {`Dayly does not know ${number} yet. Tell it once and it remembers for every message.`}
            </Text>
          </View>
        </>
      ) : null}

      {/* 1 — what it is. Three plain answers instead of buttons scattered
          down the sheet. */}
      <View style={{ gap: space.sm }}>
        <Row justify="space-between" align="center">
          <Label>WHAT IS {number}?</Label>
          <Pressable onPress={() => void askAi()} disabled={ai.busy} hitSlop={8} accessibilityRole="button">
            <Row gap={4} align="center">
              <Ionicons name="sparkles-outline" size={13} color={colors.accent} />
              <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                {ai.busy ? 'Asking…' : 'Not sure? Ask AI'}
              </Text>
            </Row>
          </Pressable>
        </Row>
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
        {choices.map((choice) => {
          const on = what === choice.key;
          return (
            <Pressable
              key={choice.key}
              onPress={() => setWhat(choice.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                padding: space.md,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: on ? colors.accent : colors.hairline,
                backgroundColor: on ? colors.accentSoft : colors.surface,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Ionicons name={choice.icon} size={20} color={on ? colors.accentInk : colors.inkSecondary} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{choice.title}</Text>
                <Text variant="caption" tone="muted">
                  {choice.hint}
                </Text>
              </View>
              <Ionicons
                name={on ? 'radio-button-on' : 'radio-button-off'}
                size={18}
                color={on ? colors.accent : colors.inkMuted}
              />
            </Pressable>
          );
        })}
      </View>

      {/* 2 — for a bill: which line pays it, which house, and its name. */}
      {what === 'bill' && canLink ? (
        <View style={{ gap: space.sm }}>
          <Label>WHICH BILL DOES IT PAY?</Label>
          {visible.map(({ id, score }) => {
            const on = chosen === id;
            return (
              <Pressable
                key={id}
                onPress={() => {
                  setChosen(on ? null : id);
                  if (!on && !isCard) {
                    const line = subcategories.find((s) => s.id === id);
                    if (line?.houseId) setHouseId(line.houseId);
                  }
                }}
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

      {what === 'bill' && canLink && !isCard ? (
        <BillAccountFields
          houseId={houseId}
          onHouse={setHouseId}
          nickname={nickname}
          onNickname={setTypedNickname}
          nicknamePlaceholder={suggestedName}
        />
      ) : null}

      {/* The older messages, folded away: the latest one is already shown. */}
      {older.length ? (
        <View style={{ gap: space.sm }}>
          <Pressable onPress={() => setShowMessages((v) => !v)} hitSlop={8} accessibilityRole="button">
            <Row gap={4} align="center">
              <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                {showMessages
                  ? 'Hide the messages'
                  : `See ${older.length === 1 ? 'the other message' : `the other ${older.length} messages`}`}
              </Text>
              <Ionicons name={showMessages ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
            </Row>
          </Pressable>
          {showMessages
            ? older.slice(0, 10).map((sms, index) => {
                const credit = sms.direction === 'credit';
                return (
                  <Surface key={index}>
                    <View style={{ gap: space.sm }}>
                      <Row style={{ gap: space.sm, alignItems: 'center' }}>
                        <Ionicons
                          name={
                            sms.kind === 'utility'
                              ? 'document-text-outline'
                              : credit
                                ? 'arrow-down-circle'
                                : 'arrow-up-circle'
                          }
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
              })
            : null}
        </View>
      ) : null}
    </BottomSheet>
  );
}

type What = 'bill' | 'mine' | 'other';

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

/**
 * The plain-words read-out of one message: what happened, how much, which
 * account, who, when, and the balance after — only the rows the message has.
 */
function readOut(
  sms: ParsedSms,
  number: string,
  biller: string | null,
): { label: string; value: string; muted?: boolean }[] {
  const credit = sms.direction === 'credit';
  const happened =
    sms.kind === 'utility'
      ? 'A bill is due'
      : sms.kind === 'bill_payment'
        ? 'A bill was paid'
        : credit
          ? 'Money came in'
          : 'Money went out';
  const money = (minor: number, currency: string | null) => formatMoney(minor, currency ? { currency } : undefined);
  const rows: { label: string; value: string; muted?: boolean }[] = [
    { label: 'What happened', value: happened },
    {
      label: 'Amount',
      value: `${sms.kind === 'utility' ? '' : credit ? '+' : '−'}${money(sms.amountMinor, sms.currency)}`,
    },
    { label: 'Unknown account', value: number },
  ];
  const who = sms.merchant || biller;
  rows.push(
    who
      ? {
          label: credit ? 'From' : sms.kind === 'utility' ? 'Biller' : 'To',
          value: who,
        }
      : { label: credit ? 'From' : 'To', value: 'Not set', muted: true },
  );
  if (sms.date)
    rows.push({
      label: 'When',
      value: [sms.date, sms.time].filter(Boolean).join(' · '),
    });
  if (sms.balance)
    rows.push({
      label: 'Balance after',
      value: money(sms.balance.amountMinor, sms.balance.currency),
    });
  return rows;
}

/** The strings to highlight in the raw text: the account fragments it named. */
function marksFor(sms: ParsedSms, tail: string, number: string): string[] {
  return [number, sms.payeeAccount, sms.account, tail].filter((m): m is string => !!m && m.length >= 2);
}

/** The message text with every account fragment in bold accent ink. */
function Highlighted({ text, marks, color }: { text: string; marks: string[]; color: string }) {
  // Longest first, so "13802XXXXX40" wins over its "40".
  const sorted = [...new Set(marks)].sort((a, b) => b.length - a.length);
  const escaped = sorted.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = escaped.length ? text.split(new RegExp(`(${escaped.join('|')})`, 'g')) : [text];
  return (
    <Text variant="body" selectable>
      {parts.map((part, index) =>
        sorted.includes(part) ? (
          <Text key={index} variant="bodyStrong" color={color}>
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

/**
 * The unknown account exactly as the message wrote it — "13802XXXXX40",
 * "376657*****3055" — or its tail when the text has no fuller form.
 */
function fullAccountOf(sms: ParsedSms, tail: string): string {
  const fragment = accountFragmentOf(sms).trim();
  return fragment && fragment.replace(/\D/g, '').endsWith(tail) ? fragment : `••${tail}`;
}
