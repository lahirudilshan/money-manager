import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Field } from '~/shared/components/forms';
import { Button, Label, Row, Surface, Text } from '~/shared/components/ui';
import { fuelEntryRepo } from '~/db/repositories';
import type { FuelEntry } from '~/db/schema';
import { FillAmountChoice } from '~/features/fuel/components/FillAmountChoice';
import { StationFields } from '~/features/fuel/components/StationFields';
import { lastReadingBy, odometerConflict } from '~/features/fuel/logic/fuel';
import { isDistantMatch, matchFills, parseOdometer, readFillAmount, readReading, vehicleSummary } from '~/features/fuel/logic/fuelCharge';
import type { FuelChoice } from '~/features/fuel/services/fuelCharges';
import { useAppSelector } from '~/store/useAppStore';
import { readableOn, washFor } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

export interface FuelDraft {
  vehicleId: string | null;
  linkFillId: string | null;
  odometer: string;
  litres: string;
  /** null until chosen. */
  isFullTank: boolean | null;
  toppedUp: boolean;
  extra: string;
  station: string;
  touched: boolean;
}

const emptyDraft = (vehicleId: string | null = null): FuelDraft => ({
  vehicleId,
  linkFillId: null,
  odometer: '',
  litres: '',
  isFullTank: null,
  toppedUp: false,
  extra: '',
  station: '',
  touched: false,
});

/** The form's state, what to save from it, and what blocks saving. */
export function useFuelDraft(initialVehicleId: string | null = null) {
  const [draft, setDraft] = useState<FuelDraft>(() => emptyDraft(initialVehicleId));
  const typed = draft.vehicleId && !draft.linkFillId ? readReading(draft.odometer, draft.litres) : { reading: null, error: null };
  const filled = typed.reading ? readFillAmount(draft, typed.reading.litres) : null;
  /** undefined when untouched, so saving changes nothing about fuel. */
  const choice: FuelChoice | undefined = draft.touched
    ? {
        vehicleId: draft.vehicleId,
        linkFillId: draft.linkFillId,
        fill: typed.reading && filled?.value ? { ...typed.reading, ...filled.value, station: draft.station } : null,
      }
    : undefined;
  return { draft, setDraft, choice, error: typed.error ?? filled?.error ?? null, reset: () => setDraft(emptyDraft()) };
}

const shortDate = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/**
 * "Which vehicle was this for?", shown wherever a fuel payment is logged
 * while Fuel & vehicles is on. Optional: the meter and litres can be typed
 * now, or completed later from the add-on.
 */
