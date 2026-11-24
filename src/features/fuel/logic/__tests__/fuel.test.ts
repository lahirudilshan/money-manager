import { describe, expect, it } from 'vitest';
import {
  againstAverage,
  chartScale,
  clickOffSpread,
  distanceSinceService,
  doubtfulTanks,
  efficiencyBand,
  fillDetail,
  fillProblems,
  fuelStats,
  lastReadingBy,
  litresPer100,
  odometerConflict,
  openTank,
  serviceDue,
  tankFills,
  tankWindows,
  type FuelFill,
} from '../fuel';

/**
 * Consumption maths.
 *
 * Real economy can only be measured between two BRIM-FULL tanks: fill, drive,
 * fill again, and the litres that went in the second time are exactly what the
 * distance cost. Everything below is a consequence of that, and every case is
 * one an honest log actually produces.
 */

const day = (n: number) => new Date(2026, 0, n);

const fill = (
  id: string,
  odometer: number,
  litres: number,
  options: Partial<FuelFill> = {},
): FuelFill => ({
  id,
  odometer,
  litres,
  isFullTank: true,
  filledAt: day(Number(id.replace(/\D/g, '')) || 1),
  ...options,
});

describe('tank-to-tank windows', () => {
  /**
   * The first fill closes nothing.
   *
   * There is no earlier full tank to measure from, so reporting anything here
   * would be reporting the tank size as consumption — the classic bug in this
   * kind of app.
   */
  it('reports no window for a single fill', () => {
    expect(tankWindows([fill('1', 10_000, 40)])).toEqual([]);
  });

  /** The basic case: 400 km on 40 litres is 10 km/l. */
  it('measures between two full tanks', () => {
    const windows = tankWindows([fill('1', 10_000, 40), fill('2', 10_400, 40)]);

    expect(windows).toHaveLength(1);
    expect(windows[0].distance).toBe(400);
    expect(windows[0].litres).toBe(40);
    expect(windows[0].efficiency).toBe(10);
  });

  /**
   * A partial fill has no anchor of its own, but its litres were still burned —
   * so they belong to the window that encloses them.
   *
   * Ignoring them would overstate economy (distance credited, fuel forgotten);
   * treating the partial as its own window would report a wild figure against a
   * few kilometres.
   */
  it('folds a partial fill into the enclosing window', () => {
    const windows = tankWindows([
      fill('1', 10_000, 40),
      fill('2', 10_200, 10, { isFullTank: false }),
      fill('3', 10_500, 40),
    ]);

    expect(windows).toHaveLength(1);
    expect(windows[0].distance).toBe(500);
    // 10 from the partial + 40 at the close.
    expect(windows[0].litres).toBe(50);
    expect(windows[0].efficiency).toBe(10);
  });

  /** Several complete windows are each reported. */
  it('reports one window per completed tank', () => {
    const windows = tankWindows([
      fill('1', 10_000, 40),
      fill('2', 10_400, 40),
      fill('3', 10_900, 50),
    ]);

    expect(windows.map((w) => w.distance)).toEqual([400, 500]);
    expect(windows.map((w) => w.efficiency)).toEqual([10, 10]);
  });

  /**
   * A known-missed fill-up breaks the chain.
   *
   * The distance is real but the litres are not — fuel went in that was never
   * logged — so the ratio would flatter the vehicle. Better to drop the window
   * than publish a figure that is quietly wrong.
   */
  it('drops the window across a missed fill-up', () => {
    const windows = tankWindows([
      fill('1', 10_000, 40),
      fill('2', 10_800, 40, { missedPrevious: true }),
      fill('3', 11_200, 40),
    ]);

    // Only the window AFTER the break survives.
    expect(windows).toHaveLength(1);
    expect(windows[0].distance).toBe(400);
  });

  /**
   * Odometer order, not date order.
   *
   * A receipt entered late has a truthful reading and a misleading timestamp;
   * distance is what the maths needs, so the odometer decides.
   */
  it('orders by odometer even when dates disagree', () => {
    const windows = tankWindows([
      fill('1', 10_400, 40, { filledAt: day(1) }),
      fill('2', 10_000, 40, { filledAt: day(9) }),
    ]);

    expect(windows).toHaveLength(1);
    expect(windows[0].distance).toBe(400);
  });

  /** A mistyped reading must not produce a negative or absurd figure. */
  it('skips a window whose odometer did not advance', () => {
    expect(tankWindows([fill('1', 10_000, 40), fill('2', 10_000, 40)])).toEqual([]);
  });

  /** Zero litres is a mis-entry; dividing by it would be infinite. */
  it('skips a window with no litres', () => {
    expect(tankWindows([fill('1', 10_000, 40), fill('2', 10_400, 0)])).toEqual([]);
  });

  /** A log with only partial fills can never close a window. */
  it('reports nothing when no tank was ever filled', () => {
    const windows = tankWindows([
      fill('1', 10_000, 10, { isFullTank: false }),
      fill('2', 10_200, 10, { isFullTank: false }),
    ]);

    expect(windows).toEqual([]);
  });
});

