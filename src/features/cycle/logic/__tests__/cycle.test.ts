import { describe, expect, it } from 'vitest';
import {
  addDays,
  bestDays,
  buildCycleModel,
  cautionDays,
  conceptionChance,
  cycleStats,
  dayNumber,
  ovulationBeforeNext,
  WILCOX_CHANCE,
} from '../cycle';
import { cycleReminders } from '../reminders';
import { hasCycleConsent, encodeCycleConsent, CYCLE_TERMS_VERSION } from '../research';
import { possessive } from '../wording';
import { dayMeaning } from '../guide';

const settings = { cycleLength: 28, periodLength: 5 };

/** Regular 28-day cycles starting on `first`. */
function regular(first: string, count: number, length = 28) {
  return Array.from({ length: count }, (_, i) => ({ startsOn: addDays(first, i * length), endsOn: addDays(first, i * length + 4) }));
}

describe('day arithmetic', () => {
  it('crosses months, years and DST without drift', () => {
    expect(addDays('2026-01-30', 3)).toBe('2026-02-02');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(dayNumber('2026-11-21') - dayNumber('2026-11-01')).toBe(20);
  });
});

describe('Wilcox curve', () => {
  it('is the six-day window, peaking on and just before ovulation', () => {
    expect(Object.keys(WILCOX_CHANCE).map(Number).sort((a, b) => a - b)).toEqual([-5, -4, -3, -2, -1, 0]);
    expect(Math.max(...Object.values(WILCOX_CHANCE))).toBe(0.33);
  });

  it('a sure ovulation gives the raw curve; uncertainty flattens it', () => {
    const sure = { ovulation: 100, sd: 0.01 };
    expect(conceptionChance(98, sure)).toBeCloseTo(0.27, 2);
    expect(conceptionChance(101, sure)).toBeCloseTo(0, 3);
    const unsure = { ovulation: 100, sd: 3 };
    expect(conceptionChance(99, unsure)).toBeLessThan(0.31);
    expect(conceptionChance(104, unsure)).toBeGreaterThan(0);
  });

  it('luteal phase follows cycle length (Bull 2019, table 1)', () => {
    // [cycle length, mean follicular days]: ovulation is the last follicular day.
    for (const [length, follicular] of [[18.4, 10.4], [23.4, 12.4], [27.6, 15.2], [28, 15.4], [32.4, 19.5], [39.8, 26.8]]) {
      expect(Math.abs(length - ovulationBeforeNext(length) + 1 - follicular)).toBeLessThanOrEqual(1);
    }
  });
});

describe('cycle statistics', () => {
  it('uses the setting with nothing logged', () => {
    const s = cycleStats([], settings);
    expect(s).toMatchObject({ estimate: 28, basis: 'setting', regular: null });
  });

  it('blends one or two cycles with the setting', () => {
    const s = cycleStats(regular('2026-01-01', 2, 34), settings);
    expect(s.basis).toBe('blend');
    expect(s.estimate).toBe(Math.round((34 + 28 * 2) / 3));
  });

  it('trusts three or more, by median, and judges regularity', () => {
    const periods = ['2026-01-01', '2026-01-31', '2026-03-01', '2026-03-31', '2026-04-29'].map((d) => ({ startsOn: d, endsOn: null }));
    const s = cycleStats(periods, settings);
    expect(s.basis).toBe('history');
    expect(s.lengths).toEqual([30, 29, 30, 29]);
    expect(s.estimate).toBe(30 - 0.5 >= 29.5 ? Math.round(29.5) : 29);
    expect(s.regular).toBe(true);
  });

  it('ignores a gap that is a missed log, and duplicate starts', () => {
    const periods = [
      { startsOn: '2026-01-01', endsOn: null },
      { startsOn: '2026-01-01', endsOn: '2026-01-05' },
      { startsOn: '2026-04-01', endsOn: null },
    ];
    expect(cycleStats(periods, settings).lengths).toEqual([]);
  });

  it('measures period length from logged ends', () => {
    expect(cycleStats(regular('2026-01-01', 3), settings).periodLength).toBe(5);
  });
});

