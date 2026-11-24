/**
 * What a trip will cost in fuel, before setting off.
 *
 * A route is split by share of DISTANCE into traffic, normal and highway, so
 * the fuel is each part's distance over that part's km/L, added up. Averaging
 * the three km/L by percentage would be wrong: slow driving costs more fuel
 * than its share of the road.
 *
 * Fill-ups do not say what road they were driven on, so each kind is read from
 * the vehicle's own measured tanks: normal is its average, traffic the
 * thirstiest third of the distance it has driven, highway the most economical
 * third. A third, not the single worst or best tank, because one short tank
 * swings by a tenth on the pump's click-off alone.
 */

import { doubtfulTanks, type TankWindow } from '~/features/fuel/logic/fuel';
import type { Minor } from '~/shared/lib/money';

export type Road = 'traffic' | 'normal' | 'highway';
export const ROADS: readonly Road[] = ['traffic', 'normal', 'highway'];

/** Percent of the distance on each; always 100 in all. */
export type RouteMix = Record<Road, number>;

export const ROUTE_PRESETS: readonly { key: string; label: string; mix: RouteMix }[] = [
  { key: 'normal', label: 'Normal', mix: { traffic: 0, normal: 100, highway: 0 } },
  { key: 'city', label: 'City', mix: { traffic: 70, normal: 30, highway: 0 } },
  { key: 'mixed', label: 'Mixed', mix: { traffic: 30, normal: 40, highway: 30 } },
  { key: 'highway', label: 'Highway', mix: { traffic: 0, normal: 20, highway: 80 } },
];

/** Change one share; the difference comes out of normal first, then the other, so it stays 100. */
export function setShare(mix: RouteMix, road: Road, value: number): RouteMix {
  const next = { ...mix, [road]: Math.min(100, Math.max(0, value)) };
  const order: Road[] = road === 'normal' ? ['traffic', 'highway'] : ['normal', road === 'traffic' ? 'highway' : 'traffic'];
  let over = next.traffic + next.normal + next.highway - 100;
  if (over < 0) {
    // Given back to normal; from normal itself, to whichever of the two is in use.
    const to = road !== 'normal' ? 'normal' : next.traffic > next.highway ? 'traffic' : 'highway';
    next[to] -= over;
    return next;
  }
  for (const other of order) {
    const take = Math.min(over, next[other]);
    next[other] -= take;
    over -= take;
  }
  return next;
}

export interface RoadRates {
  rates: Record<Road, number>;
  /** False while there are too few tanks, and traffic and highway are typical ratios. */
  fromHistory: boolean;
}

/** City and highway against overall, from a road test of a small turbo petrol car. */
const TYPICAL = { traffic: 0.82, highway: 1.18 };
const MIN_TANKS = 3;

export function typicalRates(average: number): RoadRates {
  return {
    rates: { traffic: average * TYPICAL.traffic, normal: average, highway: average * TYPICAL.highway },
    fromHistory: false,
  };
}

/** km/L of the first third of the distance, taking tanks in the order given. */
function thirdOf(sorted: readonly TankWindow[], total: number): number {
  let left = total / 3;
  let litres = 0;
  for (const tank of sorted) {
    const part = Math.min(left, tank.distance);
    litres += part / tank.efficiency;
    left -= part;
    if (left <= 1e-9) break;
  }
  return total / 3 / litres;
}

/** Null until one tank has been measured. */
export function roadRates(windows: readonly TankWindow[], average: number | null): RoadRates | null {
  if (!average) return null;
  const doubts = doubtfulTanks(windows);
  const tanks = windows.filter((w) => !doubts.has(w.id)).sort((a, b) => a.efficiency - b.efficiency);
  if (tanks.length < MIN_TANKS) return typicalRates(average);
  const total = tanks.reduce((sum, w) => sum + w.distance, 0);
  return {
    rates: {
      // A flagged tank still counts in the average, so hold the order.
      traffic: Math.min(average, thirdOf(tanks, total)),
      normal: average,
      highway: Math.max(average, thirdOf([...tanks].reverse(), total)),
    },
    fromHistory: true,
  };
}

export interface TripInput {
  /** One way, in the vehicle's unit. */
  distance: number;
  roundTrip: boolean;
  mix: RouteMix;
  /** Distance per litre on each. */
  rates: Record<Road, number>;
  priceMinor: Minor;
  /** Tolls, parking. */
  extrasMinor?: Minor;
  people?: number;
  tankLitres?: number | null;
}

export interface TripCost {
  distance: number;
  litres: number;
  /** What the whole route works out to. */
  efficiency: number;
  parts: Record<Road, { distance: number; litres: number; costMinor: Minor }>;
  fuelMinor: Minor;
  totalMinor: Minor;
  perPersonMinor: Minor;
  /** Stops on the way when leaving on a full tank; null without a tank size. */
  refuels: number | null;
}

export function tripCost(input: TripInput): TripCost | null {
  const { distance, roundTrip, mix, rates, priceMinor, extrasMinor = 0, people = 1, tankLitres } = input;
  const positive = [distance, priceMinor, ...ROADS.map((r) => rates[r])].every((n) => Number.isFinite(n) && n > 0);
  if (!positive || mix.traffic + mix.normal + mix.highway !== 100) return null;

  const driven = distance * (roundTrip ? 2 : 1);
  const parts = {} as TripCost['parts'];
  let litres = 0;
  for (const road of ROADS) {
    const km = (driven * mix[road]) / 100;
    const used = km / rates[road];
    parts[road] = { distance: km, litres: used, costMinor: Math.round(used * priceMinor) };
    litres += used;
  }
  const fuelMinor = Math.round(litres * priceMinor);
  const totalMinor = fuelMinor + Math.max(0, extrasMinor);
  return {
    distance: driven,
    litres,
    efficiency: driven / litres,
    parts,
    fuelMinor,
    totalMinor,
    // Rounded up, so the shares never fall short of the total.
    perPersonMinor: Math.ceil(totalMinor / Math.max(1, Math.floor(people))),
    refuels: tankLitres ? Math.max(0, Math.ceil(litres / tankLitres) - 1) : null,
  };
}

/** The prices paid lately, newest first, to the rupee: one per grade or price change. */
export function recentPrices(
  fills: readonly { litres: number; totalMinor?: Minor | null; filledAt: Date }[],
  limit = 3,
): Minor[] {
  const prices = [...fills]
    .filter((f) => f.totalMinor && f.litres > 0)
    .sort((a, b) => b.filledAt.getTime() - a.filledAt.getTime())
    .map((f) => Math.round((f.totalMinor as number) / f.litres / 100) * 100);
  return [...new Set(prices)].slice(0, limit);
}