describe('fuelStats', () => {
  const log = [
    fill('1', 10_000, 40, { totalMinor: 800_000 }),
    fill('2', 10_400, 40, { totalMinor: 800_000 }),
    fill('3', 11_000, 50, { totalMinor: 1_000_000 }),
  ];

  it('reports the latest window as "this tank"', () => {
    // 600 km on 50 L.
    expect(fuelStats(log).latestEfficiency).toBe(12);
  });

  /**
   * The lifetime figure is distance ÷ litres, NOT the mean of the per-window
   * ratios — a 40 km tank and a 600 km one are not equally informative, and
   * averaging the ratios lets one short tank swing the number.
   */
  it('weights the lifetime average by distance', () => {
    const stats = fuelStats(log);

    expect(stats.totalDistance).toBe(1000);
    expect(stats.totalLitres).toBe(90);
    expect(stats.averageEfficiency).toBeCloseTo(1000 / 90, 6);
  });

  it('reports best and worst tanks', () => {
    const stats = fuelStats(log);

    expect(stats.bestEfficiency).toBe(12);
    expect(stats.worstEfficiency).toBe(10);
  });

  it('derives cost per unit distance from measured windows', () => {
    const stats = fuelStats(log);

    // Only the two CLOSING fills are inside windows: 800,000 + 1,000,000.
    expect(stats.totalCostMinor).toBe(1_800_000);
    expect(stats.costPerDistanceMinor).toBe(1800);
  });

  /**
   * One unpriced fill makes the total unknowable rather than smaller. A partial
   * sum presented as the whole would understate spend.
   */
  it('reports cost as unknown when any fill in a window is unpriced', () => {
    const stats = fuelStats([
      fill('1', 10_000, 40, { totalMinor: 800_000 }),
      fill('2', 10_400, 40),
    ]);

    expect(stats.totalCostMinor).toBeNull();
    expect(stats.costPerDistanceMinor).toBeNull();
  });

  /** Litres BOUGHT is a different question from litres measured. */
  it('counts every logged litre, including outside windows', () => {
    // The first fill opens a window and so contributes no measured litres.
    expect(fuelStats(log).litresLogged).toBe(130);
    expect(fuelStats(log).totalLitres).toBe(90);
  });

  /**
   * The dates behind best/worst, so the UI can say WHEN a figure happened.
   * A best tank from eight months ago says something different about a vehicle
   * than one from last week.
   */
  it('reports when the best and worst tanks happened', () => {
    const stats = fuelStats(log);

    // Window 2 (closing fill '3') is the best at 12 km/l.
    expect(stats.bestAt).toEqual(day(3));
    // Window 1 (closing fill '2') is the worst at 10 km/l.
    expect(stats.worstAt).toEqual(day(2));
  });

  it('reports the span the average covers', () => {
    const stats = fuelStats(log);

    // The first measured tank began at the first fill.
    expect(stats.firstAt).toEqual(day(1));
    expect(stats.latestAt).toEqual(day(3));
  });

  it('reports the current odometer from the furthest reading', () => {
    expect(fuelStats(log).latestOdometer).toBe(11_000);
  });

  /** An empty log must report absence, not zeroes that look like data. */
  it('reports nulls for an empty log', () => {
    const stats = fuelStats([]);

    expect(stats.windowCount).toBe(0);
    expect(stats.latestEfficiency).toBeNull();
    expect(stats.averageEfficiency).toBeNull();
    expect(stats.latestOdometer).toBeNull();
    expect(stats.bestAt).toBeNull();
    expect(stats.worstAt).toBeNull();
  });

  /** A vehicle with one fill knows its odometer but not its economy. */
  it('reports an odometer but no economy from a single fill', () => {
    const stats = fuelStats([fill('1', 10_000, 40)]);

    expect(stats.latestOdometer).toBe(10_000);
    expect(stats.averageEfficiency).toBeNull();
  });
});

