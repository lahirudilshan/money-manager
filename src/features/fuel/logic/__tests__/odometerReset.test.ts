import { describe, expect, it } from 'vitest';
import { currentScale, maintenancePlan, progressOf } from '../maintenance';

const on = (day: number) => new Date(2026, 0, day);
const readings = [
  { at: on(1), odometer: 90000 },
  { at: on(40), odometer: 92000 },
  { at: on(50), odometer: 50 },
  { at: on(80), odometer: 1050 },
];
const resets = [{ at: on(50), odometer: 50 }];

describe('maintenance after the odometer is replaced', () => {
  it('reads old readings on the new dash', () => {
    const scale = currentScale(readings, resets);
    expect(scale(on(40), 92000)).toBe(50);
    expect(scale(on(80), 1050)).toBe(1050);
  });

  it('counts an interval across it', () => {
    const plan = maintenancePlan({
      vehicle: { kind: 'car', fuelType: 'petrol', condition: 'used', acquiredOdometer: null, acquiredAt: on(1), createdAt: on(1) } as never,
      marks: [{ itemKey: 'engine_oil', action: 'done', doneAt: on(1), odometer: 90000 }] as never,
      services: [],
      readings,
      odometerResets: resets,
      today: on(81),
    });
    expect(plan.currentOdometer).toBe(1050);
    const oil = plan.items.find((e) => e.item.key === 'engine_oil')!;
    // 2,000 on the old odometer and 1,000 on the new.
    expect(oil.item.everyKm! - oil.remainingKm!).toBe(3000);
    expect(oil.lastDone!.odometer).toBe(90000);
    expect(progressOf(oil, on(81))).toBeGreaterThan(0);
  });
});
