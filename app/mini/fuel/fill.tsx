import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { Image, Pressable, View } from 'react-native';
import {
  Button,
  DetailRow,
  Divider,
  Empty,
  GradientButton,
  Label,
  Row,
  Surface,
  Text,
} from '~/shared/components/ui';
import { Screen } from '~/shared/components/Screen';
import { isImagePath, useDocumentViewer } from '~/shared/components/DocumentViewer';
import { clickOffSpread, doubtfulTanks, fillDetail, fillProblems, odometerConflict, tankFills, tankWindows } from '~/features/fuel/logic/fuel';
import { PROBLEM_TEXT } from '~/features/fuel/components/fillProblemText';
import { formatLitres } from '~/features/fuel/logic/fuelCharge';
import { fuelAmountOf } from '~/features/fuel/services/fuelCharges';
import { syncAllMaintenanceReminders } from '~/features/fuel/services/maintenanceReminders';
import { fuelEntryRepo, transactionRepo, vehicleServiceRepo } from '~/db/repositories';
import { resolveImageUri } from '~/shared/lib/imageCache';
import { formatMoney } from '~/shared/lib/money';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { readableOn } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

const shortDate = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fillKind = (fill: { isFullTank: boolean; toppedUp?: boolean | null }) =>
  !fill.isFullTank ? 'Some fuel' : fill.toppedUp ? 'Full, topped up' : 'Full tank';
const longDate = (date: Date) =>
  date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/**
 * One fill-up in full, and the sum behind its km/L.
 *
 * The sum is the point. Distance since the last fill divided by the litres of
 * this one is the figure people expect, and for a part-fill it is wrong: the
 * car also ran on what was already in the tank. So the tank is laid out fill by
 * fill, and that difference is said in words.
 */