describe('litresPer100', () => {
  it('inverts efficiency into the European reading', () => {
    expect(litresPer100(10)).toBe(10);
    expect(litresPer100(20)).toBe(5);
  });

  it('returns null when there is no efficiency to invert', () => {
    expect(litresPer100(null)).toBeNull();
    expect(litresPer100(0)).toBeNull();
  });
});

describe('serviceDue', () => {
  const today = new Date(2026, 0, 15);

  it('counts down by distance', () => {
    const due = serviceDue({ id: 's', servicedAt: day(1), nextDueOdometer: 15_000 }, 13_500, today);

    expect(due.distanceRemaining).toBe(1500);
    expect(due.overdue).toBe(false);
  });

  it('flags an overdue distance', () => {
    const due = serviceDue({ id: 's', servicedAt: day(1), nextDueOdometer: 13_000 }, 13_500, today);

    expect(due.distanceRemaining).toBe(-500);
    expect(due.overdue).toBe(true);
  });

  it('counts down by date', () => {
    const due = serviceDue(
      { id: 's', servicedAt: day(1), nextDueDate: new Date(2026, 0, 25) },
      null,
      today,
    );

    expect(due.daysRemaining).toBe(10);
    expect(due.overdue).toBe(false);
  });

  /**
   * "Every 5,000 km or 6 months, whichever comes first" is how every service
   * book words it, so either measure alone raises the warning.
   */
  it('is overdue when either measure has passed', () => {
    const due = serviceDue(
      {
        id: 's',
        servicedAt: day(1),
        nextDueOdometer: 20_000,
        nextDueDate: new Date(2026, 0, 10),
      },
      13_500,
      today,
    );

    expect(due.distanceRemaining).toBe(6500);
    expect(due.overdue).toBe(true);
  });

  it('reports nulls when neither measure is set', () => {
    const due = serviceDue({ id: 's', servicedAt: day(1) }, 13_500, today);

    expect(due.distanceRemaining).toBeNull();
    expect(due.daysRemaining).toBeNull();
    expect(due.overdue).toBe(false);
  });
});

describe('distanceSinceService', () => {
  it('measures from the most recent service with a reading', () => {
    const distance = distanceSinceService(
      [
        { id: 'a', servicedAt: day(1), odometer: 9_000 },
        { id: 'b', servicedAt: day(5), odometer: 12_000 },
      ],
      13_500,
    );

    expect(distance).toBe(1500);
  });

  /** Absent, not zero — a reminder that cannot be computed must read as such. */
  it('returns null when no service recorded an odometer', () => {
    expect(distanceSinceService([{ id: 'a', servicedAt: day(1) }], 13_500)).toBeNull();
    expect(distanceSinceService([], 13_500)).toBeNull();
  });

  it('returns null when the current odometer is unknown', () => {
    expect(distanceSinceService([{ id: 'a', servicedAt: day(1), odometer: 9_000 }], null)).toBeNull();
  });
});

