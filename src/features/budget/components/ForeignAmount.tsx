import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { describeIncomeRate } from '~/features/rates/logic/incomeRate';
import { estimateHomeMinor, foreignLineRate } from '~/features/budget/logic/foreignPlan';
import { resolveBrand } from '~/shared/data/banks';
import { Segmented, Text } from '~/shared/components/ui';
import { formatMoney, type Minor } from '~/shared/lib/money';
import { useAppStore } from '~/store/useAppStore';

/**
 * The currencies a line can be set in: the home currency, USD, and any other
 * currency one of the user's accounts holds — at most three, which is what a
 * segmented control fits without truncating.
 */
export function useLineCurrencies(): string[] {
  const home = useAppStore((s) => s.currency || 'LKR');
  const cards = useAppStore((s) => s.cards);
  const currencies = React.useMemo(() => {
    const out = [home];
    const add = (code: string | null | undefined) => {
      const upper = code?.toUpperCase();
      if (upper && !out.includes(upper) && out.length < 3) out.push(upper);
    };
    add('USD');
    for (const card of cards) {
      add(card.currency);
      add(card.foreignCurrency);
    }
    return out;
  }, [home, cards]);
  return currencies;
}

/**
 * Today's home-currency estimate of a foreign figure, at the rate the money is
 * converted at: the paid-into bank's TT buying rate for USD, the market rate
 * for anything else. Null figures when the line is in the home currency.
 */
export function useForeignEstimate(currency: string, cardId: string | null, foreignMinor: Minor) {
  const home = useAppStore((s) => s.currency || 'LKR');
  const bankRates = useAppStore((s) => s.bankRates);
  const rates = useAppStore((s) => s.rates);
  const usdRate = useAppStore((s) => s.usdRate);
  const card = useAppStore((s) => s.cards.find((c) => c.id === cardId) ?? null);

  const result = React.useMemo(() => {
    const foreign = currency.toUpperCase() !== home.toUpperCase();
    if (!foreign) return { foreign: false as const, rate: null, estimate: null, caption: null };
    const brand = card ? resolveBrand(card) : null;
    const bankId = brand && brand.id !== 'other' ? brand.id : null;
    const rate = foreignLineRate(currency, bankId, {
      homeCurrency: home,
      bankRates,
      rates,
      savedUsdRate: usdRate,
    });
    const estimate = estimateHomeMinor(foreignMinor, rate);
    const caption = rate
      ? `${currency.toUpperCase() === 'USD' ? describeIncomeRate(rate, bankId ? brand!.shortName : null) : 'Market rate today'} · ${rate.rate}`
      : `No ${currency} rate yet — fetch rates in Settings`;
    return { foreign: true as const, rate, estimate, caption };
  }, [currency, home, card, bankRates, rates, usdRate, foreignMinor]);
  return result;
}

/** The currency switch above a line's amount. Hidden when only one is possible. */
export function LineCurrencyChoice({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const currencies = useLineCurrencies();
  if (currencies.length < 2) return null;
  return (
    <Segmented
      options={currencies.map((code, i) => ({
        key: code,
        label: code,
        icon: (i === 0 ? 'cash-outline' : code === 'USD' ? 'logo-usd' : 'globe-outline') as keyof typeof Ionicons.glyphMap,
      }))}
      selectedKey={value.toUpperCase()}
      onSelect={onChange}
    />
  );
}

/** "≈ LKR 820,875 · DFCC's TT buying rate today · 328.35" under the amount. */
export function ForeignEstimateNote({
  estimate,
  caption,
}: {
  estimate: Minor | null;
  caption: string | null;
}) {
  if (!caption) return null;
  return (
    <Text variant="caption" tone="muted">
      {estimate !== null ? `≈ ${formatMoney(estimate)} · ` : ''}
      {caption}. The plan follows the rate.
    </Text>
  );
}
