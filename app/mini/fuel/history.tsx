import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { Divider, Empty, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { Screen } from '~/shared/components/Screen';
import { doubtfulTanks, efficiencyBand, fillProblems, fuelStats, openTank, tankFills, tankWindows, travelOrder } from '~/features/fuel/logic/fuel';
import { bandInk } from '~/features/fuel/components/efficiencyColor';
import { formatLitres } from '~/features/fuel/logic/fuelCharge';
import { formatMoney } from '~/shared/lib/money';
import { fuelEntryRepo } from '~/db/repositories';
import { useAppSelector } from '~/store/useAppStore';
import { readableOn } from '~/shared/theme';
import { useTheme } from '~/shared/theme/ThemeProvider';

/**
 * Every fill-up for one vehicle, newest first, each one opening in full.
 *
 * ## Why the order flips
 *
 * `fuelEntryRepo.byVehicle` returns fills in ODOMETER order, because that is the
 * order consumption is measured in (see core/fuel.ts). A person reading their
 * history wants the opposite — the last tank first — so this reverses for
 * display only. The maths keeps its own order and is unaffected.
 *
 * ## Why each row carries a km/L
 *
 * The number is what makes a row worth checking: a tank reading 6 km/L next to
 * a column of 14s is how a mistyped odometer announces itself, and that is the
 * whole reason to open this list. It comes from `tankWindows`, keyed by the fill
 * that CLOSED the window. A row without one says where its litres are counted:
 * in a later tank, waiting for the next full one, or outside any measured tank.
 */
export default function FuelHistoryScreen() {
  const { colors, space } = useTheme();
  const router = useRouter();
  const vehicles = useAppSelector((s) => s.vehicles);
  const { vehicle: vehicleId } = useLocalSearchParams<{ vehicle?: string }>();

  const vehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) ?? vehicles[0],
    [vehicles, vehicleId],
  );

  // Read straight from the repository, like the rest of the mini-app — fill-ups
  // are not in the global store. `vehicles` re-runs this after a write.
  const fills = useMemo(
    () => (vehicle ? fuelEntryRepo.byVehicle(vehicle.id) : []),
    [vehicle, vehicles],
  );

  /** Measured efficiency per closing fill, so a row can show its own figure. */
  const { efficiencyById, countedIn, waiting, doubts, problems, average } = useMemo(() => {
    const windows = tankWindows(fills);
    return {
      efficiencyById: new Map(windows.map((w) => [w.id, w])),
      countedIn: new Map(windows.flatMap((w) => w.includedIds.map((id) => [id, w] as const))),
      waiting: new Set(openTank(fills)?.fillIds),
      doubts: doubtfulTanks(windows),
      average: fuelStats(fills).averageEfficiency,
      problems: fillProblems(fills, vehicle?.tankLitres),
    };
  }, [fills, vehicle]);

  const unit = vehicle?.odometerUnit ?? 'km';
  // Travel order, so a replaced odometer's low readings still list as the newest.
  const newestFirst = useMemo(() => travelOrder(fills).reverse(), [fills]);

  return (
    <Screen
      title="Fill-up history"
      onBack={() => router.back()}
      footer={
        vehicle ? (
          <GradientButton
            label="Log a fill-up"
            icon="add"
            onPress={() => router.push(`/mini/fuel/entry?vehicle=${vehicle.id}`)}
          />
        ) : undefined
      }
    >
      {newestFirst.length === 0 ? (
        <Empty
          icon="water-outline"
          title="No fill-ups yet"
          message="Log one at the pump and the mileage starts measuring itself from the second full tank."
        />
      ) : (
        <View style={{ gap: space.sm }}>
          <Label>{newestFirst.length} FILL-UPS</Label>
          <Surface padded={false}>
            {newestFirst.map((row, index) => {
              const window = efficiencyById.get(row.id);
              const counted = countedIn.get(row.id);
              const tank = window ?? counted;
              // By tank, not row: a part-fill inside an impossible tank is just as doubtful.
              const problem = problems.get(row.id);
              const doubtful = problem !== undefined || (tank !== undefined && doubts.has(tank.id));
              // A part-fill carries the km/L of the tank it is counted in, so it never reads as ignored.
              const outcome = problem === 'duplicate'
                ? 'Logged twice'
                : tank
                ? `${doubtful ? 'Check · ' : tank.approximate ? 'About ' : ''}${tank.efficiency.toFixed(1)} ${unit}/L`
                : waiting.has(row.id)
                    ? 'At next full tank'
                    : row.isFullTank
                      ? 'Starting point'
                      : 'Not measured';
              return (
                <View key={row.id}>
                  {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                  <Pressable
                    onPress={() => router.push(`/mini/fuel/fill?id=${row.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`Fill-up details, ${row.litres} litres at ${row.odometer} ${unit}`}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: space.md,
                      paddingHorizontal: space.lg,
                      paddingVertical: space.md,
                      backgroundColor: pressed ? colors.surfaceSunken : 'transparent',
                    })}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Row gap={6} align="center">
                        <Text variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
                          {formatLitres(row.litres)} L
                        </Text>
                        {/* A part-fill is why a row has no figure, so it says so
                            rather than leaving an unexplained dash. */}
                        {row.isFullTank ? null : (
                          <Text variant="caption" tone="muted">
                            some fuel
                          </Text>
                        )}
                        {row.toppedUp ? (
                          <Text variant="caption" tone="muted">
                            topped up
                          </Text>
                        ) : null}
                        {row.missedPrevious ? (
                          <Ionicons name="unlink-outline" size={12} color={colors.inkMuted} />
                        ) : null}
                        {row.imageUri ? (
                          <Ionicons name="camera-outline" size={12} color={colors.inkMuted} />
                        ) : null}
                      </Row>
                      <Text variant="caption" tone="muted" numberOfLines={1}>
                        {new Date(row.filledAt).toLocaleDateString(undefined, {
                          day: 'numeric',
                          month: 'short',
                          // Backdated fills can be last year's; say so.
                          ...(new Date(row.filledAt).getFullYear() !== new Date().getFullYear()
                            ? { year: 'numeric' as const }
                            : {}),
                        })}
                        {' · '}
                        {row.odometer.toLocaleString()} {unit}
                        {row.station ? ` · ${row.station}` : ''}
                      </Text>
                      {/* The sum behind the figure, so it can be checked by eye. */}
                      {window ? (
                        <Text variant="caption" tone="secondary" numberOfLines={1}>
                          {`${window.distance.toLocaleString()} ${unit} on ${tankFills(fills, window).map((f) => formatLitres(f.litres)).join(' + ')}${window.startExtra ? ` + ${formatLitres(window.startExtra)}` : ''}${window.endExtra ? ` - ${formatLitres(window.endExtra)}` : ''} L`}
                        </Text>
                      ) : counted ? (
                        <Text variant="caption" tone="secondary" numberOfLines={1}>
                          {`Counted with the ${(counted.fromOdometer + counted.distance).toLocaleString()} fill`}
                        </Text>
                      ) : null}
                    </View>

                    <View style={{ alignItems: 'flex-end' }}>
                      <Text variant="figure">
                        {row.totalMinor != null ? formatMoney(row.totalMinor) : '—'}
                      </Text>
                      <Text
                        variant="caption"
                        color={doubtful ? readableOn(colors.pending, colors.surface) : tank ? bandInk(efficiencyBand(tank.efficiency, average), colors) : colors.inkSecondary}
                      >
                        {outcome}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={15} color={colors.inkMuted} />
                  </Pressable>
                </View>
              );
            })}
          </Surface>
        </View>
      )}
    </Screen>
  );
}
