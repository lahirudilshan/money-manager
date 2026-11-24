import { describe, expect, it } from 'vitest';
import { fuelStats, tankWindows, type FuelFill } from '../fuel';
import { readFillAmount, stationIn } from '../fuelCharge';
import { recentPrices, ROADS, roadRates, ROUTE_PRESETS, setShare, tripCost, type RouteMix } from '../tripCost';

const rates = { traffic: 8, normal: 10, highway: 16 };
const all = (road: keyof RouteMix): RouteMix => ({ traffic: 0, normal: 0, highway: 0, [road]: 100 });
const trip = { distance: 100, roundTrip: false, mix: all('normal'), rates, priceMinor: 50000 };

describe('trip cost', () => {
  it('is distance over km/L times the price', () => {
    expect(tripCost(trip)).toMatchObject({ litres: 10, fuelMinor: 500000, efficiency: 10 });
    expect(tripCost({ ...trip, roundTrip: true })!.litres).toBe(20);
  });

  it('adds fuel by distance share, it does not average the km/L', () => {
    const half = tripCost({ ...trip, mix: { traffic: 50, normal: 0, highway: 50 } })!;
    expect(half.litres).toBe(50 / 8 + 50 / 16);
    expect(half.efficiency).toBeCloseTo(10.667, 3); // not 12
  });

  it('adds extras, counts stops and never splits short', () => {
    const cost = tripCost({ ...trip, distance: 1000, extrasMinor: 100000, people: 3, tankLitres: 45 })!;
    expect(cost.totalMinor).toBe(5100000);
    expect(cost.refuels).toBe(2);
    expect(cost.perPersonMinor * 3).toBeGreaterThanOrEqual(cost.totalMinor);
  });

  it('answers nothing without the figures', () => {
    expect(tripCost({ ...trip, distance: 0 })).toBeNull();
    expect(tripCost({ ...trip, priceMinor: 0 })).toBeNull();
  });

  it('always allocates exactly 100%, whatever is tapped', () => {
    let seed = 3;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let mix = ROUTE_PRESETS[0].mix;
    for (let i = 0; i < 20000; i += 1) {
      const road = ROADS[Math.floor(random() * 3)];
      mix = setShare(mix, road, mix[road] + (random() < 0.5 ? 10 : -10));
      expect(mix.traffic + mix.normal + mix.highway).toBe(100);
      expect(Math.min(...Object.values(mix))).toBeGreaterThanOrEqual(0);
    }
    for (const p of ROUTE_PRESETS) expect(p.mix.traffic + p.mix.normal + p.mix.highway).toBe(100);
  });

  it('reads each kind of road from the vehicle\'s own tanks', () => {
    let odometer = 1000;
    const tanks = [[300, 12], [300, 8], [300, 10]].map(([km, perLitre]) => ({ odometer: (odometer += km), litres: km / perLitre }));
    const log: FuelFill[] = [{ odometer: 1000, litres: 30 }, ...tanks].map((f, i) => ({
      ...f,
      id: String(i),
      isFullTank: true,
      filledAt: new Date(2026, 0, i + 1),
    }));
    const average = fuelStats(log).averageEfficiency!;
    const road = roadRates(tankWindows(log), average)!;
    expect(road.fromHistory).toBe(true);
    expect(road.rates.traffic).toBeCloseTo(8);
    expect(road.rates.normal).toBe(average);
    expect(road.rates.highway).toBeCloseTo(12);
    expect(roadRates(tankWindows(log.slice(0, 2)), 10)!.fromHistory).toBe(false);
    expect(roadRates([], null)).toBeNull();
  });

  it('offers each recent price once', () => {
    const at = (d: number, litres: number, totalMinor: number) => ({ filledAt: new Date(2026, 0, d), litres, totalMinor });
    expect(recentPrices([at(1, 25, 1187500), at(2, 17.87, 848800), at(3, 25, 1225000), at(4, 12.65, 651700)])).toEqual([51500, 49000, 47500]);
  });
});

describe('stations and fill amount', () => {
  it('reads the newer brands from a payment', () => {
    expect(stationIn('LAUGFS PETROLEUM- TOWN')).toBe('LAUGFS');
    expect(stationIn('RM PARKS COLOMBO')).toBe('Shell');
    expect(stationIn('LAUGFS GAS PLC')).toBeNull();
  });

  it('refuses an extra larger than the fill', () => {
    const topped = { isFullTank: true, toppedUp: true, extra: '3' };
    expect(readFillAmount(topped, 2).error).not.toBeNull();
    expect(readFillAmount(topped, 30).value).toEqual({ isFullTank: true, toppedUp: true, topUpLitres: 3 });
    expect(readFillAmount({ ...topped, isFullTank: false }, 30).value).toEqual({ isFullTank: false, toppedUp: false, topUpLitres: null });
  });
});
