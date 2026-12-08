import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';
import { EditTransactionSheet } from '~/features/transactions/components/EditTransactionSheet';
import { useAppStore } from '~/store/useAppStore';
import { BottomSheet, Button, DetailRow, Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { CopyPillButton } from '~/shared/components/CopyButton';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { formatMoney } from '~/shared/lib/money';
import { accountLabel } from '~/shared/data/banks';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { smsFromNote } from '~/features/accounts/logic/transactionSms';
import { readableOn, washFor } from '~/shared/theme';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * One payment, in full — and everything you can do with it: Edit (amount,
 * date, category, account, split), Add again, Delete, or see every payment
 * like it in Activity.
 *
 * One payment, in full: how much and which way, what it was filed under,
 * which account it moved through, when — and the bank's own SMS it came from,
 * word for word, when there was one. Opened from any statement row.
 */
export default function TransactionDetailScreen() {
  const { colors, space, mode } = useTheme();
  const closeModal = useModalClose();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const txn = useAppSelector((s) => s.history?.transactions.find((t) => t.id === id));
  const line = useAppSelector((s) =>
    txn ? (s.history?.lines ?? s.subcategories).find((l) => l.id === txn.subcategoryId) : undefined,
  );
  const category = useAppSelector((s) =>
    line ? (s.history?.categories ?? s.categories).find((c) => c.id === line.categoryId) : undefined,
  );
  const card = useAppSelector((s) => {
    const cardId = txn?.cardId ?? line?.cardId ?? category?.cardId;
    return cardId ? s.cards.find((c) => c.id === cardId) : undefined;
  });
  const homeCurrency = useAppSelector((s) => s.currency);
  const [editing, setEditing] = useState(false);

  if (!txn) {
    return (
      <BottomSheet visible asRoute onClose={closeModal} title="Transaction" icon="receipt-outline" iconColor={colors.accent}>
        <Text variant="small" tone="secondary">
          This transaction no longer exists.
        </Text>
      </BottomSheet>
    );
  }

  const sms = smsFromNote(txn.note);
  const income = line?.type === 'income';
  // Money in: received on an income line, or a refund on a spending line.
  const incoming = income ? txn.amountMinor > 0 : txn.amountMinor < 0;
  const currency =
    txn.cardLeg === 'foreign' && txn.foreignCurrency
      ? txn.foreignCurrency
      : card
        ? accountCurrency(card, homeCurrency)
        : homeCurrency;
  const shownMinor =
    txn.cardLeg === 'foreign' && txn.foreignAmountMinor != null ? txn.foreignAmountMinor : txn.amountMinor;
  const when = new Date(txn.date);
  const midnight = when.getHours() === 0 && when.getMinutes() === 0;
  const userNote = txn.note && !sms ? txn.note : null;
  const lineColor = line?.color ?? colors.accent;
  const wash = washFor(lineColor, mode);

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={closeModal}
      eyebrow={income ? (incoming ? 'Income' : 'Income taken back') : incoming ? 'Refund' : line?.paysCardId ? 'Card payment' : 'Expense'}
      title={txn.name}
      wrapTitle
      icon={(line?.icon as never) ?? 'receipt-outline'}
      iconColor={lineColor}
    >
      {/* What you can do with it — first, so it never hides below the SMS. */}
      <Row gap={space.sm}>
        <Action icon="create-outline" label="Edit" onPress={() => setEditing(true)} />
        <Action
          icon="copy-outline"
          label="Add again"
          onPress={() =>
            router.push({
              pathname: '/transaction/new',
              params: {
                amount: String(Math.abs(txn.amountMinor)),
                subcategoryId: txn.subcategoryId,
                direction: incoming ? 'in' : 'out',
                ...(txn.cardId ? { cardId: txn.cardId } : {}),
              },
            })
          }
        />
        <Action
          icon="trash-outline"
          label="Delete"
          danger
          onPress={() =>
            Alert.alert(`Delete “${txn.name}”?`, 'It comes off its bill and its account. You can undo right after.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  useAppStore.getState().deleteTransaction(txn.id);
                  closeModal();
                },
              },
            ])
          }
        />
      </Row>

      {/* How much, which way, when. */}
      <Surface style={{ alignItems: 'center', gap: space.xs, paddingVertical: space.xl }}>
        <Text
          variant="display"
          color={incoming ? colors.completed : colors.danger}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {`${incoming ? '+' : ''}${formatMoney(Math.abs(shownMinor), { currency, showDecimals: true })}`}
        </Text>
        <Text variant="small" tone="secondary">
          {when.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          {midnight ? '' : ` · ${when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}
        </Text>
      </Surface>

      <View style={{ gap: space.sm }}>
        <Label>DETAILS</Label>
        <Surface padded={false}>
          {line ? (
            <View>
              <Row
                justify="space-between"
                style={{ paddingHorizontal: space.lg, paddingVertical: 6, minHeight: 40 }}
              >
                <Text variant="small" tone="muted">
                  Filed under
                </Text>
                <Row gap={6}>
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: wash,
                    }}
                  >
                    <Ionicons name={(line.icon as never) ?? 'pricetag-outline'} size={12} color={readableOn(lineColor, wash, 3)} />
                  </View>
                  <Text variant="small" style={{ fontWeight: '600' }}>
                    {category && category.name !== line.name ? `${line.name} · ${category.name}` : line.name}
                  </Text>
                </Row>
              </Row>
              <Divider style={{ marginHorizontal: space.lg }} />
            </View>
          ) : null}
          {sms?.merchant && sms.merchant !== txn.name ? (
            <>
              <DetailRow dense label="Merchant" value={sms.merchant} />
              <Divider style={{ marginHorizontal: space.lg }} />
            </>
          ) : null}
          <DetailRow dense label="Account" value={card ? accountLabel(card).primary : 'Not set'} muted={!card} />
          {userNote ? (
            <>
              <Divider style={{ marginHorizontal: space.lg }} />
              <DetailRow dense label="Note" value={userNote} />
            </>
          ) : null}
        </Surface>
      </View>

      {txn.imageUri ? (
        <View style={{ gap: space.sm }}>
          <Label>RECEIPT</Label>
          <Image source={{ uri: txn.imageUri }} style={{ width: '100%', height: 220, borderRadius: 12 }} resizeMode="cover" />
        </View>
      ) : null}

      {/* The bank's own words — the source of this entry. */}
      {sms ? (
        <View style={{ gap: space.sm }}>
          <Row justify="space-between">
            <Label>BANK SMS</Label>
            <CopyPillButton text={sms.raw} label="Copy" accessibilityLabel="Copy the bank SMS" />
          </Row>
          <Surface style={{ backgroundColor: colors.surfaceSunken }}>
            <Row gap={space.sm} align="flex-start">
              <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.inkSecondary} style={{ marginTop: 2 }} />
              <Text variant="small" selectable style={{ flex: 1, lineHeight: 20 }}>
                {sms.raw}
              </Text>
            </Row>
          </Surface>
        </View>
      ) : (
        <Text variant="caption" tone="secondary">
          Added by hand — no bank SMS behind this entry.
        </Text>
      )}

      {line ? (
        <View style={{ gap: space.sm }}>
          <Button
            label={`Every payment on ${line.name}`}
            icon="list-outline"
            variant="secondary"
            onPress={() => {
              closeModal();
              router.navigate({ pathname: '/transactions', params: { lines: line.id, range: 'last3Months' } });
            }}
          />
          <Button label={`Open ${line.name}`} icon="open-outline" variant="ghost" onPress={() => router.push(`/subcategory/${line.id}`)} />
        </View>
      ) : null}

      {editing ? (
        <EditTransactionSheet
          txn={txn}
          onClose={() => setEditing(false)}
          onSave={({ splits, fuel, ...patch }) => {
            const store = useAppStore.getState();
            store.updateTransaction(txn.id, patch);
            if (splits) store.setTransactionSplits(txn.id, splits);
            if (fuel) store.setTransactionFuel(txn.id, fuel);
            setEditing(false);
          }}
          onDelete={() => {
            setEditing(false);
            Alert.alert(`Delete “${txn.name}”?`, 'It comes off its bill and its account. You can undo right after.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  useAppStore.getState().deleteTransaction(txn.id);
                  closeModal();
                },
              },
            ]);
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

function Action({
  icon,
  label,
  onPress,
  danger = false,
}: {
  icon: 'create-outline' | 'copy-outline' | 'trash-outline';
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const { colors, radius, space } = useTheme();
  const ink = danger ? colors.danger : colors.accentInk;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        alignItems: 'center',
        gap: 4,
        paddingVertical: space.md,
        borderRadius: radius.md,
        backgroundColor: danger ? colors.dangerSoft : colors.accentSoft,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon} size={20} color={ink} />
      <Text variant="small" color={ink} style={{ fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}
