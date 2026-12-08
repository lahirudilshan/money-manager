import React from 'react';
import { ScrollView } from 'react-native';
import { FilterChip } from '~/shared/components/FilterChip';
import { BANK_RATE_CURRENCIES } from '~/features/rates/logic/bankRates';
import { currenciesInUse } from '~/features/rates/logic/currenciesInUse';
import { findCurrency } from '~/features/rates/logic/currencies';
import { salaryRateCurrency } from '~/features/rates/logic/useSalaryRate';
import { useAppStore } from '~/store/useAppStore';

/**
 * The currencies a user can be paid or hold money in, most likely first:
 * the home currency (when asked for), the ones the board already deals in,
 * then every currency a Sri Lankan bank publishes a rate for.
 */
export function useCurrencyChoices(options: { includeHome: boolean }): string[] {
  const currency = useAppStore((s) => s.currency || 'LKR');
  const cards = useAppStore((s) => s.cards);
  const subcategories = useAppStore((s) => s.subcategories);
  const incomes = useAppStore((s) => s.incomes);
  const choices = React.useMemo(() => {
    const home = currency.toUpperCase();
    const primary = salaryRateCurrency({ cards, incomes, currency });
    const out: string[] = options.includeHome ? [home] : [];
    for (const code of [...currenciesInUse({ currency, cards, subcategories, incomes, primary }), ...BANK_RATE_CURRENCIES]) {
      if (code !== home && !out.includes(code)) out.push(code);
    }
    return out;
  }, [currency, cards, subcategories, incomes, options.includeHome]);
  return choices;
}

/**
 * One scrolling row of currency chips — "🇱🇰 LKR  🇺🇸 USD  🇦🇪 AED …".
 *
 * Replaces the three-way segmented switch, which could only ever offer the home
 * currency, USD and one more: a Gulf or European salary had no way in.
 */
export function CurrencyChips({
  value,
  onChange,
  includeHome = true,
}: {
  value: string;
  onChange: (code: string) => void;
  includeHome?: boolean;
}) {
  const codes = useCurrencyChoices({ includeHome });
  const selected = value.toUpperCase();
  // A saved currency the list does not carry still shows, selected.
  const all = codes.includes(selected) ? codes : [selected, ...codes];
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8 }}
      keyboardShouldPersistTaps="handled"
    >
      {all.map((code) => {
        const info = findCurrency(code);
        return (
          <FilterChip
            key={code}
            label={`${info?.flag ? `${info.flag} ` : ''}${code}`}
            selected={code === selected}
            onPress={() => onChange(code)}
          />
        );
      })}
    </ScrollView>
  );
}