describe('some fuel, not a full tank', () => {
  const some = { isFullTank: false };

  it('counts several part-fills in the next full tank', () => {
    const [w] = tankWindows([
      fill('1', 1000, 30),
      fill('2', 1100, 5, some),
      fill('3', 1200, 8, some),
      fill('4', 1400, 27),
    ]);
    expect(w).toMatchObject({ distance: 400, litres: 40, efficiency: 10, includedIds: ['2', '3'] });
  });

  it('waits, without a km/L, until the next full tank', () => {
    const log = [fill('1', 1000, 30), fill('2', 1100, 5, some), fill('3', 1250, 8, some)];
    expect(tankWindows(log)).toEqual([]);
    expect(openTank(log)).toEqual({ fromOdometer: 1000, distance: 250, litres: 13, fillIds: ['2', '3'] });
    expect(fuelStats(log).totalCostMinor).toBeNull();
  });

  it('has nothing waiting before the first full tank or after a missed fill', () => {
    expect(openTank([fill('1', 1000, 5, some)])).toBeNull();
    expect(openTank([fill('1', 1000, 30), fill('2', 1200, 5, { ...some, missedPrevious: true })])).toBeNull();
  });

  it('puts some fuel before the full tank at the same reading, whatever the dates', () => {
    const [w] = tankWindows([
      fill('1', 1000, 30),
      fill('2', 1400, 25, { filledAt: day(4) }),
      fill('3', 1400, 15, { ...some, filledAt: day(5) }),
    ]);
    expect(w).toMatchObject({ litres: 40, efficiency: 10 });
  });

  it('keeps a second squeeze at the same reading in the tank it finished', () => {
    const windows = tankWindows([
      fill('1', 1000, 30, { totalMinor: 300 }),
      fill('2', 1400, 38, { totalMinor: 380 }),
      fill('3', 1400, 2, { totalMinor: 20 }),
    ]);
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({ id: '3', litres: 40, efficiency: 10, costMinor: 400, includedIds: ['2'] });
  });

  /** A simulated tank that knows what was really burned is the answer sheet. */
  it('matches the fuel really burned over 2,000 random logs', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let run = 0; run < 2000; run += 1) {
      const log: FuelFill[] = [];
      let odometer = 1000;
      let room = 0;
      let burned = 0;
      let anchored = false;
      const truth: { distance: number; litres: number }[] = [];
      let from = 0;
      for (let i = 0; i < 30; i += 1) {
        const km = 1 + Math.floor(random() * 150);
        const used = km / (6 + random() * 12);
        if (room + used > 45) break;
        odometer += km;
        room += used;
        burned += used;
        const full = random() < 0.35;
        const litres = full ? room : room * (0.2 + random() * 0.7);
        room -= litres;
        log.push(fill(String(i), odometer, litres, { isFullTank: full }));
        if (!full) continue;
        if (anchored) truth.push({ distance: odometer - from, litres: burned });
        anchored = true;
        from = odometer;
        burned = 0;
      }
      const windows = tankWindows(log);
      expect(windows).toHaveLength(truth.length);
      windows.forEach((w, i) => {
        expect(w.distance).toBe(truth[i].distance);
        expect(w.litres).toBeCloseTo(truth[i].litres, 8);
      });
    }
  }, 60_000);
});

describe('a figure that cannot be real', () => {
  const log = [fill('1', 1000, 30), fill('2', 1090, 18), fill('3', 1450, 33), fill('4', 1810, 32), fill('5', 2170, 34)];

  it('is flagged and kept out of best and worst, not out of the totals', () => {
    expect([...doubtfulTanks(tankWindows(log))]).toEqual([['2', 'low']]);
    const stats = fuelStats(log);
    expect(stats.worstEfficiency).toBeCloseTo(360 / 34);
    expect(stats.totalLitres).toBe(117);
  });

  it('goes away once the opening fill is marked as some fuel', () => {
    const fixed = log.map((f) => (f.id === '1' ? { ...f, isFullTank: false } : f));
    expect(doubtfulTanks(tankWindows(fixed)).size).toBe(0);
  });

  it('flags far too economical as well', () => {
    const high = [fill('1', 1000, 30), fill('2', 1300, 30), fill('3', 1600, 30), fill('4', 1900, 10)];
    expect([...doubtfulTanks(tankWindows(high))]).toEqual([['4', 'high']]);
  });
});

