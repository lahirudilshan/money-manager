import React, { useState } from 'react';
import { View } from 'react-native';
import { Field, PillSelect } from '~/shared/components/forms';
import { FUEL_STATIONS, isListedStation } from '~/features/fuel/logic/fuelStations';
import { useTheme } from '~/shared/theme/ThemeProvider';

const OTHER = '__other';

/** The fuel company: one of the country's brands, or Other with its name typed. */
export function StationFields({ station, onChange }: { station: string; onChange: (station: string) => void }) {
  const { space } = useTheme();
  const [otherOpen, setOtherOpen] = useState(false);
  const other = otherOpen || (station !== '' && !isListedStation(station));

  return (
    <View style={{ gap: space.md }}>
      <PillSelect
        label="Station"
        options={[...FUEL_STATIONS.map((s) => ({ key: s.name, label: s.name })), { key: OTHER, label: 'Other' }]}
        selectedKey={other ? OTHER : station}
        onSelect={(key) => {
          setOtherOpen(key === OTHER && !other);
          onChange(key === OTHER || key === station ? '' : key);
        }}
      />
      {other ? (
        <Field
          label="Station name"
          value={station}
          onChangeText={(text: string) => {
            setOtherOpen(true);
            onChange(text);
          }}
          placeholder="Type the company or dealer"
          maxLength={50}
        />
      ) : null}
    </View>
  );
}
