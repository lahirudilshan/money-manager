import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { smsInboxRepo } from '~/db/repositories';
import { bankGapsFor } from '~/features/accounts/logic/bankGaps';
import type { GapExplanation } from '~/features/accounts/logic/bankReconcile';
import { repeatingGaps } from '~/features/accounts/logic/repeatingGaps';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { parseSms } from '~/features/sms/logic/smsParser';
import { fingerprintMessage } from '~/features/sms/logic/smsInbox';
import { Label, Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { selectAccountLedgers, useAppStore } from '~/store/useAppStore';

/** How far back the list looks. Older gaps are history the user has lived with. */
const RECENT_DAYS = 90;
const SHOW = 6;
/** Banks' unannounced charges are small; a repeated 4,000 is a payment, not a fee. */
const MAX_CHARGE_MINOR = 100_000;

const dayTime = (d: Date) =>
  d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * WHERE the books and the bank part ways, for one account leg.
 *
 * The balance check above says "the bank shows 5,000 less"; this says when:
 * between two of the bank's own alerts, with the message that explains it
 * when the app holds one (a transfer the user dismissed, one still waiting),
 * and one tap to fix it — review that message, or add what is missing.
 */
export function BankGaps({
  cardId,
  foreign = false,
  currency,
  onRecordMoveIn,
}: {
  cardId: string;
  foreign?: boolean;
  currency: string;
  /**
   * Money that ARRIVED unrecorded is usually a move from another account (the
   * month's funding), not income — so it opens Move money, not a new entry.
   */
  onRecordMoveIn?: (amountMinor: number, at: Date) => void;
}) {
  const { colors, space } = useTheme();
  const router = useRouter();
  const state = useAppStore();
  const [showAll, setShowAll] = useState(false);
  const legId = foreign ? foreignLegId(cardId) : cardId;

  const result = useMemo(() => {
    const ledger = selectAccountLedgers(state).get(legId);
    return bankGapsFor({
      legId,
      ledger,
      checkpoints: state.history?.checkpoints ?? [],
      accounts: state.cards,
      messages: smsInboxRepo.everyMessageWithStatus(),
      parse: parseSms,
    });
  }, [state, legId]);

  const since = Date.now() - RECENT_DAYS * 86_400_000;
  /*
   * A charge the bank takes every month without a message: one row and one
   * tap for all of them, instead of the same 25 listed month after month.
   * Money OUT only, and only into a line that is clearly bank charges.
   */
  const chargeLine = state.subcategories.find((l) => l.type !== 'income' && /bank\s*charge|bank\s*fee/i.test(l.name)) ?? null;
  const repeating = foreign || !chargeLine ? [] : repeatingGaps(result.explained).filter((r) => r.amountMinor < 0 && -r.amountMinor <= MAX_CHARGE_MINOR);
  const inPattern = new Set(repeating.flatMap((r) => r.gaps));
  const recent = result.explained
    .filter((e) => e.gap.to.getTime() >= since && !inPattern.has(e))
    .sort((a, b) => b.gap.to.getTime() - a.gap.to.getTime());
  if (recent.length === 0 && repeating.length === 0) return null;
  const shown = showAll ? recent : recent.slice(0, SHOW);

  const review = (entry: GapExplanation) => {
    const message = entry.conversion ?? entry.messages[0];
    if (!message) return;
    smsInboxRepo.reopen(message.fingerprint || fingerprintMessage(message.raw));
    state.loadSmsDrafts();
    const draft = useAppStore.getState().smsDrafts.find((d) => d.parsed.raw === message.raw);
    if (draft) router.push(`/sms/${draft.id}`);
  };

  const addAll = (gaps: GapExplanation[]) => {
    if (!chargeLine) return;
    for (const entry of gaps) {
      state.addTransaction({
        subcategoryId: chargeLine.id,
        name: 'Bank charge (no SMS)',
        amountMinor: Math.abs(entry.gap.gapMinor),
        date: entry.gap.to,
        cardId,
        note: 'Per bank balance — the bank sent no message',
        keepOthers: true,
      });
    }
  };

  const add = (entry: GapExplanation) => {
    const out = entry.gap.gapMinor < 0;
    router.push({
      pathname: '/transaction/new',
      params: {
        amount: String(Math.abs(entry.gap.gapMinor)),
        date: String(entry.gap.to.getTime()),
        cardId,
        direction: out ? 'out' : 'in',
        note: entry.gap.note ? `Per bank, near "${entry.gap.note}"` : 'Per bank balance',
      },
    });
  };

  return (
    <View style={{ gap: space.sm }}>
      <Label>WHERE IT DIFFERS FROM THE BANK</Label>
      <Surface style={{ gap: space.md }}>
        <Text variant="caption" tone="secondary">
          Between two of the bank's own alerts, its balance moved by a different amount than what's recorded here.
          Usually a payment that was never logged.
        </Text>
        {repeating.map((r) => (
          <Row key={`repeat-${r.amountMinor}`} gap={space.sm} align="center">
            <Ionicons name="repeat-outline" size={20} color={colors.danger} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="bodyStrong" color={colors.danger}>
                {formatMoney(Math.abs(r.amountMinor), { currency, showDecimals: true })} every month, no message
              </Text>
              <Text variant="caption" tone="secondary">
                {`${r.gaps.map((g) => g.gap.to.toLocaleDateString('en-GB', { month: 'short' })).join(', ')} — likely a bank charge. Records ${r.gaps.length} under ${chargeLine!.name}.`}
              </Text>
            </View>
            <Pressable onPress={() => addAll(r.gaps)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Add all ${r.gaps.length} as bank charges`}>
              <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                Add all
              </Text>
            </Pressable>
          </Row>
        ))}
        {shown.map((entry) => {
          const out = entry.gap.gapMinor < 0;
          const explained = entry.messages.length > 0;
          const status = entry.messages.map((m) => m.status);
 const conversionWhy = entry.conversion
            ? `Likely the rupees from the ${entry.conversion.label} on ${entry.conversion.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} — ${entry.conversion.status === 'dismissed' ? 'you dismissed that message' : 'that message is waiting'}. Review it and record what arrived.`
            : null;
          const why = conversionWhy
            ? conversionWhy
            : explained
            ? `${status.includes('dismissed') ? 'You dismissed' : status.includes('pending') ? 'Still waiting in Smart Detect:' : 'Message:'} ${entry.messages.map((m) => m.label).join(' + ')}`
            : entry.gap.note
              ? `Near the bank's "${entry.gap.note}" alert`
              : 'No message for it reached the app';
          const canReview = Boolean(entry.conversion) || (explained && (status.includes('dismissed') || status.includes('pending')));
          return (
            <Row key={`${entry.gap.from.getTime()}-${entry.gap.to.getTime()}`} gap={space.sm} align="center">
              <Ionicons
                name={out ? 'arrow-up-circle-outline' : 'arrow-down-circle-outline'}
                size={20}
                color={out ? colors.danger : colors.completed}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodyStrong" color={out ? colors.danger : colors.completed}>
                  {out ? '' : '+'}
                  {formatMoney(Math.abs(entry.gap.gapMinor), { currency, showDecimals: true })}{' '}
                  {out ? 'out' : 'in'}, not recorded
                </Text>
                <Text variant="caption" tone="muted">
                  {dayTime(entry.gap.from)} – {dayTime(entry.gap.to)}
                </Text>
                <Text variant="caption" tone="secondary">
                  {why}
                </Text>
              </View>
              {canReview ? (
                <Pressable onPress={() => review(entry)} hitSlop={8} accessibilityRole="button">
                  <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                    Review
                  </Text>
                </Pressable>
              ) : !foreign && entry.gap.gapMinor > 0 && onRecordMoveIn ? (
                <Pressable
                  onPress={() => onRecordMoveIn(entry.gap.gapMinor, entry.gap.to)}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                    Record
                  </Text>
                </Pressable>
              ) : !foreign ? (
                <Pressable onPress={() => add(entry)} hitSlop={8} accessibilityRole="button">
                  <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
                    Add
                  </Text>
                </Pressable>
              ) : null}
            </Row>
          );
        })}
        {recent.length > SHOW ? (
          <Pressable onPress={() => setShowAll((v) => !v)} accessibilityRole="button">
            <Text variant="caption" color={colors.accent} style={{ fontWeight: '700' }}>
              {showAll ? 'Show fewer' : `Show all ${recent.length}`}
            </Text>
          </Pressable>
        ) : null}
      </Surface>
    </View>
  );
}
