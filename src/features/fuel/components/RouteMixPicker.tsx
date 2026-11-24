import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { PillSelect } from '~/shared/components/forms';
import { Divider, Label, Row, Surface, Text } from '~/shared/components/ui';
import { ROADS, ROUTE_PRESETS, setShare, type Road, type RouteMix, type TripCost } from '~/features/fuel/logic/tripCost';
import { useTheme } from '~/shared/theme/ThemeProvider';

const STEP = 10;
const ROAD_INFO: Record<Road, { name: string; icon: keyof typeof Ionicons.glyphMap }> = {
  traffic: { name: 'Traffic', icon: 'car-outline' },
  normal: { name: 'Normal', icon: 'trail-sign-outline' },
  highway: { name: 'Highway', icon: 'speedometer-outline' },
};

/**
 * How the route divides. A preset answers it in one tap; the steppers fine
 * tune, and the shares rebalance so there is never a total to fix.
 */
export function RouteMixPicker({
  mix,
  onChange,
  rates,
  parts,
  unit,
}: {
  mix: RouteMix;
  onChange: (mix: RouteMix) => void;
  rates: Record<Road, number> | null;
  parts: TripCost['parts'] | null;
  unit: string;
}) {
  const { colors, space } = useTheme();
  const tint: Record<Road, string> = { traffic: colors.pending, normal: colors.accent, highway: colors.completed };
  const preset = ROUTE_PRESETS.find((p) => ROADS.every((road) => p.mix[road] === mix[road]));

  const step = (road: Road, by: number) => {
    const off = by > 0 ? mix[road] >= 100 : mix[road] <= 0;
    return (
      <Pressable
        onPress={() => onChange(setShare(mix, road, mix[road] + by))}
        disabled={off}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`${by > 0 ? 'More' : 'Less'} ${ROAD_INFO[road].name.toLowerCase()}`}
        style={({ pressed }) => ({
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.surfaceSunken,
          opacity: off ? 0.35 : pressed ? 0.6 : 1,
        })}
      >
        <Ionicons name={by > 0 ? 'add' : 'remove'} size={18} color={colors.ink} />
      </Pressable>
    );
  };

  return (
    <View style={{ gap: space.sm }}>
      <Label>YOUR ROUTE</Label>
      <PillSelect
        singleRow
        options={ROUTE_PRESETS.map((p) => ({ key: p.key, label: p.label, spokenLabel: `${p.label} route` }))}
        selectedKey={preset?.key ?? null}
        onSelect={(key) => onChange(ROUTE_PRESETS.find((p) => p.key === key)!.mix)}
      />
      <Surface padded={false}>
        <View
          accessibilityElementsHidden
          style={{
            flexDirection: 'row',
            height: 8,
            margin: space.lg,
            marginBottom: space.xs,
            borderRadius: 999,
            overflow: 'hidden',
            backgroundColor: colors.surfaceSunken,
          }}
        >
          {ROADS.map((road) => (
            <View key={road} style={{ flex: mix[road], backgroundColor: tint[road] }} />
          ))}
        </View>
        {ROADS.map((road, i) => (
          <View key={road}>
            {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
            <Row gap={space.sm} align="center" style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
              <Ionicons name={ROAD_INFO[road].icon} size={19} color={tint[road]} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{ROAD_INFO[road].name}</Text>
                <Text variant="caption" tone="secondary" numberOfLines={1}>
                  {[
                    rates ? `${rates[road].toFixed(1)} ${unit}/L` : null,
                    parts && mix[road] ? `${parts[road].litres.toFixed(1)} L` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              {step(road, -STEP)}
              <Text variant="figure" style={{ width: 48, textAlign: 'center' }}>
                {`${mix[road]}%`}
              </Text>
              {step(road, STEP)}
            </Row>
          </View>
        ))}
      </Surface>
    </View>
  );
}