describe('what is shown beside the figures', () => {
  it('compares the rounded figures', () => {
    expect(againstAverage(10.943, 9.9709)).toBe(0.9);
    expect(againstAverage(10.02, 9.98)).toBe(0);
  });

  it('does not treat zero as free fuel', () => {
    expect(fuelStats([fill('1', 1000, 30), fill('2', 1300, 30, { totalMinor: 0 })]).totalCostMinor).toBeNull();
  });

  it('checks the odometer by day, not by midnight against evening', () => {
    const evening = [{ odometer: 1200, filledAt: new Date(2026, 0, 5, 21) }];
    expect(odometerConflict(evening, 1210, day(5))).toBeNull();
    expect(odometerConflict(evening, 1100, day(6))?.kind).toBe('below');
    expect(odometerConflict(evening, 1300, day(4))?.kind).toBe('above');
    expect(lastReadingBy(evening, day(5))?.odometer).toBe(1200);
    expect(lastReadingBy(evening, day(4))).toBeNull();
  });
});

describe('one fill-up in full', () => {
  // A reported log: 25 L on the way, then 12.65 L to the brim 15 km later.
  const log = [
    fill('1', 3940, 11.65),
    fill('2', 4173, 25),
    fill('3', 4570, 25, { isFullTank: false }),
    fill('4', 4585, 12.65),
  ];

  it('counts some fuel in its tank, not as 397 / 25 = 15.9', () => {
    const d = fillDetail(log, '3')!;
    expect(d).toMatchObject({ role: 'counted', sincePrevious: 397 });
    expect(d.window!.efficiency).toBeCloseTo(412 / 37.65, 8);
    expect(d.usedSincePrevious).toBeCloseTo(397 / (412 / 37.65), 8);
    expect(tankFills(log, d.window!).map((f) => f.litres)).toEqual([25, 12.65]);
  });

  it('names what every other kind of fill is', () => {
    expect(fillDetail(log, '4')).toMatchObject({ role: 'closes', sincePrevious: 15, usedSincePrevious: null });
    expect(fillDetail(log, '1')).toMatchObject({ role: 'start', previous: null });
    expect(fillDetail(log.slice(0, 3), '3')).toMatchObject({ role: 'waiting', window: null });
    expect(fillDetail([fill('1', 900, 5, { isFullTank: false }), ...log.slice(1)], '1')).toMatchObject({ role: 'unmeasured' });
    expect(fillDetail(log, 'gone')).toBeNull();
  });
});

describe('the tank chart', () => {
  it('puts the average between the tanks', () => {
    const y = chartScale([8, 12], 10);
    expect([y(8), y(10), y(12)]).toEqual([18, 59, 100]);
  });

  it('stays in range when the average is outside the tanks shown', () => {
    const y = chartScale([12, 14], 10);
    expect([y(10), y(14)]).toEqual([18, 100]);
    expect(y(12)).toBeGreaterThan(18);
  });

  it('is level for identical tanks', () => {
    expect(chartScale([10, 10], 10)(10)).toBe(60);
  });
});

