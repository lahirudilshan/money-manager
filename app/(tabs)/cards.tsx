import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, useScrollToTop } from 'expo-router';
import React, { useMemo, useState, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { BankCardTile } from '~/features/accounts/components/BankCardTile';
import { isWallet } from '~/features/accounts/logic/wallets';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { Field, PillSelect } from '~/shared/components/forms';

import { AccountFormSheet } from '~/features/accounts/components/AccountFormSheet';
import { MoveMoneyActions } from '~/features/accounts/components/MoveMoneyActions';
import { TransferSheet, type MoveRoute } from '~/features/accounts/components/TransferSheet';
import { AppHeader, BottomSheet, Button, Divider, Empty, FundingBar, GradientButton, Label, ListRow, Row, Segmented, Surface, Text } from '~/shared/components/ui';
import { useTabBarClearance } from '~/shared/components/TabBar';
import { ArrangeList, ArrangeToggle, useArrangeMode } from '~/shared/components/ArrangeList';
import { formatMoney, parseAmount, toMajor } from '~/shared/lib/money';
import { formatAccountNumber } from '~/features/accounts/logic/ledgerStatement';
import { accountsSummary } from '~/features/accounts/logic/accountsSummary';
import { AccountsSummaryCard } from '~/features/accounts/components/AccountsSummaryCard';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import { formatExpiryInput } from '~/features/accounts/logic/cardExpiry';
import { openCardSecrets } from '~/features/accounts/components/useCardSecrets';
import { confirmWithBiometrics } from '~/shared/lib/biometrics';
import { accountTailSeen, validateAccountNumber } from '~/features/accounts/logic/dualCurrency';
import { resolveCardId } from '~/features/budget/logic/planning';
import { groupAccounts, isPaired } from '~/features/accounts/logic/accountGroups';
import { foreignLegId } from '~/features/accounts/logic/accountLedger';
import { accountLabel, BANKS, resolveBrand } from '~/shared/data/banks';
import { useBrand } from '~/shared/hooks/useBrand';
import {
  selectAccountLedgers,
  selectCardViews,
  useAppStore,
  type CardView,
} from '../../src/store/useAppStore';
import type { Card } from '../../src/db/schema';
import { smsLogRepo } from '../../src/db/repositories';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Accounts & Cards.
 *
 * A fixed header sits above a scrolling body. **Cards** (payment cards) show as
 * branded faces — tap for number/CVV/expiry. **Accounts** show where money sits
 * — tap for account number, branch, code, and the categories that draw on it.
 * Adding starts by choosing card vs. account, then a bank, then only the fields
 * that entry type needs (no opening balance).
 */
export default function CardsScreen() {
  const tabScrollRef = useRef<ScrollView>(null);
  // Tapping this tab again while on it scrolls back to the top.
  useScrollToTop(tabScrollRef);
  const { colors, space, radius } = useTheme();
  const tabClearance = useTabBarClearance();
  const [arranging, startArranging, stopArranging] = useArrangeMode();
  const router = useRouter();
  const state = useAppStore();
  const homeCurrency = state.currency;
  const { width: screenWidth } = useWindowDimensions();

  const views = useMemo(() => selectCardViews(state), [state]);
  const cardEntries = state.cards.filter((c) => c.isCard);
  // Compact: about two thirds of the screen, so the next card peeks in.
  const cardTileWidth = Math.min(250, Math.max(200, (screenWidth - space.lg * 2) * 0.72));
  const accountViews = views.filter((v) => !v.card.isCard && !isWallet(v.card));
  // Cash in hand, listed apart from the banks — see accounts/logic/wallets.
  const walletViews = views.filter((v) => isWallet(v.card));
  /*
   * The two halves of one bank relationship, drawn together.
   *
   * Grouped on the VIEW rather than the raw card so each row keeps the balance
   * and funding figures it already computed — this only decides adjacency.
   */
  const accountGroups = useMemo(
    () =>
      groupAccounts(
        accountViews.map((view) => ({
          id: view.card.id,
          bankId: view.card.bankId,
          accountNumber: view.card.accountNumber,
          last4: view.card.last4,
          card: view.card,
          view,
        })),
      ).map((group) => ({ key: group.key, cards: group.cards })),
    [accountViews],
  );

  /*
   * `edit=<id>` opens this screen straight into that entry's form.
   *
   * Other screens no longer route here to edit — they open the shared
   * AccountFormSheet in place (jumping to this tab and back was jarring). The
   * params stay as a deep-link entry.
   */
  const { edit, add, req, account, bank } = useLocalSearchParams<{
    edit?: string;
    add?: string;
    req?: string;
    /** Pre-fill for a new account — from an unknown account in Smart Detect. */
    account?: string;
    bank?: string;
  }>();

  // `formId` null = closed; '' = creating new; an id = editing that entry.
  const [formId, setFormId] = useState<string | null>(add ? '' : (edit ?? null));
  /** The Move money sheet, opened on one of the everyday routes; null closed. */
  const [moveRoute, setMoveRoute] = useState<MoveRoute | null>(null);

  /*
   * Re-open when the param arrives on an ALREADY-MOUNTED screen.
   *
   * The `useState` initializer above only runs on first mount, so navigating
   * here from the account detail — a tab the user has usually already visited —
   * set the param but left the form closed, and "Edit" appeared to do nothing.
   */
  /*
   * `req` is a one-off token sent with every "Edit details" request: arriving
   * back on this already-open screen with the SAME `edit` value (editing the
   * same account twice, or the param left over from last time) changes
   * nothing React can see, so the form stayed shut and the button looked dead.
   */
  React.useEffect(() => {
    if (edit) setFormId(edit);
  }, [edit, req]);

  /*
   * `?add=1` opens the form ready to create.
   *
   * Separate from `edit` because the "new" state is the empty string, which is
   * falsy — so it cannot be signalled through `edit` without every truthiness
   * check here treating it as "closed". Account pickers elsewhere in the app
   * link here when the user has nowhere to put the money yet.
   */
  // `req` again: a second "looks like yours" tap sends the same `add=1`, and
  // keyed on `add` alone the form opened once and never again.
  React.useEffect(() => {
    if (add) setFormId('');
  }, [add, req]);
  /*
   * One account page for the whole app — the same sheet the dashboard opens,
   * with the balance, the month's statement and what the account funds. This
   * screen used to open its own older sheet, which showed none of that, so the
   * same account read differently depending on where it was tapped.
   */
  const openAccount = (id: string) => router.push(`/account/${id}`);

  /*
   * CONVERTED before summing.
   *
   * Adding a USD balance straight into a rupee total is wrong by a factor of
   * the rate, and invisibly so — by the time the figures reach this reduce they
   * are both just integers. `toHomeMinor` puts every account into the home
   * currency first; an account in something the app holds no rate for passes
   * through unconverted and is counted by `unconvertible`, so the card can say
   * the total leaves it out rather than quietly misreporting.
   */
  const summary = useMemo(
    () => accountsSummary(views, state.currency, state.rates),
    [views, state.currency, state.rates],
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <AppHeader
        title="Accounts & Cards"
        action={{ icon: 'add-circle', label: 'Add account or card', onPress: () => setFormId('') }}
      />

      <ScrollView
        ref={tabScrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: space.md,
          paddingBottom: tabClearance,
          paddingHorizontal: space.lg,
          gap: space.lg,
        }}
        showsVerticalScrollIndicator={false}
      >
        <AccountsSummaryCard
          summary={summary}
          homeCurrency={homeCurrency}
          accountCount={accountViews.length + walletViews.length}
        />

        {accountViews.length + walletViews.length > 0 ? (
          <MoveMoneyActions
            hasWallet={walletViews.length > 0}
            hasCard={cardEntries.length > 0}
            onPick={setMoveRoute}
          />
        ) : null}

        {views.length === 0 ? (
          <Empty
            icon="wallet-outline"
            title="Nothing here yet"
            message="Add the bank accounts, wallets and cards your categories transfer money into."
            actionLabel="Add one"
            onAction={() => setFormId('')}
          />
        ) : (
          <>
            {/*
              Order follows the total above: the bank accounts it is made of
              first, then cash in hand, then the payment cards that draw on them.
            */}
            {accountViews.length > 0 ? (
              <View style={{ gap: space.sm }}>
                <Row justify="space-between" align="center">
                  <Label>ACCOUNTS</Label>
                  <ArrangeToggle
                    arranging={arranging}
                    count={accountGroups.length}
                    onStart={startArranging}
                    onDone={stopArranging}
                  />
                </Row>
                {arranging ? (
                  /* A linked pair moves as one; the order is saved on the cards. */
                  <ArrangeList
                    items={accountGroups.map((group) => ({ ...group, id: group.key }))}
                    onReorder={(groupKeys) => {
                      const byKey = new Map(accountGroups.map((group) => [group.key, group]));
                      state.reorderCards(
                        groupKeys.flatMap((key) => byKey.get(key)?.cards.map((entry) => entry.id) ?? []),
                      );
                    }}
                    row={(group) => {
                      const first = group.cards[0].card;
                      return {
                        leading: <BankLogo brand={resolveBrand({ bankId: first.bankId, bankName: first.bankName })} size={36} />,
                        title: group.cards.map((entry) => accountLabel(entry.card).primary).join(' + '),
                        subtitle: resolveBrand({ bankId: first.bankId, bankName: first.bankName }).name,
                      };
                    }}
                  />
                ) : (
                <Surface padded={false} style={{ paddingVertical: space.xs }}>
                  {/*
                    Two accounts of ONE bank relationship draw under one heading.

                    Someone paid in foreign currency holds a USD account the
                    salary lands in and a local one the bills are paid from —
                    genuinely two accounts, stored as two rows, each keeping its
                    own currency and balance. But listed flat they read as the
                    same bank entered twice, with nothing saying the two belong
                    together.

                    Display only: a bill still points at one row and a balance
                    still belongs to one row. See `groupAccounts` for why the
                    pairing is not structural.
                  */}
                  {accountGroups.map((group, groupIndex) => (
                    <View key={group.key}>
                      {groupIndex > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}

                      {/* The heading appears only for a real pair — a lone
                          account is already labelled by its own row. */}
                      {isPaired(group) ? (
                        <Row
                          gap={6}
                          style={{
                            paddingHorizontal: space.lg,
                            paddingTop: space.sm,
                            paddingBottom: 2,
                          }}
                        >
                          <Ionicons name="link-outline" size={12} color={colors.inkMuted} />
                          <Text variant="caption" tone="muted">
                            {resolveBrand({
                              bankId: group.cards[0].card.bankId,
                              bankName: group.cards[0].card.bankName,
                            }).name}
                          </Text>
                        </Row>
                      ) : null}

                      {group.cards.map((entry, index) => (
                        <View key={entry.id}>
                          {/* Inset divider WITHIN a pair, so the two halves
                              read as more closely related than two groups. */}
                          {index > 0 ? (
                            <Divider style={{ marginLeft: 62, marginRight: space.lg }} />
                          ) : null}
                          <AccountRow
                            view={entry.view}
                            onOpen={() => openAccount(entry.id)}
                            onLongPress={accountGroups.length > 1 ? startArranging : undefined}
                          />
                        </View>
                      ))}
                    </View>
                  ))}
                </Surface>
                )}
              </View>
            ) : null}

            {/*
              Money in hand, right under the bank accounts. ATM cash moves in here
              (Smart Detect offers it), and what is bought with it is logged
              "paid from" the wallet, so the bank and the wallet both show
              what is really in them.
            */}
            {walletViews.length > 0 ? (
              <View style={{ gap: space.sm }}>
                <Label>WALLETS</Label>
                {walletViews.map((view) => (
                  <WalletCard
                    key={view.card.id}
                    view={view}
                    currency={accountCurrency(view.card, homeCurrency)}
                    onOpen={() => openAccount(view.card.id)}
                    onSpent={() =>
                      router.push({ pathname: '/transaction/new', params: { cardId: view.card.id, direction: 'out' } })
                    }
                    onGot={() =>
                      router.push({ pathname: '/transaction/new', params: { cardId: view.card.id, direction: 'in' } })
                    }
                  />
                ))}
              </View>
            ) : null}

            {cardEntries.length > 0 ? (
              <View style={{ gap: space.sm }}>
                <Row justify="space-between" align="center">
                  <Label>CARDS</Label>
                  {cardEntries.length > 1 ? (
                    <Row gap={space.xs} align="center">
                      <Text variant="caption" tone="muted">
                        Swipe to see more
                      </Text>
                      <Ionicons name="chevron-forward" size={14} color={colors.inkMuted} />
                    </Row>
                  ) : null}
                </Row>
                <ScrollView
                  horizontal
                  nestedScrollEnabled
                  snapToAlignment="start"
                  snapToInterval={cardTileWidth + space.md}
                  decelerationRate="fast"
                  showsHorizontalScrollIndicator={cardEntries.length > 1}
                  style={{ marginHorizontal: -space.lg }}
                  contentContainerStyle={{ gap: space.md, paddingHorizontal: space.lg }}
                >
                  {cardEntries.map((card) => {
                    const owed = -(views.find((v) => v.card.id === card.id)?.balanceMinor ?? 0);
                    return (
                      <View key={card.id} style={{ width: cardTileWidth }}>
                        <BankCardTile
                          card={card}
                          onPress={() => openAccount(card.id)}
                          compact
                          owedMinor={owed}
                          currency={accountCurrency(card, homeCurrency)}
                        />
                      </View>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {formId !== null ? (
        <AccountFormSheet
          editId={formId || null}
          onClose={() => setFormId(null)}
          prefill={formId ? undefined : { accountNumber: account, bankId: bank }}
        />
      ) : null}

      {/* Mounted only while open: iOS presents one pageSheet at a time. */}
      {moveRoute && formId === null ? (
        <TransferSheet visible route={moveRoute} onClose={() => setMoveRoute(null)} />
      ) : null}
    </View>
  );
}

/** A soft-wash quick action under the wallet rows. */
/**
 * One cash wallet, with what is useful about cash: what is in it, how much of
 * this month's cash is already spent, how long the rest lasts at this month's
 * pace, and the last few things in and out. Every user has one
 * (ensureCashWallet), so there is no empty state.
 */
function WalletCard({
  view,
  currency,
  onOpen,
  onSpent,
  onGot,
}: {
  view: CardView;
  currency: string;
  onOpen: () => void;
  onSpent: () => void;
  onGot: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const name = accountLabel(view.card).primary;
  const balance = view.balanceMinor;
  const { inMinor, outMinor, openingMinor } = view.flow;
  /** The cash there was to spend this month: carried in plus taken out. */
  const available = Math.max(0, openingMinor) + inMinor;
  const spentPct = available > 0 ? Math.min(100, (outMinor / available) * 100) : 0;
  const money = (minor: number) => formatMoney(minor, { currency, showCurrency: false });

  // At this month's pace, how many days the cash in hand covers.
  const today = new Date();
  const daysGone = Math.max(1, today.getDate());
  const perDay = outMinor / daysGone;
  const daysLeft = perDay > 0 && balance > 0 ? Math.floor(balance / perDay) : null;

  const recent = [...view.flow.movements]
    .sort((x, y) => (y.date ? new Date(y.date).getTime() : 0) - (x.date ? new Date(x.date).getTime() : 0))
    .slice(0, 3);

  return (
    <Surface padded={false}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${name}, holds ${formatMoney(balance, { currency })}`}
        style={({ pressed }) => ({ padding: space.lg, gap: space.lg, opacity: pressed ? 0.7 : 1 })}
      >
        <Row gap={space.md} align="center">
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: radius.md,
              backgroundColor: colors.completedSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="wallet-outline" size={22} color={colors.completed} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {name}
            </Text>
            <Text variant="caption" tone="muted">
              Holds now
            </Text>
          </View>
          <Text variant="figureLarge" color={balance < 0 ? colors.danger : colors.ink}>
            {formatMoney(balance, { currency })}
          </Text>
        </Row>

        {outMinor > 0 ? (
          <View style={{ gap: space.sm }}>
            <Row justify="space-between" align="center">
              <Text variant="small" tone="secondary">
                Spent this month
              </Text>
              <Text variant="small" style={{ fontWeight: '700' }}>
                {money(outMinor)}
                <Text variant="small" tone="muted">{` of ${money(available)}`}</Text>
              </Text>
            </Row>
            <View style={{ height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceSunken, overflow: 'hidden' }}>
              <View style={{ width: `${spentPct}%`, height: '100%', borderRadius: radius.pill, backgroundColor: colors.accent }} />
            </View>
            <Text variant="caption" tone="muted">
              {balance <= 0
                ? 'Out of cash'
                : daysLeft !== null
                  ? `Lasts about ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} at this month's pace`
                  : 'Spent from it this month'}
            </Text>
          </View>
        ) : (
          <Text variant="caption" tone="muted">
            {available > 0
              ? 'Nothing spent from it yet this month. Use Spent cash when you buy something with it.'
              : 'ATM cash lands here. Use Spent cash when you buy something with it.'}
          </Text>
        )}

        {recent.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Label>RECENT</Label>
            {recent.map((m, i) => {
              const incoming = m.amountMinor > 0;
              return (
                <Row key={`${m.transactionId ?? m.moveId ?? i}`} gap={space.md} align="center">
                  <Ionicons
                    name={incoming ? 'arrow-down' : 'arrow-up'}
                    size={14}
                    color={incoming ? colors.completed : colors.danger}
                  />
                  <View style={{ flex: 1 }}>
                    <Text variant="small" numberOfLines={1}>
                      {m.label}
                    </Text>
                  </View>
                  {m.date ? (
                    <Text variant="caption" tone="muted">
                      {new Date(m.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                    </Text>
                  ) : null}
                  {/* Statement colours: in green with +, out red with no minus. */}
                  <Text
                    variant="figure"
                    color={incoming ? colors.completed : colors.danger}
                    style={{ minWidth: 72, textAlign: 'right' }}
                  >
                    {`${incoming ? '+' : ''}${money(Math.abs(m.amountMinor))}`}
                  </Text>
                </Row>
              );
            })}
          </View>
        ) : null}
      </Pressable>

      <View style={{ flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline }}>
        <WalletAction icon="remove" label="Spent cash" tint={colors.danger} onPress={onSpent} />
        <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: colors.hairline }} />
        <WalletAction icon="add" label="Got cash" tint={colors.completed} onPress={onGot} />
      </View>
    </Surface>
  );
}

/** A half of the wallet's action bar: tinted glyph, ink label, no fill. */
function WalletAction({
  icon,
  label,
  tint,
  onPress,
}: {
  icon: 'remove' | 'add';
  label: string;
  tint: string;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: space.md,
        backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
      })}
    >
      <Ionicons name={icon} size={16} color={tint} />
      <Text variant="small" style={{ fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** One compact account row: brand logo, name, what it holds, what draws on it. */
function AccountRow({
  view,
  onOpen,
  onLongPress,
}: {
  view: CardView;
  onOpen: () => void;
  /** Hold enters the list's arrange mode. */
  onLongPress?: () => void;
}) {
  /*
   * A foreign account's balance is shown in ITS OWN currency.
   *
   * This is the whole point of the column: a USD account formatted as rupees
   * read as LKR 1,200 when the bank says USD 1,200 — wrong by the exchange
   * rate, with nothing on screen to reveal it. Every OTHER figure on this
   * screen stays in the home currency, because those are sums across accounts.
   */
  const homeCurrency = useAppStore((s) => s.currency);
  const heldIn = accountCurrency(view.card, homeCurrency);
  const { colors, space } = useTheme();
  const { card } = view;

  const brand = useBrand({ bankId: card.bankId, bankName: card.bankName });
  const hasGoal = typeof card.targetMinor === 'number' && card.targetMinor > 0;
  // Clamped at both ends: a balance can now go negative (spending can exceed
  // what was funded in), and a negative percentage would render a bar with a
  // negative width.
  const goalPct = hasGoal
    ? Math.max(0, Math.min(100, (view.balanceMinor / card.targetMinor!) * 100))
    : 0;

  const label = accountLabel(card);
  const bankShort = brand.id !== 'other' ? brand.shortName : card.bankName?.trim() || null;
  const accountNumberShown =
    (!card.isCard ? formatAccountNumber(card.accountNumber) : null) ??
    (card.last4 ? `••${card.last4}` : null);
  const foreignSpoken = view.foreignLeg
    ? `, and ${formatMoney(view.foreignLeg.balanceMinor, { currency: view.foreignLeg.currency, showDecimals: true })}`
    : '';
  return (
    <View style={{ gap: hasGoal ? space.sm : 0 }}>
      <ListRow
        leading={<BankLogo brand={brand} size={44} />}
        /* Up to two lines, so a longer nickname ("Household (wife)") is never
           cut off beside the balance column. No chevron: the whole row is the
           button, and the text gets that width. */
        title={
          <Text variant="bodyStrong" numberOfLines={2}>
            {label.primary}
          </Text>
        }
        /*
         * The bank's SHORT name ("HNB"), then the FULL account number on a line
         * of its own, so nothing is ever cut off beside the balance column. A
         * card keeps its ••last4: its number is sealed until Face ID.
         */
        subtitle={
          <View style={{ gap: 2 }}>
            <Text variant="caption" tone="secondary">
              {bankShort ??
                (view.categoryNames.length > 0 ? view.categoryNames.join(' · ') : 'No categories assigned')}
            </Text>
            {accountNumberShown ? (
              <Text
                variant="caption"
                tone="secondary"
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {accountNumberShown}
              </Text>
            ) : null}
            {/* Holder name lives in the detail view (bank details / card), not the row. */}
          </View>
        }
        trailing={
          <View style={{ alignItems: 'flex-end' }}>
            {/* Overdrawn reads as a warning — usually a balance not yet set to
                match the bank, or spending recorded before the money moved. */}
            <Text variant="figureLarge" color={view.balanceMinor < 0 ? colors.danger : undefined}>
              {/* Compact rounds 0.62 to "LKR 1"; a small balance shows its cents. */}
              {formatMoney(view.balanceMinor, {
                compact: Math.abs(view.balanceMinor) >= 100_000,
                showDecimals: Math.abs(view.balanceMinor) < 100_000,
                currency: heldIn,
              })}
            </Text>
            {/* The second currency's own balance, in that currency. */}
            {view.foreignLeg ? (
              <Text variant="caption" tone="secondary">
                {formatMoney(view.foreignLeg.balanceMinor, {
                  currency: view.foreignLeg.currency,
                  showDecimals: true,
                })}
              </Text>
            ) : null}
            {/* An estimate is said so: no balance has been set to confirm it. */}
            {view.estimated ? (
              <Text variant="caption" tone="muted">
                estimated
              </Text>
            ) : null}
            {view.committedMinor > 0 ? (
              <Text variant="caption" color={colors.pending}>
                {formatMoney(view.committedMinor, { compact: true })} to pay
              </Text>
            ) : view.estimated ? null : (
              <Text variant="caption" tone="muted">
                balance
              </Text>
            )}
          </View>
        }
        onPress={onOpen}
        onLongPress={onLongPress}
        /*
         * The commitment is part of what this row SAYS, so it belongs in the
         * label.
         *
         * A row's `accessibilityLabel` replaces whatever its children would have
         * announced, so naming only the balance meant "LKR 53K to pay" — the
         * figure the row exists to surface — was visible on screen and absent
         * from the accessibility tree entirely. Someone using VoiceOver heard
         * "Household, LKR 0" and had no way to learn that Rs 53,000 was owed.
         */
        accessibilityLabel={
          view.committedMinor > 0
            ? `${label.primary}, ${formatMoney(view.balanceMinor)}${view.estimated ? ' estimated' : ''}${foreignSpoken}, ${formatMoney(view.committedMinor)} to pay. Open details.`
            : `${label.primary}, ${formatMoney(view.balanceMinor)}${view.estimated ? ' estimated' : ''}${foreignSpoken}. Open details.`
        }
      />

      {hasGoal ? (
        <View
          style={{
            gap: 3,
            paddingLeft: space.lg + 44 + space.md,
            paddingRight: space.lg,
            paddingBottom: space.sm,
          }}
        >
          <FundingBar pct={goalPct} color={colors.accent} height={5} />
          <Row justify="space-between">
            <Text variant="caption" tone="muted">
              {Math.round(goalPct)}% of {formatMoney(card.targetMinor!, { compact: true })}
            </Text>
            <Text variant="caption" tone="muted">
              {formatMoney(Math.max(0, card.targetMinor! - view.balanceMinor), { compact: true })} to
              go
            </Text>
          </Row>
        </View>
      ) : null}
    </View>
  );
}

