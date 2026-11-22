import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Label, Segmented, Text } from '~/shared/components/ui';
import { transactionRepo } from '~/db/repositories';
import { isOngoing } from '~/db/schema';
import { periodKey } from '~/features/budget/logic/planning';
import { formatMoney } from '~/shared/lib/money';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * A monthly fuel line that is already paid this month: is this a second tank,
 * or a correction? Either guess loses money (counted twice, or a real payment
 * replaced), so it is asked. With several tanks there is no one payment to
 * correct, so it is always another.
 */
export function useMonthPayments(
  line: { id: string; frequency: Parameters<typeof isOngoing>[0] } | null | undefined,
  date: Date,
) {
  const history = useAppSelector((s) => s.history);
  const [choice, setChoice] = useState<'another' | 'correct' | null>(null);
  const period = periodKey(date);
  const lineId = line && !isOngoing(line.frequency) ? line.id : null;
  const paid = useMemo(() => {
    if (!lineId) return [];
    const entries = transactionRepo.bySubcategoryPeriod(lineId, period).filter((t) => t.amountMinor > 0);
    if (entries.length) return entries.map((t) => t.amountMinor);
    const month = history.states.find((s) => s.subcategoryId === lineId && s.period === period);
    return month?.status === 'paid' && month.actualMinor ? [month.actualMinor] : [];
  }, [lineId, period, history]);
  return {
    paid,
    choice,
    setChoice,
    unanswered: paid.length === 1 && choice === null,
    keepOthers: paid.length !== 1 || choice !== 'correct',
  };
}

export function MonthPaymentChoice({ month }: { month: ReturnType<typeof useMonthPayments> }) {
  const { space } = useTheme();
  const { paid, choice, setChoice } = month;
  if (paid.length === 0) return null;
  const total = formatMoney(paid.reduce((sum, amount) => sum + amount, 0));
  return (
    <View style={{ gap: space.sm }}>
      <Label>ALREADY PAID THIS MONTH</Label>
      {paid.length === 1 ? (
        <>
          <Text variant="small">{`${total} is logged. Is this another fill-up, or a correction of it?`}</Text>
          <Segmented
            options={[
              { key: 'another', label: 'Another fill-up', icon: 'add-outline' },
              { key: 'correct', label: 'Correct it', icon: 'create-outline' },
            ]}
            selectedKey={choice ?? ''}
            onSelect={(key) => setChoice(key === 'correct' ? 'correct' : 'another')}
          />
        </>
      ) : (
        <Text variant="small">{`${paid.length} payments, ${total} in all. This adds another. To correct one, edit that entry.`}</Text>
      )}
    </View>
  );
}
