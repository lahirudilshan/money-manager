import { describe, expect, it } from 'vitest';
import { cleanPastPeriods, endFromDays, flagLine, fromAiRows, summariseHistory, summaryLine } from '../history';

const TODAY = '2026-11-21';
const SETTINGS = { cycleLength: 28, periodLength: 5 };

describe('cleanPastPeriods', () => {
  it('drops future starts and anything older than two years', () => {
    const out = cleanPastPeriods(
      [
        { startsOn: '2026-12-01', endsOn: null },
        { startsOn: '2023-01-01', endsOn: null },
        { startsOn: '2026-10-01', endsOn: null },
      ],
      [],
      TODAY,
    );
    expect(out).toEqual([{ startsOn: '2026-10-01', endsOn: null }]);
  });

  it('treats starts within 10 days as the same period, keeping an end', () => {
    const out = cleanPastPeriods(
      [
        { startsOn: '2026-10-01', endsOn: null },
        { startsOn: '2026-10-03', endsOn: '2026-10-06' },
      ],
      [],
      TODAY,
    );
    expect(out).toEqual([{ startsOn: '2026-10-01', endsOn: '2026-10-06' }]);
  });

  it('skips a period already logged', () => {
    const out = cleanPastPeriods([{ startsOn: '2026-11-02', endsOn: null }], [{ startsOn: '2026-11-01', endsOn: null }], TODAY);
    expect(out).toEqual([]);
  });

  it('drops an impossible end but keeps the start', () => {
    const out = cleanPastPeriods([{ startsOn: '2026-10-10', endsOn: '2026-10-05' }], [], TODAY);
    expect(out).toEqual([{ startsOn: '2026-10-10', endsOn: null }]);
  });

  it('returns oldest first', () => {
    const out = cleanPastPeriods(
      [
        { startsOn: '2026-10-01', endsOn: null },
        { startsOn: '2026-08-05', endsOn: null },
      ],
      [],
      TODAY,
    );
    expect(out.map((p) => p.startsOn)).toEqual(['2026-08-05', '2026-10-01']);
  });
});

describe('endFromDays', () => {
  it('turns a length into the last day', () => {
    expect(endFromDays('2026-10-01', 5)).toBe('2026-10-05');
    expect(endFromDays('2026-10-01', null)).toBeNull();
    expect(endFromDays('2026-10-01', 30)).toBeNull();
  });
});

describe('summariseHistory', () => {
  it('learns cycle and period length from three or more cycles', () => {
    const s = summariseHistory(
      [
        { startsOn: '2026-07-01', endsOn: '2026-07-05' },
        { startsOn: '2026-07-30', endsOn: '2026-08-03' },
        { startsOn: '2026-08-27', endsOn: '2026-08-31' },
        { startsOn: '2026-09-26', endsOn: '2026-09-30' },
      ],
      SETTINGS,
    );
    expect(s.cycles).toBe(3);
    expect(s.cycleLength).toBe(29);
    expect(s.periodLength).toBe(5);
    expect(s.regular).toBe(true);
    expect(s.flags).toEqual([]);
    expect(summaryLine(s)).toBe('Cycles 28–30 days, usually 29 · periods about 5 days · regular');
  });

  it('uses the plain average of one or two cycles, not the blended setting', () => {
    const s = summariseHistory(
      [
        { startsOn: '2026-09-01', endsOn: null },
        { startsOn: '2026-10-03', endsOn: null },
      ],
      SETTINGS,
    );
    expect(s.cycleLength).toBe(32);
    expect(s.periodLength).toBeNull();
    expect(s.regular).toBeNull();
  });

  it('learns nothing from one period', () => {
    const s = summariseHistory([{ startsOn: '2026-10-03', endsOn: null }], SETTINGS);
    expect(s.cycleLength).toBeNull();
    expect(summaryLine(s)).toMatch(/add another/);
  });

  it('flags short, long and irregular cycles for a doctor', () => {
    const s = summariseHistory(
      [
        { startsOn: '2026-03-01', endsOn: null },
        { startsOn: '2026-03-20', endsOn: null },
        { startsOn: '2026-05-01', endsOn: null },
        { startsOn: '2026-05-29', endsOn: null },
      ],
      SETTINGS,
    );
    expect(s.flags).toEqual(['short', 'long', 'irregular']);
    for (const f of s.flags) expect(flagLine(f)).not.toMatch(/!/);
  });
});

describe('fromAiRows', () => {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  it('keeps rows with a start, and turns a length into an end', () => {
    const out = fromAiRows(
      [
        { startsOn: new Date('2026-10-01T00:00:00Z'), endsOn: null, days: 4 },
        { startsOn: null, endsOn: null, days: 5 },
      ],
      iso,
    );
    expect(out).toEqual([{ startsOn: '2026-10-01', endsOn: '2026-10-04' }]);
  });
});