describe('the model', () => {
  const periods = regular('2026-08-01', 4); // last start 2026-10-24
  const model = buildCycleModel({ periods, settings, today: '2026-11-01' });

  it('forecasts the next period and ovulation on day 15 of 28 (Bull 2019)', () => {
    expect(model.nextPeriod).toBe('2026-11-21');
    expect(model.current?.start).toBe('2026-10-24');
    expect(model.current && model.current.ovulation).toBe(dayNumber('2026-11-07'));
    expect(model.info('2026-11-07').ovulation).toBe(true);
  });

  it('puts the best days just before ovulation', () => {
    const best = bestDays(model, '2026-11-01');
    expect(best).not.toBeNull();
    expect(dayNumber(best!.from)).toBeLessThanOrEqual(dayNumber('2026-11-07'));
    expect(dayNumber(best!.to)).toBeLessThanOrEqual(dayNumber('2026-11-09'));
    expect(model.info('2026-11-07').level).toMatch(/high|peak/);
  });

  it('caution window is wider than the best days, and covers the whole fertile window', () => {
    const care = cautionDays(model, '2026-11-01')!;
    const best = bestDays(model, '2026-11-01')!;
    expect(dayNumber(care.from)).toBeLessThanOrEqual(dayNumber(best.from));
    expect(dayNumber(care.to)).toBeGreaterThanOrEqual(dayNumber(best.to));
    for (let d = '2026-11-03'; dayNumber(d) <= dayNumber('2026-11-08'); d = addDays(d, 1)) {
      expect(model.info(d).caution).toBe(true);
    }
  });

  it('marks logged and forecast periods', () => {
    expect(model.info('2026-10-25').phase).toBe('period');
    expect(model.info('2026-11-22').phase).toBe('predicted-period');
    expect(model.info('2026-10-25').level).toBe('low');
    expect(model.info('2026-11-07').cycleDay).toBe(15);
  });

  it('a positive LH test moves ovulation to the next day', () => {
    const withLh = buildCycleModel({
      periods,
      settings,
      today: '2026-11-11',
      logs: [{ day: '2026-11-11', lh: 'positive', mucus: null }],
    });
    expect(withLh.current?.source).toBe('lh');
    expect(withLh.info('2026-11-12').ovulation).toBe(true);
    expect(withLh.info('2026-11-11').level).toBe('peak');
  });

  it('egg-white mucus marks the day high', () => {
    const m = buildCycleModel({ periods, settings, today: '2026-11-15', logs: [{ day: '2026-11-15', lh: null, mucus: 'eggwhite' }] });
    expect(m.info('2026-11-15').level).toBe('high');
  });

  it('a late period is counted from its due day and promises no new date', () => {
    const late = buildCycleModel({ periods, settings, today: '2026-11-25' });
    expect(late.lateBy).toBe(4);
    expect(late.expected).toBe('2026-11-21');
    expect(late.nextPeriod).toBeNull();
  });

  it('irregular cycles give a wider caution window than regular ones', () => {
    const irregular = ['2026-06-01', '2026-06-24', '2026-07-31', '2026-08-25', '2026-10-01'].map((d) => ({ startsOn: d, endsOn: null }));
    const irr = buildCycleModel({ periods: irregular, settings, today: '2026-10-02' });
    const reg = buildCycleModel({ periods: regular('2026-06-01', 5), settings, today: '2026-10-02' });
    const width = (m: typeof irr) => {
      const c = cautionDays(m, '2026-10-02')!;
      return dayNumber(c.to) - dayNumber(c.from);
    };
    expect(irr.stats.regular).toBe(false);
    expect(width(irr)).toBeGreaterThan(width(reg));
  });

  it('with nothing logged, nothing is claimed', () => {
    const empty = buildCycleModel({ periods: [], settings, today: '2026-11-01' });
    expect(empty.current).toBeNull();
    expect(empty.nextPeriod).toBeNull();
    expect(empty.today.cycleDay).toBeNull();
  });
});

