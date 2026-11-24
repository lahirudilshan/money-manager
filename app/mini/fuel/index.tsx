import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { Divider, Empty, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { Screen } from '~/shared/components/Screen';
import { againstAverage, chartScale, doubtfulTanks, efficiencyBand, fuelStats, litresPer100, openTank, fillProblems, isImpossible, tankFills, tankWindows, type FuelFill } from '~/features/fuel/logic/fuel';
import { FuelToComplete } from '~/features/fuel/components/FuelToComplete';
import { formatLitres } from '~/features/fuel/logic/fuelCharge';
import { BAND_LABEL, bandColor, bandInk } from '~/features/fuel/components/efficiencyColor';
import { PROBLEM_TEXT } from '~/features/fuel/components/fillProblemText';
import { countdown, describeDueShort } from '~/features/fuel/logic/maintenance';
import { vehicleMaintenancePlan } from '~/features/fuel/services/maintenanceReminders';
import { formatMoney } from '~/shared/lib/money';
import { fuelEntryRepo } from '~/db/repositories';
import { useAppSelector } from '~/store/useAppStore';
import { resolveImageUri } from '~/shared/lib/imageCache';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Points of bar for each percent of the scale. */
const BAR_SCALE = 0.72;
/** The tallest bar, with room for the figure above it. */
const PLOT_HEIGHT = 92;
const COLUMN_GAP = 6;

/**
 * The fuel mini app's home: one vehicle at a time, with its real numbers.
 *
 * Scoped to a single vehicle throughout, because every figure here is
 * meaningless otherwise — a car at 22 km/l and a motorbike at 45 averaged
 * together produce a number describing neither (see core/fuel.ts).
 */
export default function FuelHome() {
  const { colors, mode, radius, space } = useTheme();
  // A light grey in both themes: the faint ink reads as dark grey on the dark card.
  const averageColor = mode === 'dark' ? colors.inkSecondary : colors.inkFaint;
  const router = useRouter();
  // Only the vehicle list: a bare store subscription re-rendered this screen on
  // every write anywhere in the app.
  const vehicles = useAppSelector((s) => s.vehicles);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const vehicle = vehicles.find((v) => v.id === selectedId) ?? vehicles[0];

  /*
   * Read straight from the repositories rather than through the store.
   *
   * Fill-ups are mini-app data: holding them in the global store would load
   * them on every launch for the majority who never enable this. `state.vehicles`
   * changes whenever anything here is written, which is what re-runs the memo.
   */
  const fills = useMemo<FuelFill[]>(() => {
    if (!vehicle) return [];
    return fuelEntryRepo.byVehicle(vehicle.id).map((row) => ({
      id: row.id,
      odometer: row.odometer,
      litres: row.litres,
      isFullTank: row.isFullTank,
      missedPrevious: row.missedPrevious,
      filledAt: row.filledAt,
      totalMinor: row.totalMinor,
      transactionId: row.transactionId,
      toppedUp: row.toppedUp,
      topUpLitres: row.topUpLitres,
      odometerReset: row.odometerReset,
    }));
  }, [vehicle, vehicles]);

  const maintenance = useMemo(
    () => (vehicle ? vehicleMaintenancePlan(vehicle) : null),
    [vehicle, vehicles],
  );

  // The row's count is what's overdue — the one number worth opening this for.
  const overdueCount = maintenance?.counts.overdue ?? 0;
  const maintenanceLabel = maintenance ? (overdueCount > 0 ? `${overdueCount} overdue` : 'None overdue') : undefined;

  const stats = useMemo(() => fuelStats(fills), [fills]);
  const windows = useMemo(() => tankWindows(fills), [fills]);
  const problems = useMemo(() => fillProblems(fills, vehicle?.tankLitres), [fills, vehicle]);
  const open = useMemo(() => openTank(fills), [fills]);
  const doubts = useMemo(() => doubtfulTanks(windows), [windows]);
  const unit = vehicle?.odometerUnit ?? 'km';
  const odometerNow = maintenance?.currentOdometer ?? stats.latestOdometer;

  // The same green, amber and red as its bar.
  const latestColor = bandInk(efficiencyBand(stats.latestEfficiency ?? 0, stats.averageEfficiency), colors);

  const num = (value: number | null, digits = 1) => (value === null ? '—' : value.toFixed(digits));

  /** How far the latest tank sits from this vehicle's own average. */
  const vsAverage = againstAverage(stats.latestEfficiency, stats.averageEfficiency);

  /**
   * Columns for the trend chart — at most the last eight tanks, oldest first.
   *
   * Heights are scaled between the worst and best tank rather than from zero:
   * one vehicle's tanks all sit within a few km/L of each other, so a zero-based
   * axis draws eight near-identical bars and hides the very variation the chart
   * is for. The axis is labelled underneath so the non-zero baseline is stated
   * rather than implied.
   */
  const chart = useMemo(() => {
    const recent = windows.filter((w) => !isImpossible(w)).slice(-8);
    if (recent.length === 0) return { columns: [], averageHeight: null };

    const scale = chartScale(recent.map((w) => w.efficiency), stats.averageEfficiency);
    const columns = recent.map((w, index) => ({
      id: w.id,
      efficiency: w.efficiency,
      height: scale(w.efficiency) * BAR_SCALE,
      label: w.to.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }),
      doubtful: doubts.has(w.id),
      band: efficiencyBand(w.efficiency, stats.averageEfficiency),
      isBest: w.efficiency === stats.bestEfficiency,
      isLatest: index === recent.length - 1,
    }));
    const averageHeight = stats.averageEfficiency === null ? null : scale(stats.averageEfficiency) * BAR_SCALE;
    return { columns, averageHeight };
  }, [windows, doubts, stats.averageEfficiency]);
  // The chart is scaled to the tanks it shows, not to lifetime best and worst.
  const shown = chart.columns.map((c) => c.efficiency);

  if (vehicles.length === 0) {
    return (
      <Screen title="Fuel & vehicles" onBack={() => router.back()}>
        <FuelToComplete />
        <Empty
          icon="car-sport-outline"
          title="No vehicles yet"
          message="Add a vehicle, then log a fill-up each time you visit the pump. Real consumption appears after the second full tank."
          actionLabel="Add a vehicle"
          onAction={() => router.push('/mini/fuel/vehicle')}
        />
      </Screen>
    );
  }

  return (
    <Screen
      title={vehicle?.name ?? 'Fuel & vehicles'}
      onBack={() => router.back()}
      footer={
        <GradientButton
          label="Log a fill-up"
          icon="add"
          onPress={() => router.push(`/mini/fuel/entry?vehicle=${vehicle?.id}`)}
        />
      }
    >
      {/* Vehicle switcher — only when there is a choice to make. */}
      {vehicles.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}
        >
          {vehicles.map((v) => {
            const active = v.id === vehicle?.id;
            return (
              <Pressable
                key={v.id}
                onPress={() => setSelectedId(v.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingVertical: 8,
                  paddingHorizontal: space.md,
                  borderRadius: 999,
                  borderWidth: 1.5,
                  borderColor: active ? v.color : colors.hairline,
                  backgroundColor: active ? `${v.color}14` : colors.surface,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                {resolveImageUri(v.imageUri) ? (
                  <Image
                    source={{ uri: resolveImageUri(v.imageUri)! }}
                    style={{ width: 18, height: 18, borderRadius: 5 }}
                  />
                ) : (
                  <Ionicons name={(v.icon as never) ?? 'car-outline'} size={15} color={v.color} />
                )}
                <Text variant="small" style={{ fontWeight: active ? '700' : '500' }}>
                  {v.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <FuelToComplete />

      {/*
        The headline: what this tank actually did.

        Tank-to-tank leads because it is the only honest per-fill figure. The
        average sits beside it because one tank alone says little — a week of
        motorway driving flatters any vehicle.
      */}
      <Surface style={{ gap: space.md }}>
        <View style={{ gap: 2 }}>
          <Label>LATEST TANK</Label>
          <Row gap={space.sm} align="baseline">
            <Text variant="hero" color={vehicle?.color ?? colors.ink}>
              {num(stats.latestEfficiency)}
            </Text>
            <Text variant="body" tone="muted">
              {unit}/L
            </Text>
          </Row>
          {/*
            How this tank compares to the vehicle's own average.

            A bare "12.4 km/L" is only meaningful to someone who already knows
            what this car normally does — which is precisely what a new user
            does not. Saying "0.3 better than usual" turns the figure into a
            verdict, and it is the vehicle's OWN average rather than any
            published number, so it stays true for how this car is actually
            driven.
          */}
          {stats.windowCount === 0 ? (
            <Text variant="caption" tone="muted">
              {fills.some((f) => f.isFullTank)
                ? 'Log another full tank to measure consumption'
                : `${unit}/L starts from a full tank. Fill to the brim once, then again later.`}
            </Text>
          ) : (
            <Row gap={6} align="center">
              {vsAverage ? (
                <>
                  <Ionicons
                    name={vsAverage > 0 ? 'trending-up' : 'trending-down'}
                    size={13}
                    color={latestColor}
                  />
                  <Text
                    variant="caption"
                    color={latestColor}
                    style={{ fontWeight: '700' }}
                  >
                    {Math.abs(vsAverage).toFixed(1)} {vsAverage > 0 ? 'better' : 'worse'} than average
                  </Text>
                </>
              ) : (
                <Text variant="caption" tone="muted">
                  {stats.windowCount === 1 ? 'The first measured tank' : 'Same as the average'}
                </Text>
              )}
            </Row>
          )}
          {stats.windowCount > 0 ? (
            <Text variant="caption" tone="muted">
              {num(litresPer100(stats.latestEfficiency))} L per 100 {unit} ·{' '}
              {stats.windowCount} measured tank{stats.windowCount === 1 ? '' : 's'}
            </Text>
          ) : null}
          {open ? (
            <Text variant="caption" tone="secondary">
              {`Since the full tank at ${open.fromOdometer.toLocaleString()}: ${open.distance.toLocaleString()} ${unit}, ${formatLitres(open.litres)} L added. Counted at the next full tank.`}
            </Text>
          ) : null}
        </View>

        <Divider />

        <Row justify="space-between">
          <StatCell
            label="AVERAGE"
            value={num(stats.averageEfficiency)}
            // The span the average covers, so the figure has a stated period
            // rather than reading as "all time" and meaning something narrower.
            caption={monthSpan(stats.firstAt, stats.latestAt)}
          />
          <StatCell
            label="BEST"
            value={num(stats.bestEfficiency)}
            color={colors.completed}
            caption={monthOf(stats.bestAt)}
          />
          <StatCell
            label="WORST"
            value={num(stats.worstEfficiency)}
            color={colors.danger}
            caption={monthOf(stats.worstAt)}
          />
        </Row>
      </Surface>

      {windows
        .filter((w) => doubts.has(w.id))
        .map((w) => {
          const low = doubts.get(w.id) === 'low';
          const end = w.fromOdometer + w.distance;
          return (
            <Pressable
              key={w.id}
              // Open the fill at fault: the opening one when low, the closing one when high.
              onPress={() => router.push(`/mini/fuel/fill?id=${low ? w.fromId : w.id}`)}
              accessibilityRole="button"
              accessibilityLabel="Check the fill-up behind an unlikely tank"
            >
              <Surface style={{ gap: 2, borderWidth: 1, borderColor: colors.pending }}>
                <Row gap={space.sm} align="center">
                  <Ionicons name="alert-circle-outline" size={17} color={colors.pending} />
                  <Text variant="bodyStrong" style={{ flex: 1 }}>
                    {`Check ${w.efficiency.toFixed(1)} ${unit}/L at ${end.toLocaleString()} ${unit}`}
                  </Text>
                  <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
                </Row>
                <Text variant="caption" tone="secondary">
                  {low
                    ? `The fill at ${w.fromOdometer.toLocaleString()} was probably not to the brim, or a reading is wrong.`
                    : `The fill at ${end.toLocaleString()} was probably not to the brim, or one went unlogged.`}{' '}
                  {isImpossible(w) ? 'It is left out of the average.' : 'It counts in the average until corrected.'}
                </Text>
              </Surface>
            </Pressable>
          );
        })}

      {fills
        .filter((f) => problems.has(f.id))
        .map((f) => (
          <Surface
            key={f.id}
            onPress={() => router.push(`/mini/fuel/fill?id=${f.id}`)}
            style={{ borderColor: colors.pending }}
          >
            <Row gap={space.sm} align="center">
              <Ionicons name="alert-circle-outline" size={17} color={colors.pending} />
              <Text variant="small" style={{ flex: 1 }}>
                {`${f.odometer.toLocaleString()} ${unit}: ${PROBLEM_TEXT[problems.get(f.id)!]}`}
              </Text>
              <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
            </Row>
          </Surface>
        ))}

      {/*
        Maintenance, right under the headline — but only the items that need
        doing. An "all on track" card would be a permanent fixture nobody reads;
        the Manage row below always reaches the full schedule.
      */}
      {maintenance && (maintenance.counts.overdue > 0 || maintenance.counts.soon > 0) ? (
        <Pressable
          onPress={() => router.push(`/mini/fuel/maintenance?vehicle=${vehicle?.id}`)}
          accessibilityRole="button"
          accessibilityLabel="Open maintenance schedule"
        >
          <Surface
            style={{
              gap: space.sm,
              borderWidth: 1,
              borderColor: maintenance.counts.overdue > 0 ? colors.danger : colors.pending,
            }}
          >
            <Row gap={space.sm} align="center">
              <Ionicons
                name="warning-outline"
                size={17}
                color={maintenance.counts.overdue > 0 ? colors.danger : colors.pending}
              />
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {[
                  maintenance.counts.overdue > 0 ? `${maintenance.counts.overdue} overdue` : null,
                  maintenance.counts.soon > 0 ? `${maintenance.counts.soon} due soon` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
            </Row>
            {maintenance.items
              .filter((e) => e.status === 'overdue' || e.status === 'soon')
              .slice(0, 3)
              .map((e) => (
                <Row key={e.item.key} justify="space-between" gap={space.sm}>
                  <Text variant="small" style={{ flex: 1 }} numberOfLines={1}>
                    {e.item.title}
                  </Text>
                  <Text
                    variant="caption"
                    color={e.status === 'overdue' ? colors.danger : colors.pending}
                    numberOfLines={1}
                  >
                    {(() => {
                      const left = countdown(e, unit);
                      return left ? `${left.value} ${left.caption}` : describeDueShort(e, unit);
                    })()}
                  </Text>
                </Row>
              ))}
          </Surface>
        </Pressable>
      ) : null}

      {/*
        Running costs, led by the one figure that makes fuel comparable to any
        other spending: what a kilometre costs.

        The supporting numbers sit as three tiles rather than a list of rows,
        because they answer different questions ("how much have I spent", "how
        far did that take me", "where is the odometer") and a flat list gives
        them all the same weight as each other and as the headline.
      */}
      <View style={{ gap: space.sm }}>
        <Label>RUNNING COSTS</Label>
        <Surface style={{ gap: space.md }}>
          <Row justify="space-between" align="center">
            <View style={{ flex: 1 }}>
              <Text variant="body">Cost per {unit}</Text>
              <Text variant="caption" tone="muted">
                {stats.pricedWindowCount && stats.pricedWindowCount < stats.windowCount
                  ? `Fuel only — from the ${stats.pricedWindowCount} of ${stats.windowCount} tanks with a cost`
                  : `Fuel only — across ${stats.windowCount} measured tank${stats.windowCount === 1 ? '' : 's'}`}
              </Text>
            </View>
            <Text variant="figureLarge" color={vehicle?.color ?? colors.ink}>
              {stats.costPerDistanceMinor === null
                ? '—'
                : formatMoney(stats.costPerDistanceMinor, { showDecimals: true })}
            </Text>
          </Row>

          <Divider />

          <Row justify="space-between">
            <MiniStat
              label="SPENT"
              value={
                stats.totalCostMinor === null
                  ? '—'
                  : formatMoney(stats.totalCostMinor, { compact: true })
              }
            />
            <MiniStat
              label="DISTANCE"
              value={`${Math.round(stats.totalDistance).toLocaleString()} ${unit}`}
            />
            <MiniStat label="FUEL" value={`${stats.totalLitres.toFixed(1)} L`} />
          </Row>

          {/* The tiles share the measured tanks, so distance ÷ fuel is the average; this is everything bought. */}
          {stats.litresLogged > stats.totalLitres ? (
            <Text variant="caption" tone="muted">
              {`All ${stats.fillCount} fill-ups: ${stats.litresLogged.toFixed(1)} L`}
              {stats.costLoggedMinor === null ? '' : ` · ${formatMoney(stats.costLoggedMinor)}`}
            </Text>
          ) : null}

          {/* Last in the card, because it is worked out from the costs above it. Tinted, not gradient: that is the footer's. */}
          <Pressable
            onPress={() => router.push(`/mini/fuel/trip-cost?vehicle=${vehicle?.id}`)}
            accessibilityRole="button"
            accessibilityLabel="Plan trip fuel cost"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              padding: space.md,
              borderRadius: radius.md,
              backgroundColor: colors.accentSoft,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: radius.sm,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.accent,
              }}
            >
              <Ionicons name="navigate" size={18} color={colors.inkInverse} />
            </View>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" color={colors.accentInk}>
                Plan trip fuel cost
              </Text>
              <Text variant="caption" tone="secondary">
                Know the cost before you go
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.accentInk} />
          </Pressable>
        </Surface>

        {/* The odometer is a fact about the vehicle, not a cost, so it sits
            outside the card rather than competing with the figures in it. */}
        <Text variant="caption" tone="muted">
          {/* Every reading counts — a service or a part marked done can be newer than the last fill. */}
          Odometer now{' '}
          {odometerNow != null
            ? `${Math.round(odometerNow).toLocaleString()} ${unit}`
            : 'not logged yet'}
        </Text>
      </View>

      {chart.columns.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>TANK HISTORY</Label>
          <Surface style={{ gap: space.md }}>
            {/*
              A column per tank, oldest on the left — the shape of the trend is
              the thing being read, so time has to run in the direction people
              read it.

              Scaled to the ACTUAL range rather than from zero. Every tank of one
              car sits within a few km/L of the others, so a zero-based axis
              renders eight near-identical full-height bars and hides exactly the
              variation the chart exists to show. A little headroom above and
              below keeps the best and worst from touching the edges.
            */}
            <View style={{ gap: space.xs }}>
              {/* Three layers, so the average crosses the bars but never strikes through a figure. */}
              <View style={{ height: PLOT_HEIGHT }}>
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'flex-end', gap: COLUMN_GAP }}
                >
                  {chart.columns.map((c) => (
                    <View
                      key={c.id}
                      style={{
                        flex: 1,
                        height: c.height,
                        borderRadius: 4,
                        // Against the average; only the best is solid. One that cannot be real is grey, not judged.
                        backgroundColor: c.doubtful ? colors.inkFaint : bandColor(c.band, colors),
                        opacity: c.isBest ? 1 : 0.6,
                      }}
                    />
                  ))}
                </View>
                {chart.averageHeight !== null ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: chart.averageHeight,
                      height: 1,
                    }}
                  >
                    <DashedLine color={averageColor} />
                  </View>
                ) : null}
                <View style={{ flex: 1, flexDirection: 'row', gap: COLUMN_GAP }}>
                  {chart.columns.map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={() => router.push(`/mini/fuel/fill?id=${c.id}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`${c.label}, ${c.efficiency.toFixed(1)} ${unit} per litre, ${c.doubtful ? 'needs a check' : BAND_LABEL[c.band]}. Show details`}
                      style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: c.height + 3 }}
                    >
                      <Text
                        variant="caption"
                        tone={c.isLatest ? 'ink' : 'muted'}
                        // On the card's own ground, so the line passes behind the figure.
                        style={{ fontSize: 10, paddingHorizontal: 2, backgroundColor: colors.surface }}
                      >
                        {c.efficiency.toFixed(1)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: COLUMN_GAP }}>
                {chart.columns.map((c) => (
                  <Text key={c.id} variant="caption" tone="muted" style={{ flex: 1, fontSize: 9, textAlign: 'center' }}>
                    {c.label}
                  </Text>
                ))}
              </View>
            </View>

            {/* The axis the columns are scaled against, stated plainly — an
                unlabelled non-zero baseline is how charts mislead. */}
            <Row justify="space-between" align="center">
              <Text variant="caption" tone="muted">
                Lowest {num(Math.min(...shown))}
              </Text>
              <Row gap={space.xs} align="center">
                <View style={{ width: 16, height: 1 }}>
                  <DashedLine color={averageColor} />
                </View>
                <Text variant="caption" tone="secondary">
                  Avg {num(stats.averageEfficiency)} {unit}/L
                </Text>
              </Row>
              <Text variant="caption" tone="muted">
                Highest {num(Math.max(...shown))}
              </Text>
            </Row>
            <Row justify="center" gap={space.md} align="center">
              {(['above', 'around', 'below'] as const).map((band) => (
                <Row key={band} gap={space.xs} align="center">
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: bandColor(band, colors) }} />
                  <Text variant="caption" tone="secondary">
                    {BAND_LABEL[band]}
                  </Text>
                </Row>
              ))}
            </Row>
          </Surface>

          {/* The same tanks as rows, for the detail a column cannot carry. */}
          <Surface padded={false}>
            {[...windows].reverse().slice(0, 5).map((w, index) => (
              <View key={w.id}>
                {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <Pressable
                  onPress={() => router.push(`/mini/fuel/fill?id=${w.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`Tank of ${w.distance} ${unit}, ${w.efficiency.toFixed(1)} ${unit} per litre. Show details`}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.md,
                    paddingHorizontal: space.lg,
                    paddingVertical: space.sm + 2,
                    backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                  })}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      variant="body"
                      color={doubts.has(w.id) ? undefined : bandInk(efficiencyBand(w.efficiency, stats.averageEfficiency), colors)}
                    >
                      {w.efficiency.toFixed(1)} {unit}/L
                    </Text>
                    <Text variant="caption" tone="muted">
                      {Math.round(w.distance).toLocaleString()} {unit} · {tankFills(fills, w).map((f) => formatLitres(f.litres)).join(' + ')}
                      {w.startExtra ? ` + ${formatLitres(w.startExtra)}` : ''}
                      {w.endExtra ? ` - ${formatLitres(w.endExtra)}` : ''} L
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text variant="caption" tone="secondary">
                      {w.costMinor === null ? '' : formatMoney(w.costMinor)}
                    </Text>
                    <Text variant="caption" tone="muted">
                      {w.to.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
                </Pressable>
              </View>
            ))}
          </Surface>
        </View>
      ) : null}

      {/* Vehicles and the service log live behind their own screens, so this one
          stays about the numbers. */}
      <View style={{ gap: space.sm }}>
        <Label>MANAGE</Label>
        <Surface padded={false}>
          <ManageRow
            icon="list-outline"
            label="Fill-up history"
            count={fills.length}
            onPress={() => router.push(`/mini/fuel/history?vehicle=${vehicle?.id}`)}
          />
          <Divider style={{ marginHorizontal: space.lg }} />
          <ManageRow
            icon="construct-outline"
            label="Maintenance"
            count={overdueCount}
            countLabel={maintenanceLabel}
            countColor={overdueCount > 0 ? colors.danger : undefined}
            onPress={() => router.push(`/mini/fuel/maintenance?vehicle=${vehicle?.id}`)}
          />
          <Divider style={{ marginHorizontal: space.lg }} />
          <ManageRow
            icon="car-sport-outline"
            label="Vehicles"
            count={vehicles.length}
            onPress={() => router.push('/mini/fuel/vehicle')}
          />
        </Surface>
      </View>
    </Screen>
  );
}