export function FuelChargeFields({
  form,
  amountMinor,
  date,
  linked,
}: {
  form: ReturnType<typeof useFuelDraft>;
  amountMinor: number;
  date: Date;
  /** The fill-up this payment already has. */
  linked?: FuelEntry | null;
}) {
  const router = useRouter();
  const { colors, mode, radius, space } = useTheme();
  const vehicles = useAppSelector((s) => s.vehicles);
  const { draft, setDraft, error } = form;

  // `vehicles` changes identity on every mini-app write, which refreshes both.
  const fills = useMemo(() => fuelEntryRepo.all(), [vehicles]);
  const match = useMemo(
    () => matchFills([{ id: 'this', amountMinor, date, vehicleId: draft.vehicleId }], fills).get('this') ?? null,
    [amountMinor, date, draft.vehicleId, fills],
  );
  const set = (patch: Partial<FuelDraft>) => setDraft((d) => ({ ...d, ...patch, touched: true }));
  const vehicle = vehicles.find((v) => v.id === draft.vehicleId);
  // A changed amount or date can end the match; its link must not be saved unseen.
  useEffect(() => {
    if (draft.linkFillId && match?.id !== draft.linkFillId) setDraft((d) => ({ ...d, linkFillId: null }));
  }, [draft.linkFillId, match?.id, setDraft]);

  if (linked) {
    const owner = vehicles.find((v) => v.id === linked.vehicleId);
    return (
      <View style={{ gap: space.sm }}>
        <Label>FUEL & VEHICLES</Label>
        <Surface style={{ gap: 2 }}>
          <Text variant="bodyStrong">{owner ? vehicleSummary(owner) : 'Fill-up logged'}</Text>
          <Text variant="caption" tone="secondary">
            {`${linked.odometer.toLocaleString()} ${owner?.odometerUnit ?? 'km'} · ${linked.litres} L`}
          </Text>
        </Surface>
      </View>
    );
  }

  if (vehicles.length === 0) {
    return (
      <View style={{ gap: space.sm }}>
        <Label>FUEL & VEHICLES</Label>
        <Text variant="small" tone="secondary">
          No vehicles yet. This still saves, and waits in Fuel & vehicles to complete.
        </Text>
        <Button label="Add a vehicle" icon="add" variant="secondary" size="sm" onPress={() => router.push('/mini/fuel/vehicle')} />
      </View>
    );
  }

  const linking = match !== null && draft.linkFillId === match.id;
  const matchOwner = match ? vehicles.find((v) => v.id === match.vehicleId) : undefined;
  // As of the payment's own day: completing an old payment is not a step backwards.
  const own = vehicle ? fills.filter((f) => f.vehicleId === vehicle.id) : [];
  const last = lastReadingBy(own, date)?.odometer;
  const typedOdometer = parseOdometer(draft.odometer);
  const conflict = typedOdometer === null ? null : odometerConflict(own, typedOdometer, date);

  return (
    <View style={{ gap: space.sm }}>
      <Label>WHICH VEHICLE WAS THIS FOR?</Label>
      <View accessibilityRole="radiogroup" style={{ gap: space.sm }}>
        {vehicles.map((v) => {
          const on = v.id === draft.vehicleId;
          const wash = washFor(v.color, mode);
          return (
            <Pressable
              key={v.id}
              onPress={() => set({ vehicleId: on ? null : v.id, linkFillId: null })}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={vehicleSummary(v)}
              style={({ pressed }) => ({
                minHeight: 52,
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                padding: space.md,
                borderRadius: radius.md,
                borderWidth: on ? 1.5 : 1,
                borderColor: on ? v.color : colors.hairline,
                backgroundColor: on ? wash : pressed ? colors.surfaceSunken : colors.surface,
              })}
            >
              <Ionicons name={(v.icon as never) ?? 'car-outline'} size={20} color={on ? readableOn(v.color, wash) : colors.inkSecondary} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong">{v.name}</Text>
                <Text variant="caption" tone="secondary">
                  {vehicleSummary(v).slice(v.name.length + 3)}
                </Text>
              </View>
              <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? readableOn(v.color, wash) : colors.inkMuted} />
            </Pressable>
          );
        })}
      </View>

      {match ? (
        <Surface style={{ gap: space.sm }}>
          <Text variant="small">
            {`A ${match.litres} L fill-up${matchOwner ? ` for ${matchOwner.name}` : ''} on ${shortDate(match.filledAt)} has the same cost.${isDistantMatch(date, match) ? ' The date is different, so link it only if it is the same one.' : ''}`}
          </Text>
          <Button
            label={linking ? 'Linked. Tap to undo' : 'It is that fill-up, link it'}
            icon={linking ? 'checkmark-circle' : 'link-outline'}
            variant="secondary"
            size="sm"
            onPress={() => set(linking ? { linkFillId: null } : { linkFillId: match.id, vehicleId: match.vehicleId })}
          />
        </Surface>
      ) : null}

      {vehicle && !draft.linkFillId ? (
        <>
          <Row gap={space.sm} align="flex-start">
            <View style={{ flex: 1 }}>
              <Field
                label={`Meter (${vehicle.odometerUnit})`}
                value={draft.odometer}
                onChangeText={(odometer: string) => set({ odometer })}
                keyboardType="numeric"
                placeholder={last ? `Last: ${last.toLocaleString()}` : 'Optional'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Litres" value={draft.litres} onChangeText={(litres: string) => set({ litres })} keyboardType="decimal-pad" placeholder="Optional" />
            </View>
          </Row>
          {draft.odometer || draft.litres ? (
            <>
              <FillAmountChoice value={draft} onChange={(amount) => set(amount)} />
              <StationFields station={draft.station} onChange={(station) => set({ station })} />
            </>
          ) : null}
          {error ? (
            <Text variant="caption" color={readableOn(colors.danger, colors.canvas)}>
              {error}
            </Text>
          ) : conflict ? (
            <Text variant="caption" color={readableOn(colors.pending, colors.canvas)}>
              {`${conflict.kind === 'below' ? 'Lower' : 'Higher'} than ${conflict.fill.odometer.toLocaleString()} on ${shortDate(conflict.fill.filledAt)}. Check it.`}
            </Text>
          ) : null}
        </>
      ) : null}

      <Text variant="caption" tone="secondary">
        Optional. Leave the meter and litres empty to complete them later in Fuel & vehicles.
      </Text>
    </View>
  );
}
