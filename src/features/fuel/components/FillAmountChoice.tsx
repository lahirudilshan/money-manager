import React from 'react';
import { View } from 'react-native';
import { Field, PillSelect } from '~/shared/components/forms';
import { Text } from '~/shared/components/ui';
import type { FillAmount } from '~/features/fuel/logic/fuelCharge';
import { useTheme } from '~/shared/theme/ThemeProvider';

const OPTIONS = [
  { key: 'some', label: 'Some fuel' },
  { key: 'full', label: 'Auto-stop', spokenLabel: 'Full tank, stopped at the auto-stop' },
  { key: 'topped', label: 'Topped up', spokenLabel: 'Full tank, topped up after the auto-stop' },
];

const HELP: Record<string, string> = {
  none: 'Auto-stop is full, where the pump clicked off by itself. Not sure it was full? Choose some fuel.',
  some: 'Not full. These litres are added to the next full tank, so its km/L stays correct.',
  full: 'Full, where the pump clicked off by itself. km/L is measured from one of these to the next.',
  topped: 'Full, then more was added after the click. That extra is burned in the next tank, so it is counted there.',
};

/**
 * Some fuel, full at the auto-stop, or topped up past it. Deliberately without
 * a default: a top-up saved as a full tank makes the km/L wrong on both sides.
 */
export function FillAmountChoice({
  value,
  onChange,
}: {
  value: FillAmount;
  onChange: (value: FillAmount) => void;
}) {
  const { space } = useTheme();
  const key = value.isFullTank === null ? 'none' : !value.isFullTank ? 'some' : value.toppedUp ? 'topped' : 'full';
  return (
    <View style={{ gap: space.sm }}>
      <PillSelect
        label="How much did you fill"
        singleRow
        options={OPTIONS}
        selectedKey={key}
        onSelect={(next) => onChange({ ...value, isFullTank: next !== 'some', toppedUp: next === 'topped' })}
      />
      <Text variant="caption" tone="secondary">
        {HELP[key]}
      </Text>
      {key === 'topped' ? (
        <>
          <Field
            label="Litres after the click"
            value={value.extra}
            onChangeText={(extra: string) => onChange({ ...value, extra })}
            placeholder="e.g. 1.5"
            keyboardType="decimal-pad"
          />
          <Text variant="caption" tone="secondary">
            Part of the total litres, not added to them. Leave it empty if unknown and the km/L is marked as approximate.
          </Text>
        </>
      ) : null}
    </View>
  );
}
