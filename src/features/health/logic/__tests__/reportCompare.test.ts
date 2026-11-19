import { describe, expect, it } from 'vitest';
import type { LabResultLike } from '~/features/health/logic/labReports';
import {
  compareTable,
  compareWithEarlier,
  distanceOff,
  latestTrend,
  trendBetween,
} from '~/features/health/logic/reportCompare';

const JUN = new Date(2026, 5, 12, 9);
const NOV = new Date(2026, 10, 5, 9);

const row = (p: Partial<LabResultLike> & Pick<LabResultLike, 'testKey' | 'value'>): LabResultLike => ({
  id: `${p.testKey}-${p.value}-${(p.measuredAt ?? NOV).getTime()}`,
  testName: p.testKey,
  category: 'Other',
  valueText: String(p.value),
  unit: 'mg/dL',
  refLow: 70,
  refHigh: 100,
  status: 'normal',
  searchTerms: '',
  bodyArea: null,
  measuredAt: NOV,
  ...p,
});

describe('better means closer to normal', () => {
  it('a high value coming down is better', () => {
    expect(trendBetween(row({ testKey: 'fbs', value: 130 }), row({ testKey: 'fbs', value: 110 }))).toBe('better');
  });
  it('a low value going further down is worse', () => {
    const before = row({ testKey: 'hemoglobin', value: 12, refLow: 13, refHigh: 17 });
    const now = row({ testKey: 'hemoglobin', value: 11, refLow: 13, refHigh: 17 });
    expect(trendBetween(before, now)).toBe('worse');
  });
  it('moving inside normal is the same', () => {
    expect(trendBetween(row({ testKey: 'fbs', value: 75 }), row({ testKey: 'fbs', value: 95 }))).toBe('same');
  });
  it('normal to high is worse, high to normal is better', () => {
    expect(trendBetween(row({ testKey: 'fbs', value: 95 }), row({ testKey: 'fbs', value: 105 }))).toBe('worse');
    expect(trendBetween(row({ testKey: 'fbs', value: 105 }), row({ testKey: 'fbs', value: 95 }))).toBe('better');
  });
  it('a high HDL is never off', () => {
    expect(distanceOff(row({ testKey: 'hdl', value: 80, refLow: 40, refHigh: 60, status: 'high' }))).toBe(0);
  });
  it('one-sided ranges work', () => {
    const a = row({ testKey: 'ldl', value: 180, refLow: null, refHigh: 160 });
    const b = row({ testKey: 'ldl', value: 150, refLow: null, refHigh: 160 });
    expect(trendBetween(a, b)).toBe('better');
  });
  it('a tiny wobble while off is the same', () => {
    expect(trendBetween(row({ testKey: 'fbs', value: 110 }), row({ testKey: 'fbs', value: 110.3 }))).toBe('same');
  });
  it('text results compare by status', () => {
    const a = row({ testKey: 'urine_protein', value: null, refLow: null, refHigh: null, status: 'abnormal' });
    const b = row({ testKey: 'urine_protein', value: null, refLow: null, refHigh: null, status: 'normal' });
    expect(trendBetween(a, b)).toBe('better');
  });
});

describe('a report against the last earlier check-up', () => {
  const earlier = [
    row({ testKey: 'fbs', value: 130, measuredAt: new Date(2026, 1, 1) }),
    row({ testKey: 'fbs', value: 120, measuredAt: JUN }),
    row({ testKey: 'hemoglobin', value: 14, refLow: 13, refHigh: 17, measuredAt: JUN }),
  ];
  const current = [
    row({ testKey: 'fasting_blood_glucose', value: 101 }),
    row({ testKey: 'hemoglobin', value: 12, refLow: 13, refHigh: 17 }),
    row({ testKey: 'tsh', value: 2, refLow: 0.4, refHigh: 4 }),
  ];

  it('picks the latest earlier result, across alias keys', () => {
    const c = compareWithEarlier(current, [...earlier, ...current]);
    const sugar = c.items.find((i) => i.testKey === 'fasting_blood_glucose')!;
    expect(sugar.previous?.value).toBe(120);
    expect(sugar.trend).toBe('better');
    expect(sugar.change).toBe(-19);
    expect(c.previousDate).toEqual(JUN);
  });
  it('counts and orders worse first, first-time last', () => {
    const c = compareWithEarlier(current, earlier);
    expect([c.worse, c.better, c.same, c.first]).toEqual([1, 1, 0, 1]);
    expect(c.items.map((i) => i.trend)).toEqual(['worse', 'better', 'first']);
  });
  it('ignores rows from the same day', () => {
    const c = compareWithEarlier(current, current);
    expect(c.previousDate).toBeNull();
    expect(c.first).toBe(3);
  });
  it('latestTrend reads a history', () => {
    expect(latestTrend([...earlier.slice(0, 2), current[0]])?.trend).toBe('better');
    expect(latestTrend([current[2]])?.trend).toBe('first');
  });
});

describe('side by side', () => {
  it('one column per day, newest first; one row per test', () => {
    const t = compareTable([
      row({ testKey: 'fbs', value: 120, measuredAt: JUN }),
      row({ testKey: 'fasting_blood_glucose', value: 101 }),
      row({ testKey: 'tsh', value: 2, refLow: 0.4, refHigh: 4, measuredAt: new Date(2026, 10, 5, 15) }),
    ]);
    expect(t.columns.map((c) => c.date.getMonth())).toEqual([10, 5]);
    expect(t.rows).toHaveLength(2);
    const sugar = t.rows.find((r) => r.testKey === 'fasting_blood_glucose')!;
    expect(sugar.cells.map((c) => c?.value ?? null)).toEqual([101, 120]);
    expect(sugar.trend).toBe('better');
    expect(t.rows[0].testKey).toBe('fasting_blood_glucose');
  });
});