export default function FuelFillScreen() {
  const { colors, space, radius } = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const vehicles = useAppSelector((s) => s.vehicles);
  const history = useAppSelector((s) => s.history);
  const { refreshMiniAppData } = useAppActions();
  const { open, viewer } = useDocumentViewer();

  // `vehicles` changes on every fuel write, `history` when a payment is edited.
  const data = useMemo(() => {
    const row = id ? fuelEntryRepo.byId(id) : null;
    if (!row) return null;
    const fills = fuelEntryRepo.byVehicle(row.vehicleId);
    const detail = fillDetail(fills, row.id);
    if (!detail) return null;
    const payment = row.transactionId ? transactionRepo.byId(row.transactionId) : null;
    // A garage visit is a reading too, and can be the one with the wrong date.
    const readings = [
      ...fills.filter((f) => f.id !== row.id).map((f) => ({ odometer: f.odometer, filledAt: f.filledAt, odometerReset: f.odometerReset, what: 'fill-up' })),
      ...vehicleServiceRepo
        .byVehicle(row.vehicleId)
        .flatMap((s) => (s.odometer != null ? [{ odometer: s.odometer, filledAt: s.servicedAt, what: 'service' }] : [])),
    ];
    return {
      ...detail,
      payment,
      conflict: row.odometerReset ? null : odometerConflict(readings, row.odometer, row.filledAt),
      members: detail.window ? tankFills(fills, detail.window) : [],
      opener: fills.find((f) => f.id === detail.window?.fromId) ?? null,
      problem: fillProblems(fills, vehicles.find((v) => v.id === row.vehicleId)?.tankLitres).get(row.id),
      spread: detail.window ? clickOffSpread(detail.window) : null,
      doubt: detail.window ? doubtfulTanks(tankWindows(fills)).get(detail.window.id) : undefined,
    };
  }, [id, vehicles, history]);

  if (!data) {
    return (
      <Screen title="Fill-up" onBack={() => router.back()}>
        <Empty icon="water-outline" title="Fill-up not found" message="It may have been deleted." />
      </Screen>
    );
  }

  const { fill, previous, sincePrevious, window, role, usedSincePrevious, payment, conflict, members, opener, doubt, problem, spread } = data;
  const vehicle = vehicles.find((v) => v.id === fill.vehicleId);
  const unit = vehicle?.odometerUnit ?? 'km';
  const distance = (value: number) => `${value.toLocaleString()} ${unit}`;
  const warn = readableOn(colors.pending, colors.canvas);
  const photo = resolveImageUri(fill.imageUri);
  const paidOtherDay = payment !== null && payment.date.toDateString() !== fill.filledAt.toDateString();
  const fromTank = usedSincePrevious === null ? 0 : usedSincePrevious - fill.litres;
  // The shortcut people expect, explained only where it gives a different answer.
  const shortcut = !fill.isFullTank && sincePrevious ? (sincePrevious / fill.litres).toFixed(1) : null;
  const explainShortcut = shortcut !== null && shortcut !== window?.efficiency.toFixed(1);

  function takePaymentDate() {
    if (!payment) return;
    fuelEntryRepo.update(fill.id, { filledAt: payment.date });
    refreshMiniAppData();
    void syncAllMaintenanceReminders(vehicles);
  }

  const status = {
    closes: 'Measured at this full tank',
    counted: window ? `Counted in the tank filled at ${distance(window.fromOdometer + window.distance)}` : '',
    waiting: 'These litres are counted at the next full tank',
    start: 'Measuring starts from this full tank',
    duplicate: 'A second copy of another fill-up, so it is not counted',
    unmeasured: 'Added before measuring started, so it is not in a km/L',
  }[role];

  return (
    <Screen
      title="Fill-up details"
      onBack={() => router.back()}
      footer={
        <GradientButton
          label="Edit fill-up"
          icon="create-outline"
          onPress={() => router.push(`/mini/fuel/entry?id=${fill.id}`)}
        />
      }
    >
      <Surface style={{ gap: space.xs }}>
        <Label>{`${vehicle?.name ?? 'Fill-up'} · ${fillKind(fill)}`}</Label>
        <Row gap={space.sm} align="baseline">
          <Text variant="hero">{window ? window.efficiency.toFixed(1) : formatLitres(fill.litres)}</Text>
          <Text variant="body" tone="secondary">
            {window ? `${unit}/L` : 'L'}
          </Text>
        </Row>
        <Text variant="caption" tone="secondary">
          {status}
        </Text>
        {doubt ? (
          <Row gap={6} align="center">
            <Ionicons name="alert-circle-outline" size={14} color={warn} />
            <Text variant="caption" color={warn} style={{ flex: 1, fontWeight: '700' }}>
              {doubt === 'low'
                ? 'Too low to be real. The fill it starts from was probably not to the brim.'
                : 'Too high to be real. This tank was probably not to the brim, or a fill went unlogged.'}
            </Text>
          </Row>
        ) : null}
      </Surface>

      {problem ? (
        <Surface style={{ borderColor: colors.pending }}>
          <Row gap={space.sm} align="center">
            <Ionicons name="alert-circle-outline" size={17} color={warn} />
            <Text variant="small" style={{ flex: 1 }}>
              {`Check this fill-up: ${PROBLEM_TEXT[problem]}`}
            </Text>
          </Row>
        </Surface>
      ) : null}

      {window && opener ? (
        <View style={{ gap: space.sm }}>
          <Label>HOW IT IS WORKED OUT</Label>
          <Surface padded={false}>
            {[opener, ...members].map((f, i) => (
              <View key={f.id}>
                {i > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <Pressable
                  disabled={f.id === fill.id}
                  onPress={() => router.push(`/mini/fuel/fill?id=${f.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Fill-up at ${f.odometer} ${unit}`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    paddingHorizontal: space.lg,
                    paddingVertical: space.md,
                    backgroundColor: pressed || f.id === fill.id ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <Ionicons name={f.isFullTank ? 'water' : 'water-outline'} size={17} color={colors.inkSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text variant="bodyStrong">{distance(f.odometer)}</Text>
                    <Text variant="caption" tone="secondary">
                      {`${shortDate(f.filledAt)} · ${fillKind(f)}${f.id === fill.id ? ' · This fill-up' : ''}`}
                    </Text>
                  </View>
                  <Text variant={i === 0 ? 'caption' : 'figure'} tone={i === 0 ? 'secondary' : 'ink'}>
                    {i === 0 ? 'Start' : `+ ${formatLitres(f.litres)} L`}
                  </Text>
                </Pressable>
              </View>
            ))}
            <Divider />
            <DetailRow label="Distance driven" value={distance(window.distance)} />
            {window.startExtra || window.endExtra ? (
              <DetailRow label="Litres added" value={`${formatLitres(window.addedLitres)} L`} />
            ) : null}
            {window.startExtra ? (
              <DetailRow label="Extra in the tank at the start" value={`+ ${formatLitres(window.startExtra)} L`} />
            ) : null}
            {window.endExtra ? (
              <DetailRow label="Extra left for the next tank" value={`- ${formatLitres(window.endExtra)} L`} />
            ) : null}
            <DetailRow label="Fuel used" value={`${formatLitres(window.litres)} L`} />
            <DetailRow
              label={`${window.distance.toLocaleString()} ÷ ${formatLitres(window.litres)}`}
              value={`${window.efficiency.toFixed(2)} ${unit}/L`}
            />
            {window.costMinor !== null ? (
              <>
                <DetailRow label="Fuel cost" value={formatMoney(window.costMinor)} />
                <DetailRow
                  label={`Cost per ${unit}`}
                  value={formatMoney(Math.round(window.costMinor / window.distance), { showDecimals: true })}
                />
              </>
            ) : null}
          </Surface>
          <Text variant="caption" tone="secondary">
            {`Exact when the tank was full at both ${distance(window.fromOdometer)} and ${distance(window.fromOdometer + window.distance)}. If either was not, open it and choose Some fuel.`}
            {window.approximate ? ' Approximate: a top-up after the click was not measured.' : ''}
            {spread
              ? ` A short tank is also sensitive to the pump's click-off: 1 L more or less would read ${spread.low.toFixed(1)} to ${spread.high.toFixed(1)}.`
              : ''}
          </Text>
        </View>
      ) : null}

      {explainShortcut && sincePrevious ? (
        <View style={{ gap: space.sm }}>
          <Label>{`WHY NOT ${shortcut} ${unit}/L`}</Label>
          <Surface>
            <Text variant="small" tone="secondary">
              {`${distance(sincePrevious)} ÷ ${formatLitres(fill.litres)} L divides by what was added here, not by what was burned. `}
              {usedSincePrevious === null
                ? role === 'waiting'
                  ? 'How much was burned is only known at the next full tank.'
                  : 'How much was burned is unknown, because there is no measured full tank before this fill.'
                : fromTank >= 0
                  ? `That drive used about ${usedSincePrevious.toFixed(1)} L: the ${formatLitres(fill.litres)} L added here, and about ${fromTank.toFixed(1)} L that was already in the tank.`
                  : `That drive used about ${usedSincePrevious.toFixed(1)} L. The other ${(-fromTank).toFixed(1)} L added here stayed in the tank for the drive after it.`}
            </Text>
          </Surface>
        </View>
      ) : null}

      {conflict ? (
        <Surface style={{ borderColor: colors.pending }}>
          <Row gap={space.sm} align="center">
            <Ionicons name="alert-circle-outline" size={17} color={warn} />
            <Text variant="small" style={{ flex: 1 }}>
              {`The dates disagree: ${distance(fill.odometer)} on ${shortDate(fill.filledAt)}, but the ${conflict.fill.what} on ${shortDate(conflict.fill.filledAt)} says ${distance(conflict.fill.odometer)}. One of the two dates or readings is wrong.`}
            </Text>
          </Row>
        </Surface>
      ) : null}

      {paidOtherDay && payment ? (
        <Surface style={{ gap: space.sm, borderColor: colors.pending }}>
          <Row gap={space.sm} align="center">
            <Ionicons name="calendar-outline" size={17} color={warn} />
            <Text variant="small" style={{ flex: 1 }}>
              {`Paid on ${shortDate(payment.date)}, but this fill-up is dated ${shortDate(fill.filledAt)}.`}
            </Text>
          </Row>
          <Button label={`Change to ${shortDate(payment.date)}`} variant="secondary" size="sm" onPress={takePaymentDate} />
        </Surface>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Label>THIS FILL-UP</Label>
        <Surface padded={false}>
          <DetailRow label="Date" value={longDate(fill.filledAt)} />
          <DetailRow label="Odometer" value={distance(fill.odometer)} />
          <DetailRow
            label="Since the previous fill"
            value={previous && sincePrevious !== null ? distance(sincePrevious) : 'First on record'}
            muted={!previous}
          />
          <DetailRow label="Litres added" value={`${formatLitres(fill.litres)} L`} />
          <DetailRow label="Filled" value={fillKind(fill)} />
          <DetailRow label="Cost" value={fill.totalMinor ? formatMoney(fill.totalMinor) : 'Not set'} muted={!fill.totalMinor} />
          <DetailRow
            label="Price per litre"
            value={fill.totalMinor ? formatMoney(Math.round(fill.totalMinor / fill.litres), { showDecimals: true }) : 'Not set'}
            muted={!fill.totalMinor}
          />
          {fill.topUpLitres ? <DetailRow label="After the auto-stop" value={`${formatLitres(fill.topUpLitres)} L`} /> : null}
          {fill.odometerReset ? <DetailRow label="Odometer" value="Replaced or reset before this" /> : null}
          <DetailRow label="Station" value={fill.station ?? 'Not set'} muted={!fill.station} />
          {fill.missedPrevious ? <DetailRow label="Before this" value="A fill-up was not logged" /> : null}
          {fill.note ? <DetailRow label="Note" value={fill.note} /> : null}
        </Surface>
      </View>

      <View style={{ gap: space.sm }}>
        <Label>PAYMENT</Label>
        <Surface padded={false}>
          {payment ? (
            <>
              <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
                <Text variant="bodyStrong">{payment.name === 'SMS transaction' ? 'Fuel payment' : payment.name}</Text>
              </View>
              <DetailRow label="Paid" value={formatMoney(fuelAmountOf(payment))} />
              <DetailRow label="On" value={longDate(payment.date)} />
            </>
          ) : (
            <DetailRow label="Linked transaction" value="Not set" muted />
          )}
        </Surface>
      </View>

      {photo && fill.imageUri ? (
        <View style={{ gap: space.sm }}>
          <Label>PHOTO</Label>
          <Pressable
            onPress={() =>
              open({
                id: fill.id,
                title: `${vehicle?.name ?? 'Fuel'} · fill-up`,
                imageUri: fill.imageUri,
                documentDate: fill.filledAt,
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Open the fill-up photo"
          >
            {isImagePath(photo) ? (
              <Image source={{ uri: photo }} style={{ width: '100%', height: 200, borderRadius: radius.lg }} />
            ) : (
              // The scan card takes a PDF receipt too, which an Image draws as a blank box.
              <Surface>
                <Row gap={space.sm} align="center">
                  <Ionicons name="document-text-outline" size={18} color={colors.inkSecondary} />
                  <Text variant="body">Open the receipt</Text>
                </Row>
              </Surface>
            )}
          </Pressable>
        </View>
      ) : null}
      {viewer}
    </Screen>
  );
}
