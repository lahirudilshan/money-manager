import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { BottomSheet, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { AmountField, Field, PillSelect } from '~/shared/components/forms';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { AiScanCard, type ReadOutcome } from '~/features/ai/components/AiScanCard';
import { aiFill, aiFillBlocked } from '~/features/ai/services/aiFill';
import { describeFuelRead, FUEL_PHOTO_FORM } from '~/features/fuel/logic/fuelPhoto';
import { FUEL_STATIONS } from '~/features/fuel/logic/fuelStations';
import {
  syncAllMaintenanceReminders,
  withMaintenanceCheck,
} from '~/features/fuel/services/maintenanceReminders';
import { formatAmountInput, parseAmount } from '~/shared/lib/money';
import { fuelEntryRepo, transactionRepo } from '~/db/repositories';
import { stationIn } from '~/features/fuel/logic/fuelCharge';
import { applyFuelChoice, fuelAmountOf, syncFuelNote } from '~/features/fuel/services/fuelCharges';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Log one visit to the pump — or correct one already logged.
 *
 * `Filled the tank` is the field that matters most and is therefore explained
 * rather than left as a bare switch: whether the tank was brimmed is what makes
 * the next consumption figure measurable at all (see core/fuel.ts).
 *
 * Add and edit are ONE screen, reached with or without an `id`. They ask for
 * exactly the same seven fields against the same validation, and keeping them
 * apart would mean two forms drifting out of step — the edit form quietly
 * missing a switch that decides whether a tank is measurable at all.
 */
export default function FuelEntryScreen() {
  const { colors, space } = useTheme();
  const closeModal = useModalClose();
  const router = useRouter();
  const vehicles = useAppSelector((s) => s.vehicles);
  const currency = useAppSelector((s) => s.currency);
  const { refreshBoard, refreshMiniAppData } = useAppActions();
  const { vehicle: vehicleId, id: entryId, txn: transactionId } = useLocalSearchParams<{
    vehicle?: string;
    id?: string;
    /** The fuel payment this fill-up completes. */
    txn?: string;
  }>();

  /*
   * Read once, on mount, and never again.
   *
   * Re-reading on every render would overwrite what is being typed each time
   * the store changes underneath — the row in the database is the value the
   * user is in the middle of replacing.
   */
  const existing = useMemo(
    () => (entryId ? fuelEntryRepo.byId(entryId) : transactionId ? fuelEntryRepo.byTransaction(transactionId) : null),
    [entryId, transactionId],
  );
  const editing = existing !== null;
  const payment = useMemo(() => {
    if (existing || !transactionId) return null;
    const row = transactionRepo.byId(transactionId);
    return row ? { row, amountMinor: fuelAmountOf(row) } : null;
  }, [existing, transactionId]);
  // A payment with no vehicle yet makes the user choose: a guess would put the bike's fuel on the car.
  const [chosenVehicleId, setChosenVehicleId] = useState<string | null>(
    () => payment?.row.vehicleId ?? (vehicles.length === 1 ? vehicles[0].id : null),
  );

  // When editing, the row's OWN vehicle wins over the query param — the entry
  // being corrected belongs where it was logged, not wherever the list was.
  const vehicle = useMemo(
    () =>
      payment
        ? vehicles.find((v) => v.id === chosenVehicleId)
        : (vehicles.find((v) => v.id === (existing?.vehicleId ?? vehicleId)) ?? vehicles[0]),
    [vehicles, vehicleId, existing, payment, chosenVehicleId],
  );

  const [odometer, setOdometer] = useState(() =>
    existing ? String(existing.odometer) : '',
  );
  const [litres, setLitres] = useState(() => (existing ? String(existing.litres) : ''));
  const [amount, setAmount] = useState(() =>
    existing?.totalMinor != null
      ? formatAmountInput(String(existing.totalMinor / 100))
      : payment
        ? formatAmountInput(String(payment.amountMinor / 100))
        : '',
  );
  const [station, setStation] = useState(
    existing?.station ?? (payment ? (stationIn(`${payment.row.name} ${payment.row.note ?? ''}`) ?? '') : ''),
  );
  const [isFullTank, setIsFullTank] = useState(existing?.isFullTank ?? true);
  const [missedPrevious, setMissedPrevious] = useState(existing?.missedPrevious ?? false);
  const [imageUri, setImageUri] = useState<string | null>(existing?.imageUri ?? null);
  /*
   * When the tank was filled — not when it was typed in. Fill-ups are often
   * logged later from the slip, and every "km a day" and "due in ~8 weeks" is
   * worked out from these dates.
   */
  const [filledAt, setFilledAt] = useState<Date>(() => existing?.filledAt ?? payment?.row.date ?? new Date());

  /** Fill only what the photo shows; leave what the user typed for the rest. */
  async function readPhoto(uri: string): Promise<ReadOutcome> {
    const result = await aiFill({
      form: FUEL_PHOTO_FORM,
      documentKind: 'a fuel pump display, a fuel receipt, or a vehicle dashboard showing the odometer',
      purpose: 'The form logs one fill-up at a fuel station.',
      fileUri: uri,
      live: {
        title: 'Reading your fill-up photo',
        subtitle: vehicle?.name ?? 'Fuel',
        expectedSeconds: 12,
        done: {
          title: 'Fill-up read',
          body: 'The odometer, litres and price are filled in. Open Dayly to check and save.',
        },
        failed: { title: 'Could not read the photo', body: 'Open Dayly to try again or type it in.' },
      },
    });
    if (!result.ok) return result;
    const v = result.values;
    if (v.odometer != null) setOdometer(String(Math.round(v.odometer)));
    if (v.litres != null) setLitres(String(Math.round(v.litres * 100) / 100));
    if (v.total != null) setAmount(formatAmountInput(String(v.total)));
    if (v.station) setStation(v.station);
    if (v.date) setFilledAt(v.date);
    return { ok: true, note: describeFuelRead(v) };
  }

  const odometerValue = Number.parseFloat(odometer.replace(/,/g, ''));
  // A decimal comma ("33,8") is how many keyboards type litres; parseFloat would read 33.
  const litresValue = Number.parseFloat(litres.replace(',', '.'));

  /*
   * The readings either side of this fill, by date. An odometer only goes up,
   * so a reading below an earlier fill (or above a later one) is a typo — and
   * one wrong odometer corrupts the km/L of the tanks on both sides of it.
   */
  const neighbours = useMemo(() => {
    if (!vehicle) return { before: null, after: null };
    const others = fuelEntryRepo.byVehicle(vehicle.id).filter((f) => f.id !== existing?.id);
    const before = others
      .filter((f) => f.filledAt.getTime() <= filledAt.getTime())
      .reduce<(typeof others)[number] | null>((best, f) => (!best || f.odometer > best.odometer ? f : best), null);
    const after = others
      .filter((f) => f.filledAt.getTime() > filledAt.getTime())
      .reduce<(typeof others)[number] | null>((best, f) => (!best || f.odometer < best.odometer ? f : best), null);
    return { before, after };
  }, [vehicle, existing, filledAt]);
  const shortDate = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const odometerWarning = !Number.isFinite(odometerValue)
    ? null
    : neighbours.before && odometerValue < neighbours.before.odometer
      ? `Lower than ${neighbours.before.odometer.toLocaleString()} on ${shortDate(neighbours.before.filledAt)} — an odometer only goes up. Check the reading or the date.`
      : neighbours.after && odometerValue > neighbours.after.odometer
        ? `Higher than ${neighbours.after.odometer.toLocaleString()} logged later, on ${shortDate(neighbours.after.filledAt)}. Check the reading or the date.`
        : null;
  const canSave =
    Boolean(vehicle) && Number.isFinite(odometerValue) && Number.isFinite(litresValue) && litresValue > 0;

  function handleSave() {
    if (!vehicle || !canSave) return;
    const totalMinor = parseAmount(amount);

    const fields = {
      vehicleId: vehicle.id,
      odometer: odometerValue,
      litres: litresValue,
      isFullTank,
      missedPrevious,
      totalMinor: totalMinor ?? null,
      pricePerLitreMinor: totalMinor ? Math.round(totalMinor / litresValue) : null,
      station: station.trim() || null,
      imageUri,
    };

    // Bracketed by a maintenance check: a new odometer reading is what pushes
    // the oil change or the brake fluid into "due", and that is announced now.
    withMaintenanceCheck(vehicle, () => {
      if (existing) {
        // The date only moves when the user changes it, so a corrected litre
        // count does not reorder the log.
        fuelEntryRepo.update(existing.id, { ...fields, filledAt });
      } else {
        fuelEntryRepo.create({ ...fields, filledAt, transactionId: payment?.row.id ?? null });
      }
    });
    const paidBy = payment?.row.id ?? existing?.transactionId;
    if (paidBy) {
      applyFuelChoice(paidBy, { vehicleId: vehicle.id });
      refreshBoard();
    }

    refreshMiniAppData();
    router.back();
  }

  function handleDelete() {
    if (!existing) return;
    Alert.alert(
      'Delete this fill-up?',
      /* Naming the consequence, because it is not local to this row: every
         consumption figure is measured BETWEEN fills, so removing one merges
         two windows into a longer one and changes the km/L either side. */
      'Removing it also changes the mileage measured either side of it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            fuelEntryRepo.remove(existing.id);
            if (existing.transactionId) {
              // The payment is back to waiting for its reading.
              syncFuelNote(existing.transactionId);
              refreshBoard();
            }
            refreshMiniAppData();
            // The odometer may have just gone back down — the reminders move with it.
            void syncAllMaintenanceReminders(vehicles);
            router.back();
          },
        },
      ],
    );
  }

  const unit = vehicle?.odometerUnit ?? 'km';

  return (
    <BottomSheet
      visible
      asRoute
      onClose={closeModal}
      title={editing ? 'Edit fill-up' : 'Log a fill-up'}
      eyebrow={vehicle?.name}
      icon="water-outline"
      iconColor={vehicle?.color ?? colors.accent}
      scroll
      footer={
        <GradientButton
          label={editing ? 'Save changes' : 'Save fill-up'}
          icon="checkmark"
          onPress={handleSave}
          disabled={!canSave}
        />
      }
    >
      {payment ? (
        <PillSelect
          label="Which vehicle"
          options={vehicles.map((v) => ({ key: v.id, label: v.name }))}
          selectedKey={chosenVehicleId ?? ''}
          onSelect={setChosenVehicleId}
        />
      ) : null}

      {/*
        The photo comes first: one shot of the pump, the receipt or the dash
        fills the fields below it (AI, when switched on). Without AI it is still
        worth keeping — the odometer exists only on the dash at the moment of
        filling, and a shot of it lets a mistyped reading be corrected months
        on, where a wrong one silently corrupts every consumption figure after.
      */}
      <AiScanCard
        label="PHOTO"
        title="Snap the pump or the dash"
        hint="AI fills in the odometer, litres, price and station from whatever the photo shows."
        value={imageUri}
        onChange={setImageUri}
        onRead={readPhoto}
        hasData={Boolean(odometer || litres || amount)}
        viewTitle={vehicle ? `${vehicle.name} · fill-up` : 'Fill-up photo'}
        viewDate={filledAt}
        deleteOnReplace={!editing}
      />

      <DatePickerField label="Filled on" value={filledAt} onChange={setFilledAt} />

      <Field
        label={`Odometer (${unit})`}
        value={odometer}
        onChangeText={setOdometer}
        keyboardType="numeric"
        // The keyboard would cover the scan card; only jump to typing when AI is off.
        autoFocus={!editing && !payment && aiFillBlocked() !== null}
        // Last reading, so the number to beat is in view while typing.
        placeholder={
          neighbours.before ? `Last: ${neighbours.before.odometer.toLocaleString()}` : 'e.g. 47310'
        }
      />
      {odometerWarning ? (
        <Text variant="caption" color={colors.pending} style={{ fontWeight: '700', marginTop: -8 }}>
          {odometerWarning}
        </Text>
      ) : null}

      <Field
        label="Litres"
        value={litres}
        onChangeText={setLitres}
        placeholder="e.g. 33.8"
        keyboardType="decimal-pad"
      />

      <AmountField
        label="What it cost"
        value={amount}
        onChangeText={setAmount}
        currency={currency}
        hero={false}
      />

      {/* A fixed list rather than free text: the station is only useful if it
          is spelled the same way every time, and a typed field accumulates
          "Ceypetco"/"CEYPETCO"/"ceypetco " over a year of fill-ups. */}
      <PillSelect
        label="Station"
        options={FUEL_STATIONS.map((s) => ({ key: s.name, label: s.name }))}
        selectedKey={station}
        onSelect={(key) => setStation(key === station ? '' : key)}
      />


      <Surface style={{ gap: space.md }}>
        <Row justify="space-between" align="center">
          <View style={{ flex: 1, paddingRight: space.md }}>
            <Text variant="body">Filled the tank</Text>
            <Text variant="caption" tone="muted">
              Consumption can only be measured between two brim-full tanks. A part-fill still counts
              toward the next one.
            </Text>
          </View>
          <Switch value={isFullTank} onValueChange={setIsFullTank} accessibilityLabel="Filled the tank" />
        </Row>

        <Row justify="space-between" align="center">
          <View style={{ flex: 1, paddingRight: space.md }}>
            <Text variant="body">I missed logging one</Text>
            <Text variant="caption" tone="muted">
              Breaks the chain, so a stretch with unrecorded fuel is not reported as a great tank.
            </Text>
          </View>
          <Switch
            value={missedPrevious}
            onValueChange={setMissedPrevious}
            accessibilityLabel="Missed a previous fill-up"
          />
        </Row>
      </Surface>

      {/* Far from Save, and only when there is something to delete. */}
      {editing ? (
        <Pressable
          onPress={handleDelete}
          accessibilityRole="button"
          accessibilityLabel="Delete this fill-up"
          style={({ pressed }) => ({
            alignItems: 'center',
            paddingVertical: space.md,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text variant="small" color={colors.danger} style={{ fontWeight: '600' }}>
            Delete this fill-up
          </Text>
        </Pressable>
      ) : null}
    </BottomSheet>
  );
}
