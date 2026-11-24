import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Switch, View } from 'react-native';
import { BottomSheet, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { AmountField, Field, PillSelect } from '~/shared/components/forms';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { AiScanCard, type ReadOutcome } from '~/features/ai/components/AiScanCard';
import { aiFill, aiFillBlocked } from '~/features/ai/services/aiFill';
import { FillAmountChoice } from '~/features/fuel/components/FillAmountChoice';
import { describeFuelRead, FUEL_PHOTO_FORM } from '~/features/fuel/logic/fuelPhoto';
import { doubtfulTanks, lastReadingBy, odometerConflict, tankWindows } from '~/features/fuel/logic/fuel';
import { StationFields } from '~/features/fuel/components/StationFields';
import {
  syncAllMaintenanceReminders,
  withMaintenanceCheck,
} from '~/features/fuel/services/maintenanceReminders';
import { formatAmountInput, parseAmount } from '~/shared/lib/money';
import { fuelEntryRepo, transactionRepo } from '~/db/repositories';
import { parseLitres, parseOdometer, readFillAmount, stationIn, type FillAmount } from '~/features/fuel/logic/fuelCharge';
import { applyFuelChoice, fuelAmountOf, syncFuelNote } from '~/features/fuel/services/fuelCharges';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { readableOn } from '~/shared/theme';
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
  const [fillAmount, setFillAmount] = useState<FillAmount>(() => ({
    isFullTank: existing?.isFullTank ?? null,
    toppedUp: existing?.toppedUp ?? false,
    extra: existing?.topUpLitres != null ? String(existing.topUpLitres) : '',
  }));
  const [odometerReset, setOdometerReset] = useState(existing?.odometerReset ?? false);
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
    if (v.litres != null) setLitres(String(Math.round(v.litres * 1000) / 1000));
    // The bank's figure is exact; a photo never overrides a payment's amount.
    if (v.total != null && !payment) setAmount(formatAmountInput(String(v.total)));
    if (v.station) setStation(v.station);
    if (v.date) setFilledAt(v.date);
    return { ok: true, note: describeFuelRead(v) };
  }

  const odometerValue = parseOdometer(odometer);
  const litresValue = parseLitres(litres);

  const others = useMemo(
    () => (vehicle ? fuelEntryRepo.byVehicle(vehicle.id).filter((f) => f.id !== existing?.id) : []),
    [vehicle, existing],
  );
  /*
   * An odometer only goes up, so a reading below an earlier day's (or above a
   * later one) is a typo — and one wrong odometer corrupts the km/L of the
   * tanks on both sides of it.
   */
  const lastReading = lastReadingBy(others, filledAt);
  // A new odometer is meant to read lower.
  const conflict = odometerValue === null || odometerReset ? null : odometerConflict(others, odometerValue, filledAt);
  const shortDate = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const odometerWarning = !conflict
    ? null
    : conflict.kind === 'below'
      ? `Lower than ${conflict.fill.odometer.toLocaleString()} on ${shortDate(conflict.fill.filledAt)} — an odometer only goes up. Check the reading or the date.`
      : `Higher than ${conflict.fill.odometer.toLocaleString()} logged later, on ${shortDate(conflict.fill.filledAt)}. Check the reading or the date.`;

  const filled = readFillAmount(fillAmount, litresValue);
  const { isFullTank } = fillAmount;

  /* What saving this would measure, said while it can still be corrected. */
  const tankWarning = useMemo(() => {
    if (odometerValue === null || litresValue === null || isFullTank === null) return null;
    const windows = tankWindows([
      ...others,
      {
        id: existing?.id ?? 'draft',
        odometer: odometerValue,
        litres: litresValue,
        isFullTank,
        toppedUp: filled.value?.toppedUp,
        topUpLitres: filled.value?.topUpLitres,
        odometerReset,
        missedPrevious,
        filledAt,
      },
    ]);
    const doubts = doubtfulTanks(windows);
    const bad = windows.find(
      (w) => doubts.has(w.id) && odometerValue >= w.fromOdometer && odometerValue <= w.fromOdometer + w.distance,
    );
    if (!bad) return null;
    const cause =
      doubts.get(bad.id) === 'low'
        ? `If the fill at ${bad.fromOdometer.toLocaleString()} was not to the brim, choose "Some fuel" on that one.`
        : `If the fill at ${(bad.fromOdometer + bad.distance).toLocaleString()} was not to the brim, choose "Some fuel" on it. If one went unlogged, switch on "I missed logging one".`;
    return `That tank works out to ${bad.efficiency.toFixed(1)} ${vehicle?.odometerUnit ?? 'km'}/L, far from normal. Check the odometer and litres. ${cause}`;
  }, [others, existing, odometerValue, litresValue, isFullTank, filled.value?.toppedUp, filled.value?.topUpLitres, odometerReset, missedPrevious, filledAt, vehicle]);

  const canSave = Boolean(vehicle) && odometerValue !== null && litresValue !== null && filled.value !== null;

  // The sheet takes a moment to leave; a second tap in it would log the fill twice.
  const saved = useRef(false);

  function handleSave() {
    if (saved.current) return;
    if (!vehicle || odometerValue === null || litresValue === null || filled.value === null) return;
    saved.current = true;
    const typedTotal = parseAmount(amount);
    const totalMinor = typedTotal && typedTotal > 0 ? typedTotal : null;

    const fields = {
      vehicleId: vehicle.id,
      odometer: odometerValue,
      litres: litresValue,
      ...filled.value,
      odometerReset,
      missedPrevious,
      totalMinor,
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
          lastReading ? `Last: ${lastReading.odometer.toLocaleString()}` : 'e.g. 47310'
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

      <FillAmountChoice value={fillAmount} onChange={setFillAmount} />
      {isFullTank !== null && filled.error ? (
        <Text variant="caption" color={readableOn(colors.danger, colors.canvas)}>
          {filled.error}
        </Text>
      ) : null}
      {litresValue !== null && vehicle?.tankLitres && litresValue > vehicle.tankLitres * 1.15 ? (
        <Text variant="caption" color={readableOn(colors.pending, colors.canvas)} style={{ fontWeight: '700' }}>
          {`The tank holds about ${vehicle.tankLitres} L. Check the litres.`}
        </Text>
      ) : null}
      {tankWarning ? (
        <Text variant="caption" color={readableOn(colors.pending, colors.canvas)} style={{ fontWeight: '700' }}>
          {tankWarning}
        </Text>
      ) : null}

      <AmountField
        label="What it cost"
        value={amount}
        onChangeText={setAmount}
        currency={currency}
        hero={false}
      />

      <StationFields station={station} onChange={setStation} />

      <Surface style={{ gap: space.md }}>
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

        <Row justify="space-between" align="center">
          <View style={{ flex: 1, paddingRight: space.md }}>
            <Text variant="body">Odometer was replaced or reset</Text>
            <Text variant="caption" tone="muted">
              Measuring starts again from this reading, and older readings stay as they are.
            </Text>
          </View>
          <Switch
            value={odometerReset}
            onValueChange={setOdometerReset}
            accessibilityLabel="Odometer was replaced or reset"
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
