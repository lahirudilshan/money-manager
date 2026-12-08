import React, { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { calendarMonth, dayKey, type ExploreDay } from '~/features/transactions/logic/explore';
import { Row, Surface, Text } from '~/shared/components/ui';
import { formatMoney } from '~/shared/lib/money';
import { useTheme } from '~/shared/theme/ThemeProvider';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The month as a calendar, each day with what went out (red) and came in
 * (green). Tapping a day selects it; the screen lists that day's
 * transactions under the grid.
 */
export function ExploreCalendar({
  year,
  month,
  dayGroups,
  selectedKey,
  onSelect,
}: {
  year: number;
  month: number;
  dayGroups: readonly ExploreDay[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
}) {
  const { colors, radius, space } = useTheme();
  const weeks = useMemo(() => calendarMonth(year, month, dayGroups), [year, month, dayGroups]);
  const todayKey = dayKey(new Date());
  const short = (m: number) => formatMoney(m, { compact: true, showCurrency: false });
  return (
    <Surface padded={false}>
      <View style={{ padding: space.sm, gap: 2 }}>
        <Row>
          {WEEKDAYS.map((d) => (
            <Text key={d} variant="caption" tone="muted" style={{ flex: 1, textAlign: 'center', paddingVertical: 4, fontWeight: '700' }}>
              {d}
            </Text>
          ))}
        </Row>
        {weeks.map((week, wi) => (
          <Row key={wi} gap={2}>
            {week.map((cell) => {
              if (!cell.date) return <View key={cell.key} style={{ flex: 1, minHeight: 58 }} />;
              const selected = cell.key === selectedKey;
              const today = cell.key === todayKey;
              return (
                <Pressable
                  key={cell.key}
                  onPress={() => onSelect(selected ? null : cell.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${cell.date.getDate()}: ${cell.count} transactions${cell.expenseMinor > 0 ? `, out ${formatMoney(cell.expenseMinor)}` : ''}${cell.incomeMinor > 0 ? `, in ${formatMoney(cell.incomeMinor)}` : ''}`}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 58,
                    borderRadius: radius.sm,
                    paddingVertical: 4,
                    paddingHorizontal: 2,
                    alignItems: 'center',
                    gap: 1,
                    backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceSunken : 'transparent',
                    borderWidth: today && !selected ? 1 : 0,
                    borderColor: colors.accent,
                  })}
                >
                  <Text
                    variant="small"
                    color={selected ? colors.accentInk : colors.ink}
                    style={{ fontWeight: today || selected ? '800' : '600' }}
                  >
                    {cell.date.getDate()}
                  </Text>
                  {cell.incomeMinor > 0 ? (
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      variant="caption"
                      color={colors.completed}
                      style={{ fontSize: 10, fontVariant: ['tabular-nums'] }}
                    >
                      {`+${short(cell.incomeMinor)}`}
                    </Text>
                  ) : null}
                  {cell.expenseMinor > 0 ? (
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      variant="caption"
                      color={colors.danger}
                      style={{ fontSize: 10, fontVariant: ['tabular-nums'] }}
                    >
                      {short(cell.expenseMinor)}
                    </Text>
                  ) : cell.count > 0 && cell.incomeMinor <= 0 ? (
                    <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: colors.inkMuted, marginTop: 4 }} />
                  ) : null}
                </Pressable>
              );
            })}
          </Row>
        ))}
      </View>
    </Surface>
  );
}