describe('every tank-to-tank case', () => {
  const some = { isFullTank: false };

  it('counts a fill typed twice once', () => {
    const log = [
      fill('1', 1000, 30),
      fill('2', 1400, 40, { totalMinor: 400, transactionId: 't' }),
      fill('3', 1400, 40, { totalMinor: 400 }),
    ];
    expect(tankWindows(log)[0]).toMatchObject({ id: '2', litres: 40, efficiency: 10, costMinor: 400 });
    expect(fuelStats(log)).toMatchObject({ fillCount: 2, litresLogged: 70 });
    expect(fillProblems(log).get('3')).toBe('duplicate');
    expect(fillDetail(log, '3')!.role).toBe('duplicate');
  });

  it('keeps two payments at one reading as two fills', () => {
    const half = (id: string) => fill(id, 1400, 20, { ...some, transactionId: `t${id}` });
    const log = [fill('1', 1000, 30), half('2'), half('3'), fill('4', 1500, 10)];
    expect(tankWindows(log)[0].litres).toBe(50);
  });

  it('leaves an odometer with a digit too many out of the totals', () => {
    const log = [fill('1', 4000, 30), fill('2', 4400, 40), fill('3', 4800, 40), fill('4', 52000, 40)];
    const stats = fuelStats(log);
    expect(stats.averageEfficiency).toBe(10);
    expect(stats.latestEfficiency).toBe(10);
    expect(doubtfulTanks(tankWindows(log)).get('4')).toBe('high');
  });

  it('keeps cost per km when an older tank has no price', () => {
    const stats = fuelStats([fill('1', 1000, 30), fill('2', 1400, 40), fill('3', 1800, 40, { totalMinor: 20000 })]);
    expect(stats).toMatchObject({ totalCostMinor: null, costPerDistanceMinor: 50, pricedWindowCount: 1 });
  });

  it('notices litres over the tank and a price no pump charges', () => {
    const at = (id: string, litres: number, total: number) => fill(id, 1000 + Number(id) * 300, litres, { totalMinor: total });
    expect(fillProblems([at('1', 30, 14250), at('2', 60, 28500)], 45).get('2')).toBe('overCapacity');
    const log = [at('1', 30, 14250), at('2', 30, 14700), at('3', 2.5, 12250)];
    expect([...fillProblems(log)]).toEqual([['3', 'price']]);
  });

  it('shows how far the click-off can move a short tank', () => {
    const [short] = tankWindows([fill('1', 1000, 30), fill('2', 1170, 11.65)]);
    expect(clickOffSpread(short)!.low).toBeCloseTo(170 / 12.65);
    expect(clickOffSpread(short)!.high).toBeCloseTo(170 / 10.65);
    expect(clickOffSpread(tankWindows([fill('1', 1000, 30), fill('2', 1400, 40)])[0])).toBeNull();
  });

  /** A second, deliberately naive implementation is the answer sheet. */
  it('agrees with a brute-force reference over 5,000 messy logs, in any row order', () => {
    let seed = 11;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let run = 0; run < 5000; run += 1) {
      const log: FuelFill[] = [];
      let odometer = 1000;
      for (let i = 0; i < 2 + random() * 12; i += 1) {
        odometer += 50 + Math.floor(random() * 400);
        log.push(
          fill(String(i + 1), odometer, 5 + random() * 35, {
            isFullTank: random() < 0.6,
            missedPrevious: random() < 0.1,
            totalMinor: random() < 0.85 ? 1 + Math.floor(random() * 20000) : null,
          }),
        );
      }
      const expected: { id: string; distance: number; litres: number; cost: number | null }[] = [];
      log.forEach((end, e) => {
        if (!end.isFullTank) return;
        let s = e - 1;
        while (s >= 0 && !log[s].isFullTank) s -= 1;
        if (s < 0) return;
        const inside = log.slice(s + 1, e + 1);
        if (inside.some((f) => f.missedPrevious)) return;
        expected.push({
          id: end.id,
          distance: end.odometer - log[s].odometer,
          litres: inside.reduce((n, f) => n + f.litres, 0),
          cost: inside.every((f) => f.totalMinor) ? inside.reduce((n, f) => n + (f.totalMinor ?? 0), 0) : null,
        });
      });
      const shuffled = [...log].sort(() => random() - 0.5);
      const actual = tankWindows(shuffled).map((w) => ({ id: w.id, distance: w.distance, litres: w.litres, cost: w.costMinor }));
      expect(actual.map((w) => ({ ...w, litres: w.litres.toFixed(8) }))).toEqual(
        expected.map((w) => ({ ...w, litres: w.litres.toFixed(8) })),
      );
    }
  }, 60_000);
});

