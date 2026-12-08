import { Ionicons } from '@expo/vector-icons';
import { foreignLineRate, isDeclaredTwin } from '~/features/budget/logic/foreignPlan';
import { useRouter, useScrollToTop } from 'expo-router';
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { Field } from '~/shared/components/forms';
import { AccountField } from '~/features/accounts/components/AccountPicker';
import { BankLogo } from '~/features/accounts/components/BankLogo';
import { InterestTaxCard } from '~/features/budget/components/InterestTaxCard';
import { AppHeader, BottomSheet, Button, Divider, Empty, GradientButton, GradientCard, Glyph, Label, ListRow, Row, Surface, Text } from '~/shared/components/ui';
import { useTabBarClearance } from '~/shared/components/TabBar';
import { convertToLocalMinor, formatAmountInput, formatMoney, parseAmount } from '~/shared/lib/money';
import { accountName, resolveBrand } from '~/shared/data/banks';
import { describeIncomeRate } from '~/features/rates/logic/incomeRate';
import { formatRate } from '~/features/rates/logic/bankRates';
import { CurrencyChips } from '~/features/rates/components/CurrencyChips';
import {
  selectBoardTotals,
  selectCategoryViews,
  selectIncomeBreakdown,
  useAppStore,
} from '../../src/store/useAppStore';
import type { Income } from '../../src/db/schema';
import { HERO_GRADIENTS } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Income sources, including foreign-currency ones converted at a stored rate. */
export default function IncomeScreen() {
  const tabScrollRef = useRef<ScrollView>(null);
  // Tapping this tab again while on it scrolls back to the top.
  useScrollToTop(tabScrollRef);
  const { colors, space, mode } = useTheme();
  const tabClearance = useTabBarClearance();
  const router = useRouter();
  const state = useAppStore();

  /*
   * One breakdown for the total AND the rows under it, so they add up: a
   * declared salary that arrived above its plan counts the arrival in the
   * total (820,375) — its row has to say so too, not the plan (750,000).
   */
  const breakdown = useMemo(() => selectIncomeBreakdown(state), [state]);
  const total = breakdown.totalMinor;
  const totals = useMemo(() => selectBoardTotals(state), [state]);
  // Planned OUT, so LEFT here is the dashboard's LEFT AFTER PLAN, not a second figure.
  const left = total - totals.plannedOutMinor;

  // Income typed onto the board as a category line. Onboarding writes a salary
  // both ways, so anything the `incomes` table already declares is filtered out
  // here — the same pairing `selectTotalIncome` skips, so this list shows
  // exactly the lines that add to the figure above.
  const boardIncome = useMemo(() => {
    return selectCategoryViews(state).flatMap((view) =>
      view.rawSubcategories
        .filter(
          (line) =>
            line.type === 'income' &&
            !state.incomes.some((income) => isDeclaredTwin(line, income)),
        )
        .map((line) => ({
          line,
          category: view.category,
          // What actually arrived this month — "Interest · LKR 0" read as nothing
          // while 2,128 had come in against a plan of 0.
          receivedMinor:
            breakdown.received.get(line.id) ?? view.subcategories.find((p) => p.id === line.id)?.actualMinor ?? 0,
        })),
    );
  }, [state, breakdown]);

  // null closed; '' new; an id edits that source.
  const [formId, setFormId] = useState<string | null>(null);

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <AppHeader
        title="Income"
        onBack={() => router.back()}
        action={{ icon: 'add-circle', label: 'Add income', onPress: () => setFormId('') }}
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
        <GradientCard gradient={HERO_GRADIENTS.income[mode]}>
          <View style={{ gap: space.lg }}>
            <View style={{ gap: 2 }}>
              <Label color="rgba(255,255,255,0.75)">MONTHLY INCOME</Label>
              <Text variant="hero" color="#FFFFFF">
                {formatMoney(total)}
              </Text>
            </View>
            <Divider style={{ backgroundColor: 'rgba(255,255,255,0.2)' }} />
            <Row justify="space-between">
              <View>
                <Label color="rgba(255,255,255,0.65)">PLANNED OUT</Label>
                <Text variant="figureLarge" color="#FFFFFF">
                  {formatMoney(totals.plannedOutMinor, { compact: true })}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Label color="rgba(255,255,255,0.65)">LEFT</Label>
                <Text variant="figureLarge" color={left >= 0 ? '#FFFFFF' : '#FFE1E6'}>
                  {formatMoney(left, { compact: true })}
                </Text>
              </View>
            </Row>
          </View>
        </GradientCard>

        {state.incomes.length === 0 && boardIncome.length === 0 ? (
          <Empty
            icon="cash-outline"
            title="No income yet"
            message="Add your salary so the plan knows what it is working against."
            actionLabel="Add income"
            onAction={() => setFormId('')}
          />
        ) : null}

        {/* Income lines living on the board rather than in this table.
            `selectTotalIncome` counts both, so listing only the table meant a
            salary added as a board line drove the total above without appearing
            anywhere here — and, with no table rows at all, sat under an empty
            state that claimed there was no income. */}
        {boardIncome.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Label>ON THE BOARD</Label>
            <Surface padded={false} style={{ paddingVertical: space.xs }}>
              {boardIncome.map((entry, index) => (
                <View key={entry.line.id}>
                  {index > 0 ? <Divider style={{ marginLeft: 62 }} /> : null}
                  <ListRow
                    leading={
                      <Glyph
                        icon={(entry.line.icon ?? 'trending-up') as never}
                        color={entry.category.color}
                      />
                    }
                    title={entry.line.name}
                    subtitle={entry.category.name}
                    trailing={
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text variant="figure" color={colors.completed}>
                          {formatMoney(Math.max(entry.line.plannedMinor, entry.receivedMinor))}
                        </Text>
                        {entry.receivedMinor > 0 ? (
                          <Text variant="caption" tone="muted">
                            {entry.receivedMinor >= entry.line.plannedMinor
                              ? 'received'
                              : `${formatMoney(entry.receivedMinor, { compact: true })} received`}
                          </Text>
                        ) : null}
                      </View>
                    }
                    chevron
                    onPress={() => router.push(`/subcategory/${entry.line.id}`)}
                    accessibilityLabel={`Edit ${entry.line.name}, ${formatMoney(entry.line.plannedMinor)}`}
                  />
                </View>
              ))}
            </Surface>
          </View>
        ) : null}

        <InterestTaxCard />

        {state.incomes.length > 0 ? (
          <View style={{ gap: space.sm }}>
            <Label>SOURCES</Label>
            <Surface padded={false} style={{ paddingVertical: space.xs }}>
              {state.incomes.map((item, index) => (
                <View key={item.id}>
                  {index > 0 ? <Divider style={{ marginLeft: 62 }} /> : null}
                  <ListRow
                    leading={<Glyph icon={item.icon as never} color={item.color} />}
                    title={item.name}
                    subtitle={(() => {
                      if (item.foreignAmount) {
                        /*
                         * The rate saved with the income is the user's choice
                         * and stays — but a rate months old must not pass as
                         * today's: say what the paid-into bank pays now.
                         */
                        const payCard = state.cards.find((c) => c.id === item.cardId) ?? null;
                        const payBrand = payCard ? resolveBrand(payCard) : null;
                        const payBankId = payBrand && payBrand.id !== 'other' ? payBrand.id : null;
                        const code = (item.foreignCurrency || 'USD').toUpperCase();
                        const live = foreignLineRate(code, payBankId, {
                          homeCurrency: state.currency || 'LKR',
                          bankRatesByCurrency: state.bankRatesByCurrency,
                          rates: state.rates,
                          savedUsdRate: state.usdRate,
                        });
                        const saved = `${code} ${item.foreignAmount.toLocaleString()} @ ${item.foreignRate}`;
                        return live && item.foreignRate && Math.abs(live.rate - item.foreignRate) / live.rate >= 0.01
                          ? `${saved} · ${payBankId ? `${payBrand!.shortName} pays` : 'Banks pay'} ${formatRate(live.rate)} today`
                          : saved;
                      }

                      const card = state.cards.find((c) => c.id === item.cardId);
                      if (!card) return 'No account';

                      /*
                        The bank's mark beside the account it names.

                        The row's LEADING glyph belongs to the income source
                        itself — its own icon and colour — so the bank cannot
                        take that slot without losing what the source is. It
                        goes next to the account name instead, where the app's
                        other rows already put it, at a size that reads as a
                        mark on a caption line rather than a second avatar
                        competing with the one on the left.
                      */
                      return (
                        <Row gap={5} align="center">
                          <BankLogo
                            brand={resolveBrand({
                              bankId: card.bankId,
                              bankName: card.bankName,
                            })}
                            size={14}
                          />
                          <Text variant="caption" tone="muted" numberOfLines={1}>
                            {accountName(card)}
                          </Text>
                        </Row>
                      );
                    })()}
                    trailing={(() => {
                      const counted = breakdown.declared.get(item.id) ?? item.amountMinor;
                      return (
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text variant="figure" color={colors.completed}>
                            {formatMoney(counted)}
                          </Text>
                          {counted !== item.amountMinor ? (
                            <Text variant="caption" tone="muted">
                              {`arrived · planned ${formatMoney(item.amountMinor, { compact: true })}`}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })()}
                    chevron
                    onPress={() => setFormId(item.id)}
                    accessibilityLabel={`Edit ${item.name}, ${formatMoney(item.amountMinor)}`}
                  />
                </View>
              ))}
            </Surface>
          </View>
        ) : null}
      </ScrollView>

      {formId !== null ? (
        <IncomeFormModal editId={formId || null} onClose={() => setFormId(null)} />
      ) : null}
    </View>
  );
}

/** Create or edit one income source, with live foreign-currency conversion. */
function IncomeFormModal({ editId, onClose }: { editId: string | null; onClose: () => void }) {
  const { colors, space } = useTheme();
  const state = useAppStore();
  const existing = editId ? state.incomes.find((i) => i.id === editId) : undefined;

  const [name, setName] = useState(existing?.name ?? '');
  const home = (state.currency || 'LKR').toUpperCase();
  // The currency the income is PAID in — home, or any foreign one.
  const [currency, setCurrency] = useState(
    existing?.foreignAmount ? (existing.foreignCurrency || 'USD').toUpperCase() : home,
  );
  const isForeign = currency !== home;
  // Seeded through `formatAmountInput` so an existing amount opens grouped
  // rather than gaining its separators only on the first keystroke.
  const [amount, setAmount] = useState(
    existing
      ? existing.foreignAmount
        ? formatAmountInput(String(existing.foreignAmount))
        : formatAmountInput(String(existing.amountMinor / 100))
      : '',
  );
  const [cardId, setCardId] = useState<string | null>(existing?.cardId ?? state.cards[0]?.id ?? null);

  /*
   * The rate comes from the account it is PAID INTO: that bank's TT buying
   * rate for the currency, else the average banks pay today (see
   * `incomeForeignRate`). It follows
   * the account until the user types their own; an existing income keeps the
   * rate it was saved at and is offered today's instead.
   */
  const card = state.cards.find((c) => c.id === cardId) ?? null;
  const brand = card ? resolveBrand(card) : null;
  const bankId = brand && brand.id !== 'other' ? brand.id : null;
  const liveRate = useMemo(
    () =>
      isForeign
        ? foreignLineRate(currency, bankId, {
            homeCurrency: home,
            bankRatesByCurrency: state.bankRatesByCurrency,
            rates: state.rates,
            savedUsdRate: state.usdRate,
          })
        : null,
    [isForeign, currency, bankId, state.bankRatesByCurrency, state.rates, home, state.usdRate],
  );
  const [rate, setRate] = useState(
    existing?.foreignRate ? String(existing.foreignRate) : String(liveRate?.rate ?? ''),
  );
  const [rateTouched, setRateTouched] = useState(Boolean(existing?.foreignRate));
  // A different currency is a different rate: drop the typed one.
  const firstCurrency = useRef(currency);
  useEffect(() => {
    if (currency === firstCurrency.current) return;
    firstCurrency.current = currency;
    setRateTouched(false);
  }, [currency]);
  useEffect(() => {
    if (!rateTouched && liveRate) setRate(String(liveRate.rate));
  }, [liveRate, rateTouched]);
  const rateCaption = liveRate
    ? describeIncomeRate(liveRate, bankId ? brand!.shortName : null)
    : null;
  const rateDiffers = liveRate !== null && Math.abs((Number.parseFloat(rate) || 0) - liveRate.rate) >= 0.01;

  /*
   * The typed foreign amount, in whole units. The field groups as you type
   * ("2,500"), and `parseFloat` stops at the comma — a USD 2,500 salary saved
   * as USD 2. `parseAmount` reads the grouped figure.
   */
  const foreignMajor = (parseAmount(amount) ?? 0) / 100;
  const preview = isForeign
    ? convertToLocalMinor(foreignMajor, Number.parseFloat(rate.replace(/,/g, '')) || 0)
    : (parseAmount(amount) ?? 0);
  const canSave = Boolean(name.trim()) && preview > 0;

  function handleSave() {
    const trimmed = name.trim();
    if (!trimmed || preview <= 0) return;
    const patch = {
      name: trimmed,
      amountMinor: preview,
      cardId,
      foreignAmount: isForeign ? foreignMajor : null,
      foreignRate: isForeign ? Number.parseFloat(rate.split(',').join('')) : null,
      foreignCurrency: isForeign ? currency : null,
      icon: currency === 'USD' ? 'logo-usd' : isForeign ? 'globe-outline' : 'cash-outline',
    };
    if (editId) state.updateIncome(editId, patch);
    else
      state.addIncome({ ...patch, color: '#047857', isActive: true, sortOrder: state.incomes.length });
    onClose();
  }

  function confirmDelete() {
    if (!editId) return;
    Alert.alert(`Delete ${existing?.name}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          state.deleteIncome(editId);
          onClose();
        },
      },
    ]);
  }

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={editId ? 'Edit income' : 'New income'}
      icon={currency === 'USD' ? 'logo-usd' : isForeign ? 'globe-outline' : 'cash-outline'}
      iconColor={colors.accent}
      scroll
      footer={
        <GradientButton
          label={editId ? 'Save changes' : 'Add income'}
          icon={editId ? 'checkmark' : 'add'}
          onPress={handleSave}
          disabled={!canSave}
        />
      }
    >
          <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. LKR Salary" autoFocus={!editId} />
          <View style={{ gap: space.xs }}>
            <Text variant="small" tone="secondary">
              Paid in
            </Text>
            <CurrencyChips value={currency} onChange={setCurrency} />
          </View>
          <Field
            label={isForeign ? `Amount in ${currency}` : 'Amount'}
            value={amount}
            onChangeText={setAmount}
            placeholder="0"
            money
          />
          {isForeign ? (
            <>
              <Field
                label="Exchange rate"
                value={rate}
                onChangeText={(next) => {
                  setRate(next);
                  setRateTouched(true);
                }}
                keyboardType="decimal-pad"
              />
              {liveRate && rateCaption ? (
                rateDiffers ? (
                  <Button
                    label={`Use ${formatRate(liveRate.rate)} — ${rateCaption}`}
                    icon="refresh-outline"
                    variant="ghost"
                    size="sm"
                    onPress={() => {
                      setRate(String(liveRate.rate));
                      setRateTouched(false);
                    }}
                  />
                ) : (
                  <Text variant="caption" tone="muted">
                    {rateCaption}
                  </Text>
                )
              ) : null}
              <Surface style={{ backgroundColor: colors.accentSoft }}>
                <Row justify="space-between">
                  <Text variant="small">{`${currency} ${formatAmountInput(String(foreignMajor))} converts to`}</Text>
                  <Text variant="figure">{formatMoney(preview)}</Text>
                </Row>
              </Surface>
            </>
          ) : null}
          {/*
            Shown even with NO accounts yet.

            It used to disappear when the list was empty, which hid the one
            control that could fix that — someone recording their first salary
            had no way to say where it lands, and no hint that accounts existed.
            The picker now offers "Add an account", so an empty list is a
            starting point rather than a dead end.
          */}
          <AccountField
            label="Paid into"
            cards={state.cards}
            selectedId={cardId}
            onSelect={setCardId}
          />

          {editId ? (
            <Button label="Delete income" variant="danger" icon="trash-outline" onPress={confirmDelete} />
          ) : null}
    </BottomSheet>
  );
}
