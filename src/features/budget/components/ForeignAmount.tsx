import React from 'react';
import { describeIncomeRate } from '~/features/rates/logic/incomeRate';
import { formatRate } from '~/features/rates/logic/bankRates';
import { CurrencyChips } from '~/features/rates/components/CurrencyChips';
import { estimateHomeMinor, foreignLineRate } from '~/features/budget/logic/foreignPlan';
import { resolveBrand } from '~/shared/data/banks';
import { Text } from '~/shared/components/ui';
import { formatMoney, type Minor } from '~/shared/lib/money';
import { useAppStore } from '~/store/useAppStore';

/**
 * Today's home-currency estimate of a foreign figure, at the rate the money is
 * converted at: the paid-into bank's TT buying rate for that currency, else the
 * banks' average, else market. Null figures when the line is in the home
 * currency. `rateLabel` is the caption alone ("DFCC's TT buying rate today").
 */
export function useForeignEstimate(currency: string, cardId: string | null, foreignMinor: Minor) {
  const home = useAppStore((s) => s.currency || 'LKR');
  const bankRatesByCurrency = useAppStore((s) => s.bankRatesByCurrency);
  const rates = useAppStore((s) => s.rates);
  const usdRate = useAppStore((s) => s.usdRate);
  const card = useAppStore((s) => s.cards.find((c) => c.id === cardId) ?? null);

  const result = React.useMemo(() => {
    const foreign = currency.toUpperCase() !== home.toUpperCase();
    if (!foreign) return { foreign: false as const, rate: null, estimate: null, caption: null, rateLabel: null };
    const brand = card ? resolveBrand(card) : null;
    const bankId = brand && brand.id !== 'other' ? brand.id : null;
    const rate = foreignLineRate(currency, bankId, {
      homeCurrency: home,
      bankRatesByCurrency,
      rates,
      savedUsdRate: usdRate,
    });
    const estimate = estimateHomeMinor(foreignMinor, rate);
    const rateLabel = rate ? describeIncomeRate(rate, bankId ? brand!.shortName : null) : null;
    const caption = rate
      ? `${rateLabel} · ${formatRate(rate.rate)}`
      : `No ${currency.toUpperCase()} rate yet — fetch rates in Settings`;
    return { foreign: true as const, rate, estimate, caption, rateLabel };
  }, [currency, home, card, bankRatesByCurrency, rates, usdRate, foreignMinor]);
  return result;
}

/** The currency choice above a line's amount: home, then any foreign currency. */
export function LineCurrencyChoice({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return <CurrencyChips value={value} onChange={onChange} />;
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