/**
 * "Aug 2026" — the month a figure came from.
 *
 * Month rather than a full date: the exact day a tank was measured on is noise
 * beside the number itself, and the useful question is whether the best tank
 * was recent or half a year ago.
 */
function monthOf(date: Date | null): string | undefined {
  if (!date) return undefined;
  return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

/** "Mar – Aug 2026", collapsing to one month when the span is inside it. */
function monthSpan(from: Date | null, to: Date | null): string | undefined {
  const start = monthOf(from);
  const end = monthOf(to);
  if (!start || !end) return undefined;
  return start === end ? start : `${start} – ${end}`;
}

function StatCell({
  label,
  value,
  color,
  caption,
}: {
  label: string;
  value: string;
  color?: string;
  caption?: string;
}) {
  return (
    <View style={{ gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="figure" color={color}>
        {value}
      </Text>
      {caption ? (
        <Text variant="caption" tone="muted">
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

/** Drawn, because iOS cannot dash a single border. */
function DashedLine({ color }: { color: string }) {
  return (
    <Svg width="100%" height={1}>
      <Line x1="0" y1="0.5" x2="100%" y2="0.5" stroke={color} strokeWidth={1} strokeDasharray="3 5" strokeOpacity={0.35} />
    </Svg>
  );
}

/** One supporting figure under the headline cost. */
function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Label>{label}</Label>
      <Text variant="body">{value}</Text>
    </View>
  );
}


function ManageRow({
  icon,
  label,
  count,
  countLabel,
  countColor,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  count: number;
  countLabel?: string;
  countColor?: string;
  onPress: () => void;
}) {
  const { colors, space } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={colors.inkSecondary} />
      <Text variant="body" style={{ flex: 1 }}>
        {label}
      </Text>
      <Text
        variant="caption"
        color={countColor}
        tone={countColor ? undefined : 'muted'}
        style={countColor ? { fontWeight: '700' } : undefined}
      >
        {countLabel ?? count}
      </Text>
      <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
    </Pressable>
  );
}
