import { useLocalSearchParams } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { BottomSheet, Button, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { AmountField, Field, PillSelect } from '~/shared/components/forms';
import { fuelEntryRepo } from '~/db/repositories';
import { fuelStats, tankWindows } from '~/features/fuel/logic/fuel';
import { parseLitres, parseOdometer } from '~/features/fuel/logic/fuelCharge';
import { RouteMixPicker } from '~/features/fuel/components/RouteMixPicker';
import {
  recentPrices,
  roadRates,
  ROUTE_PRESETS,
  tripCost,
  typicalRates,
  type RouteMix,
} from '~/features/fuel/logic/tripCost';
import { formatAmountInput, formatMoney, parseAmount } from '~/shared/lib/money';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * "What will this trip cost?", asked before going.
 *
 * Two questions, how far and what kind of road, with the answer at the top as
 * they are answered. Everything else starts filled in from this vehicle's log
 * or sits behind one button. Nothing saves.
 */
export default function TripCostScreen() {
  const { colors, space } = useTheme();
  const closeModal = useModalClose();
  const vehicles = useAppSelector((s) => s.vehicles);
  const currency = useAppSelector((s) => s.currency);
  const { vehicle: vehicleId, distance: startDistance } = useLocalSearchParams<{ vehicle?: string; distance?: string }>();
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? vehicles[0];
  const unit = vehicle?.odometerUnit ?? 'km';

  const { measured, prices } = useMemo(() => {
    const fills = vehicle ? fuelEntryRepo.byVehicle(vehicle.id) : [];
    return {
      measured: roadRates(tankWindows(fills), fuelStats(fills).averageEfficiency),
      prices: recentPrices(fills),
    };
  }, [vehicle]);

  const [distance, setDistance] = useState(startDistance ?? '');
  const [roundTrip, setRoundTrip] = useState(true);
  const [mix, setMix] = useState<RouteMix>(ROUTE_PRESETS[0].mix);
  const [typedAverage, setTypedAverage] = useState('');
  const [price, setPrice] = useState(() => (prices[0] ? formatAmountInput(String(prices[0] / 100)) : ''));
  const [moreOpen, setMoreOpen] = useState(false);
  const [extras, setExtras] = useState('');
  const [people, setPeople] = useState('1');

  const typed = parseLitres(typedAverage);
  const road = measured ?? (typed ? typicalRates(typed) : null);
  const oneWay = parseOdometer(distance) ?? 0;
  const priceMinor = parseAmount(price) ?? 0;
  const extrasMinor = parseAmount(extras) ?? 0;
  const result = road
    ? tripCost({
        distance: oneWay,
        roundTrip,
        mix,
        rates: road.rates,
        priceMinor,
        extrasMinor,
        people: Number(people),
        tankLitres: vehicle?.tankLitres,
      })
    : null;
  const missing = !oneWay
    ? 'Type how far it is.'
    : !road
      ? `Add the ${unit}/L this vehicle does.`
      : 'Add the price of a litre.';

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title="Trip fuel cost"
      eyebrow={vehicle?.name}
      icon="navigate-outline"
      iconColor={vehicle?.color ?? colors.accent}
      scroll
      footer={<GradientButton label="Done" icon="checkmark" onPress={closeModal} />}
    >
      <Surface style={{ gap: space.xs }}>
        <Label>{result && extrasMinor ? 'FUEL AND EXTRAS' : 'FUEL FOR THIS TRIP'}</Label>
        {result ? (
          <>
            <Text variant="hero" adjustsFontSizeToFit numberOfLines={1}>
              {formatMoney(result.totalMinor)}
            </Text>
            <Text variant="caption" tone="secondary">
              {`${Math.round(result.distance).toLocaleString()} ${unit} · ${result.litres.toFixed(1)} L · ${result.efficiency.toFixed(1)} ${unit}/L`}
            </Text>
            {result.refuels ? (
              <Text variant="caption" tone="secondary">
                {`More than one tank: refuel ${result.refuels} time${result.refuels === 1 ? '' : 's'} on the way`}
              </Text>
            ) : null}
            {Number(people) > 1 ? <Text variant="bodyStrong">{`${formatMoney(result.perPersonMinor)} each`}</Text> : null}
          </>
        ) : (
          <Text variant="body" tone="secondary">
            {missing}
          </Text>
        )}
      </Surface>

      <Field
        label={`Distance one way (${unit})`}
        value={distance}
        onChangeText={setDistance}
        placeholder="e.g. 115"
        keyboardType="decimal-pad"
        clearable
      />
      <PillSelect
        singleRow
        options={[
          { key: 'return', label: 'There and back' },
          { key: 'one', label: 'One way' },
        ]}
        selectedKey={roundTrip ? 'return' : 'one'}
        onSelect={(key) => {
          // The number pad has no return key and sits over the route.
          Keyboard.dismiss();
          setRoundTrip(key === 'return');
        }}
      />

      {measured ? null : (
        <Field
          label={`Usual ${unit}/L`}
          value={typedAverage}
          onChangeText={setTypedAverage}
          placeholder="e.g. 12"
          keyboardType="decimal-pad"
        />
      )}

      <RouteMixPicker
        mix={mix}
        onChange={(next) => {
          Keyboard.dismiss();
          setMix(next);
        }}
        rates={road?.rates ?? null}
        parts={result?.parts ?? null}
        unit={unit}
      />
      {road ? (
        <Text variant="caption" tone="secondary">
          {road.fromHistory
            ? 'From your fill-ups: normal is your average, traffic your thirstiest driving, highway your most economical.'
            : 'Traffic and highway are typical estimates until three tanks are measured.'}
        </Text>
      ) : null}

      <AmountField label="Price per litre" value={price} onChangeText={setPrice} currency={currency} hero={false} />
      {prices.length > 1 ? (
        <PillSelect
          singleRow
          options={prices.map((p) => ({ key: String(p), label: formatMoney(p) }))}
          selectedKey={String(priceMinor)}
          onSelect={(key) => setPrice(formatAmountInput(String(Number(key) / 100)))}
        />
      ) : null}

      {moreOpen ? (
        <View style={{ gap: space.lg }}>
          <PillSelect
            label="Split between"
            singleRow
            options={['1', '2', '3', '4', '5'].map((n) => ({ key: n, label: n }))}
            selectedKey={people}
            onSelect={setPeople}
          />
          <AmountField label="Tolls and parking" value={extras} onChangeText={setExtras} currency={currency} hero={false} />
        </View>
      ) : (
        <Button
          label="Add tolls or split the cost"
          icon="add"
          variant="ghost"
          size="sm"
          onPress={() => setMoreOpen(true)}
        />
      )}
    </BottomSheet>
  );
}
