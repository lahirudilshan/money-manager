import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Pressable, SectionList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, Divider, Row, Segmented, Text } from '~/shared/components/ui';
import { CopyIconButton } from '~/shared/components/CopyButton';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { formatMoney } from '~/shared/lib/money';
import { formatPeriod, periodKey } from '~/features/budget/logic/planning';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { bankCheck, formatAccountNumber, ledgerStatement, type StatementLine } from '~/features/accounts/logic/ledgerStatement';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import {
  BalanceCheck,
  confirmUseBankBalance,
  MOVEMENT_LABEL,
  MovementRow,
  useLineInfo,
  type LineInfo,
} from '~/features/accounts/components/LedgerParts';
import { accountLabel } from '~/shared/data/banks';
import { AccountFormSheet } from '~/features/accounts/components/AccountFormSheet';
import { selectAccountLedgers, useAppActions, useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

type Filter = 'all' | 'in' | 'out';
type Section = { key: string; title: string; data: StatementLine[] };

/**
 * The account's statement, as simple as a banking app's: the balance on top,
 * then every entry newest first under its date — what it was, the amount, and
 * the balance after it. Month-by-month totals live on the account screen; this
 * page is only the list.
 */
export default function AccountLedgerScreen() {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const closeModal = useModalClose();
  const { id, leg: legParam } = useLocalSearchParams<{ id: string; leg?: string }>();
  const card = useAppSelector((s) => s.cards.find((c) => c.id === id));
  const homeCurrency = useAppSelector((s) => s.currency);
  const ledgers = useAppSelector(selectAccountLedgers);
  const [leg, setLeg] = useState<'home' | 'foreign'>(legParam === 'foreign' ? 'foreign' : 'home');
  const [filter, setFilter] = useState<Filter>('all');
  /** "Set balance" opens the account form over this statement, not on the Accounts tab. */
  const [editing, setEditing] = useState(false);
  const { setAccountBalance } = useAppActions();
  const checkpoints = useAppSelector((s) => s.history.checkpoints);

  const lineInfo = useLineInfo();
  const currentPeriod = periodKey(new Date());
  const foreignCurrency = card?.foreignCurrency?.trim().toUpperCase() || null;
  const hasForeignLeg = Boolean(card && foreignCurrency && ledgers.has(foreignLegId(card.id)));
  const activeLeg = hasForeignLeg ? leg : 'home';
  const currency =
    activeLeg === 'foreign' && foreignCurrency
      ? foreignCurrency
      : card
        ? accountCurrency(card, homeCurrency)
        : homeCurrency;

  const ledger = card ? ledgers.get(activeLeg === 'foreign' ? foreignLegId(card.id) : card.id) : undefined;
  const months = useMemo(() => {
    if (!card || !ledger) return [];
    return ledgerStatement(ledger, periodKey(new Date(card.createdAt)), currentPeriod);
  }, [card, ledger, currentPeriod]);

  /* This leg's balances: the bank's (to compare) and the user's (set or not). */
  const legCheckpoints = useMemo(
    () =>
      (checkpoints ?? []).filter(
        (cp) => card && cp.cardId === card.id && (activeLeg === 'foreign' ? cp.leg === 'foreign' : !cp.leg),
      ),
    [checkpoints, card, activeLeg],
  );
  const check = useMemo(() => (ledger ? bankCheck(ledger, legCheckpoints) : null), [ledger, legCheckpoints]);
  // Typed, or started from the bank's own figure (see buildLedgers).
  const balanceSet = legCheckpoints.some((cp) => cp.source === 'manual') || Boolean(ledger?.startedFromBank);

  /*
   * One section per day, newest first. A filter hides rows but never changes
   * a balance: each row keeps what the account really held after it.
   */
  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    for (const month of months) {
      for (const line of month.lines) {
        const amount = line.movement.amountMinor;
        if (filter === 'in' && amount <= 0) continue;
        if (filter === 'out' && amount >= 0) continue;
        const date = line.movement.date ? new Date(line.movement.date) : null;
        const key = date ? date.toDateString() : `month-${month.period}`;
        const title = !date
          ? formatPeriod(month.period)
          : sameDay(date, today)
            ? 'Today'
            : sameDay(date, yesterday)
              ? 'Yesterday'
              : date.toLocaleDateString(undefined, {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
                });
        const last = out[out.length - 1];
        if (last?.key === key) last.data.push(line);
        else out.push({ key, title, data: [line] });
      }
    }
    return out;
  }, [months, filter]);

  if (!card) {
    return (
      <BottomSheet visible asRoute onClose={closeModal} title="Statement" icon="list-outline" iconColor={colors.accent}>
        <Text variant="small" tone="secondary">
          This account no longer exists.
        </Text>
      </BottomSheet>
    );
  }

  const label = accountLabel(card);
  const number = activeLeg === 'foreign' ? card.foreignAccountNumber || card.accountNumber : card.accountNumber;
  const grouped = formatAccountNumber(number);
  const first = months[months.length - 1];
  const balance = months[0]?.closingMinor ?? 0;
  const money = (minor: number) => formatMoney(minor, { currency, showDecimals: true });

  const header = (
    <View style={{ paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.md, gap: space.lg }}>
      {hasForeignLeg && foreignCurrency ? (
        <Segmented
          options={[
            { key: 'home', label: accountCurrency(card, homeCurrency), icon: 'wallet-outline' },
            { key: 'foreign', label: foreignCurrency, icon: 'globe-outline' },
          ]}
          selectedKey={activeLeg}
          onSelect={(key) => setLeg(key as 'home' | 'foreign')}
        />
      ) : null}

      <View style={{ alignItems: 'center', gap: space.xs }}>
        <Text variant="caption" tone="secondary">
          Balance in Dayly
        </Text>
        <Text
          variant="display"
          color={balance < 0 ? colors.danger : colors.ink}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {money(balance)}
        </Text>
        {grouped && number ? (
          <Row gap={space.sm}>
            <Text variant="small" tone="secondary" style={{ fontVariant: ['tabular-nums'] }} selectable>
              {grouped}
            </Text>
            <CopyIconButton text={number.replace(/\s+/g, '')} label="Copy account number" />
          </Row>
        ) : null}
      </View>

      <BalanceCheck
        cardId={card.id}
        leg={activeLeg === 'foreign' ? 'foreign' : null}
        check={check}
        currency={currency}
        estimated={!balanceSet}
        onUseBank={(c) =>
          confirmUseBankBalance(c, currency, (ok) =>
            setAccountBalance(card.id, ok.bankMinor, activeLeg === 'foreign' ? 'foreign' : undefined, {
              at: ok.at,
              note: 'Matched to bank balance',
            }),
          )
        }
        onSetBalance={() => setEditing(true)}
      />

      <Row gap={space.sm} justify="center">
        {(
          [
            ['all', 'All'],
            ['in', 'Money in'],
            ['out', 'Money out'],
          ] as const
        ).map(([key, text]) => (
          <Chip key={key} label={text} selected={filter === key} onPress={() => setFilter(key)} />
        ))}
      </Row>
      <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>
        Tap a row to open it · hold to remove it
      </Text>
    </View>
  );

  return (
    <BottomSheet
      visible
      asRoute
      bare
      onClose={closeModal}
      eyebrow={label.primary}
      title="Statement"
      icon="list-outline"
      iconColor={colors.accent}
    >
      <SectionList<StatementLine, Section>
        style={{ flex: 1 }}
        sections={sections}
        keyExtractor={(line, index) => `${line.movement.period}-${line.movement.kind}-${line.movement.subcategoryId ?? ''}-${index}`}
        ListHeaderComponent={header}
        stickySectionHeadersEnabled
        renderSectionHeader={({ section }) => (
          <View
            style={{
              backgroundColor: colors.canvas,
              paddingHorizontal: space.lg,
              paddingTop: space.lg,
              paddingBottom: space.sm,
            }}
          >
            <Text variant="label" tone="muted">
              {section.title}
            </Text>
          </View>
        )}
        renderItem={({ item, index }) => (
          <View>
            {index > 0 ? <Divider style={{ marginLeft: space.lg + 36 + space.md }} /> : null}
            <MovementRow line={item} currency={currency} lineInfo={lineInfo} />
          </View>
        )}
        ListEmptyComponent={
          <Text variant="small" tone="secondary" style={{ textAlign: 'center', padding: space.lg }}>
            {filter === 'all' ? 'No entries yet.' : 'Nothing here.'}
          </Text>
        }
        ListFooterComponent={
          first && filter === 'all' ? (
            <View>
              <View style={{ backgroundColor: colors.surfaceSunken, paddingHorizontal: space.lg, paddingVertical: 6 }}>
                <Text variant="small" tone="secondary" style={{ fontWeight: '700' }}>
                  {formatPeriod(first.period)}
                </Text>
              </View>
              <Row justify="space-between" style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
                <Text variant="bodyStrong">Opening balance</Text>
                <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                  {money(first.openingMinor)}
                </Text>
              </Row>
            </View>
          ) : null
        }
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxl }}
      />
      {editing ? <AccountFormSheet editId={card.id} onClose={() => setEditing(false)} /> : null}
    </BottomSheet>
  );
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { colors, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{
        paddingHorizontal: space.md,
        paddingVertical: 7,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.hairline,
        backgroundColor: selected ? colors.accentSoft : colors.surface,
      }}
    >
      <Text variant="small" color={selected ? colors.accentInk : colors.inkSecondary} style={{ fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}