describe('reminders', () => {
  const model = buildCycleModel({ periods: regular('2026-08-01', 4), settings, today: '2026-11-01' });

  it('conceive: best days start, peak day, period and a late-period test', () => {
    const r = cycleReminders({ model, goal: 'conceive', who: { relation: 'partner', name: 'Nimali' }, today: '2026-11-01', discreet: false });
    expect(r.some((x) => x.title === 'The best days start tomorrow' && x.body.startsWith("Nimali's"))).toBe(true);
    expect(r.some((x) => x.title === 'Today is a peak day')).toBe(true);
    expect(r.some((x) => x.key === 'period:2026-11-21' && x.day === '2026-11-19')).toBe(true);
    expect(r.every((x) => dayNumber(x.day) > dayNumber('2026-11-01'))).toBe(true);
  });

  it('avoid: never calls a day safe', () => {
    const r = cycleReminders({ model, goal: 'avoid', who: { relation: 'self', name: null }, today: '2026-11-01', discreet: false });
    expect(r.length).toBeGreaterThan(0);
    expect(r.map((x) => `${x.title} ${x.body}`).join(' ').toLowerCase()).not.toMatch(/\bsafe\b/);
  });

  it('discreet hides what it is about', () => {
    const r = cycleReminders({ model, goal: 'conceive', who: { relation: 'self', name: null }, today: '2026-11-01', discreet: true });
    expect(r.every((x) => x.title === 'Dayly' && !/period|fertile|peak/i.test(x.body))).toBe(true);
  });

  it('keys are unique', () => {
    const r = cycleReminders({ model, goal: 'avoid', who: { relation: 'self', name: null }, today: '2026-11-01', discreet: false });
    expect(new Set(r.map((x) => x.key)).size).toBe(r.length);
  });
});

describe('wording and consent', () => {
  it('reads right for both people', () => {
    expect(possessive({ relation: 'self', name: 'X' })).toBe('your');
    expect(possessive({ relation: 'partner', name: ' Nimali ' })).toBe("Nimali's");
    expect(possessive({ relation: 'partner', name: null })).toBe('her');
  });

  it('avoid copy never says safe', () => {
    for (const caution of [true, false]) {
      const model = buildCycleModel({ periods: regular('2026-08-01', 4), settings, today: '2026-11-01' });
      const info = { ...model.today, caution };
      expect(dayMeaning(model, 'avoid', info).toLowerCase()).not.toMatch(/\bsafe\b/);
    }
  });

  it('consent is versioned', () => {
    expect(hasCycleConsent(null)).toBe(false);
    expect(hasCycleConsent(encodeCycleConsent(new Date()))).toBe(true);
    expect(hasCycleConsent(`${CYCLE_TERMS_VERSION - 1}:1`)).toBe(false);
  });
});

describe('what AI is sent', () => {
  it('numbers only — no name, no notes', async () => {
    const { cycleAiPrompt, readCycleInsight } = await import('../cycleAi');
    const model = buildCycleModel({ periods: regular('2026-08-01', 4), settings, today: '2026-11-01' });
    const prompt = cycleAiPrompt(model, 'avoid', '2026-11-01');
    expect(prompt).toContain('28, 28, 28');
    expect(prompt).toContain('avoiding pregnancy');
    expect(readCycleInsight({ headline: 'Hi', summary: 'S', tips: ['a', 1, ''], doctor: '' })).toEqual({
      headline: 'Hi',
      summary: 'S',
      tips: ['a'],
      doctor: null,
    });
    expect(readCycleInsight(null)).toBeNull();
  });
});