describe('auto-stop, topped up and a replaced odometer', () => {
  const topped = (topUpLitres?: number) => ({ toppedUp: true, topUpLitres });

  it('moves the extra at the end to the next tank', () => {
    const [first, next] = tankWindows([
      fill('1', 1000, 30),
      fill('2', 1400, 43, { ...topped(3), totalMinor: 430 }),
      fill('3', 1800, 37, { totalMinor: 370 }),
    ]);
    expect(first).toMatchObject({ addedLitres: 43, endExtra: 3, litres: 40, efficiency: 10, costMinor: 400 });
    expect(next).toMatchObject({ addedLitres: 37, startExtra: 3, litres: 40, efficiency: 10, costMinor: 400 });
  });

  it('cancels out when topped up the same both times', () => {
    const [w] = tankWindows([fill('1', 1000, 30, topped(2)), fill('2', 1400, 40, topped(2))]);
    expect(w).toMatchObject({ litres: 40, efficiency: 10, approximate: false });
  });

  it('says so when the extra was not noted', () => {
    const [w] = tankWindows([fill('1', 1000, 30), fill('2', 1400, 42, topped())]);
    expect(w).toMatchObject({ litres: 42, approximate: true });
  });

  it('reads a squeeze logged by itself as all extra', () => {
    const [first, next] = tankWindows([
      fill('1', 1000, 30),
      fill('2', 1400, 40),
      fill('3', 1400, 3, { toppedUp: true }),
      fill('4', 1800, 37),
    ]);
    expect(first).toMatchObject({ id: '3', litres: 40, addedLitres: 43, endExtra: 3 });
    expect(next).toMatchObject({ litres: 40, startExtra: 3 });
  });

  it('never measures across a replaced odometer', () => {
    const log = [
      fill('1', 90000, 30),
      fill('2', 90400, 40),
      fill('3', 50, 25, { odometerReset: true }),
      fill('4', 450, 40),
    ];
    expect(tankWindows(log).map((w) => w.distance)).toEqual([400, 400]);
    expect(fuelStats(log).latestOdometer).toBe(450);
    expect(odometerConflict(log, 460, day(5))).toBeNull();
    expect(lastReadingBy(log, day(5))!.odometer).toBe(450);
    expect(fillDetail(log, '3')!.sincePrevious).toBeNull();
  });

  /** Every kind of stop, on a simulated tank with a filler neck. */
  it('equals the fuel really burned over 5,000 random logs of every kind of fill', () => {
    let seed = 13;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let run = 0; run < 5000; run += 1) {
      const log: FuelFill[] = [];
      const truth: { distance: number; litres: number }[] = [];
      let level = 0; // against the auto-stop; above zero is in the neck
      let burned = 0;
      let odometer = 1000;
      let from: number | null = null;
      for (let i = 0; i < 20; i += 1) {
        const km = 40 + Math.floor(random() * 140);
        const used = km / (7 + random() * 8);
        odometer += km;
        level -= used;
        burned += used;
        if (level >= 0) continue; // still above the mark: nothing would fit
        const kind = level < -38 ? 0.5 : random();
        if (kind < 0.3) {
          const litres = -level * (0.2 + random() * 0.7);
          level += litres;
          log.push(fill(String(i), odometer, litres, { isFullTank: false }));
          continue;
        }
        const extra = kind > 0.65 ? 0.2 + random() * 3 : 0;
        log.push(fill(String(i), odometer, extra - level, extra ? topped(extra) : {}));
        level = extra;
        if (from !== null) truth.push({ distance: odometer - from, litres: burned });
        from = odometer;
        burned = 0;
      }
      const windows = tankWindows(log);
      expect(windows).toHaveLength(truth.length);
      windows.forEach((w, i) => {
        expect(w.distance).toBe(truth[i].distance);
        expect(w.litres).toBeCloseTo(truth[i].litres, 7);
      });
    }
  }, 60_000);
});

it('colours a tank by its distance from the average', () => {
  const bands = [14.6, 11.4, 10.9, 10, 9.3, 7.2].map((v) => efficiencyBand(v, 10.54));
  expect(bands).toEqual(['above', 'above', 'around', 'below', 'below', 'below']);
  expect(efficiencyBand(9, null)).toBe('around');
});
