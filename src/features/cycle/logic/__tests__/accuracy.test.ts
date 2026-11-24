import { describe, expect, it } from 'vitest';
import { addDays, bestDays, buildCycleModel, dayNumber, fertileDays, ongoingPeriod, type Goal } from '../cycle';
import { comingUp, dayKind, dayMark, dayMeaning, dayWord, headline, kindWord, legendKinds, nextStep, shownKind } from '../guide';
import { checkPeriod } from '../periodEntry';
import { cycleReminders } from '../reminders';

const settings = { cycleLength: 28, periodLength: 5 };
const period = (startsOn: string, endsOn: string | null = null) => ({ startsOn, endsOn });
const history = (lengths: number[], first = '2026-01-04') => {
  const out = [period(first)];
  let day = first;
  for (const n of lengths) out.push(period((day = addDays(day, n))));
  return out;
};
const one = [period('2026-11-01')];
const on = (today: string, periods = one, logs: { day: string; lh: string | null; mucus: string | null }[] = [], cycleLength = 28) =>
  buildCycleModel({ periods, logs, settings: { ...settings, cycleLength }, today });
const lh = (day: string) => ({ day, lh: 'positive', mucus: null });

describe('best days', () => {
  it('are 3 days inside a 6-day window for every cycle length, regular or not', () => {
    const cases = [[21, 21, 21], [26, 27, 26], [28, 28, 28], [35, 35, 35], [45, 45, 45], [23, 39, 26, 37, 24]];
    for (const lengths of cases) {
      const periods = history(lengths);
      const start = periods[periods.length - 1].startsOn;
      const model = on(start, periods);
      const best = bestDays(model, start)!;
      const fertile = fertileDays(model, start)!;
      expect(dayNumber(best.to) - dayNumber(best.from), `${lengths}`).toBe(2);
      expect(dayNumber(fertile.to) - dayNumber(fertile.from), `${lengths}`).toBe(5);
      expect(best.to).toBe(fertile.to);
      expect(model.info(best.to).ovulation).toBe(true);
    }
  });

  it('a later LH surge supersedes an early false positive, and moves the next period', () => {
    const model = on('2026-11-19', one, [lh('2026-11-06'), lh('2026-11-18'), lh('2026-11-19')]);
    expect(model.info('2026-11-19').ovulation).toBe(true);
    expect(model.nextPeriod).toBe('2026-12-03');
  });

  it('ignores a test dated ahead of today, and one taken after the period was due', () => {
    expect(on('2026-11-10', one, [lh('2026-11-20')]).current?.source).not.toBe('lh');
    expect(on('2026-12-02', one, [lh('2026-12-01')]).lateBy).toBe(3);
  });
});

describe('what cannot be known is not called a low chance', () => {
  it('due today is not late, and is still the old cycle', () => {
    const model = on('2026-11-29');
    expect(model.lateBy).toBe(0);
    expect(model.today).toMatchObject({ phase: 'predicted-period', cycleDay: 29, caution: true });
  });

  it('a late period has no forecast and needs care', () => {
    const model = on('2026-12-05');
    expect(model.today).toMatchObject({ phase: 'late', caution: true });
    expect(model.info('2026-12-20')).toMatchObject({ phase: 'unknown', caution: true });
    expect(comingUp(model, 'avoid', '2026-12-05')).toEqual([]);
  });

  it('before the first log and inside a missed-log gap are unknown', () => {
    const model = on('2026-10-02', [period('2026-06-01'), period('2026-09-01'), period('2026-09-29')]);
    for (const day of ['2026-05-01', '2026-08-15']) expect(model.info(day)).toMatchObject({ phase: 'unknown', caution: true });
  });

  it('covers six months ahead even for short cycles', () => {
    const periods = history([21, 21, 21]);
    const today = periods[periods.length - 1].startsOn;
    expect(on(today, periods).info(addDays(today, 210)).phase).not.toBe('unknown');
  });
});

describe('avoiding a pregnancy errs wide', () => {
  it('outside 26–32 days with little history, every day needs care', () => {
    const model = on('2026-11-08', one, [], 40);
    for (let i = 0; i < 40; i++) expect(model.info(addDays('2026-11-01', i)).caution).toBe(true);
    expect(nextStep(model, 'avoid', one, '2026-11-08')?.title).toBe('Use protection every day');
  });

  it('irregular cycles rule no day out', () => {
    const periods = history([23, 39, 26, 37, 24]);
    const today = periods[periods.length - 1].startsOn;
    expect(on(today, periods).calendar).toEqual({ days: null, reason: 'irregular' });
  });

  it('two cycles outside 26–32 days end the Standard Days Method', () => {
    const periods = history([28, 25, 28, 25]);
    expect(on(periods[periods.length - 1].startsOn, periods).calendar.days).toBeNull();
  });

  it('days 8–19 always count when the method applies', () => {
    const model = on('2026-11-02');
    for (let d = 8; d <= 19; d++) expect(model.info(addDays('2026-11-01', d - 1)).caution).toBe(true);
  });

  it('an ovulation test or mucus only ever adds care days', () => {
    const plain = on('2026-11-25');
    for (const logs of [[lh('2026-11-06')], [lh('2026-11-22')], [{ day: '2026-11-24', lh: null, mucus: 'eggwhite' }]]) {
      const signed = on('2026-11-25', one, logs);
      for (let i = 0; i < 25; i++) {
        const day = addDays('2026-11-01', i);
        if (plain.info(day).caution) expect(signed.info(day).caution, day).toBe(true);
      }
    }
  });

  it('never announces that fertile days are over, and late promises no fertile day', () => {
    const who = { relation: 'self' as const, name: null };
    const ahead = cycleReminders({ model: on('2026-11-02'), goal: 'avoid', who, today: '2026-11-02', discreet: false });
    expect(ahead.map((r) => r.title).join(' ')).not.toMatch(/passed|over/i);
    const late = cycleReminders({ model: on('2026-12-05'), goal: 'avoid', who, today: '2026-12-05', discreet: false });
    expect(late).toEqual([]);
  });

  it('a best window already begun keeps its peak reminder', () => {
    const r = cycleReminders({ model: on('2026-11-14'), goal: 'conceive', who: { relation: 'self', name: null }, today: '2026-11-14', discreet: false });
    expect(r.some((x) => x.key === 'peak:2026-11-14')).toBe(true);
  });
});

describe('every day says one consistent thing', () => {
  const cases: [string, number[], number][] = [
    ['one period', [], 28],
    ['short', [21, 21, 21, 21, 21, 21], 21],
    ['usual', [28, 29, 27, 28], 28],
    ['long', [40, 41, 40, 40, 41, 40], 40],
    ['irregular', [23, 39, 26, 37, 24], 30],
    ['very short setting', [], 18],
    ['very long setting', [], 60],
  ];
  for (const [name, lengths, setting] of cases) {
    it(name, () => {
      const periods = history(lengths);
      const last = periods[periods.length - 1].startsOn;
      for (let age = 0; age < 75; age++) {
        const today = addDays(last, age);
        const model = on(today, periods, [], setting);
        for (const goal of ['avoid', 'conceive', 'track'] as Goal[]) {
          const head = headline(model, goal, today);
          expect(`${head.title} ${head.line}`).not.toMatch(/NaN|undefined|[Ii]n 0 days|\b[Ss]afe\b/);
          if (goal === 'avoid' && model.today.caution && model.lateBy === 0 && !/Period/.test(head.title)) {
            expect(head.title).toBe('Use protection');
          }
          const key = new Set(legendKinds(model, goal));
          for (let i = 0; i < 40; i += 3) {
            const info = model.info(addDays(today, i));
            const kind = dayKind(model, goal, info);
            expect(dayMeaning(model, goal, info)).not.toMatch(/\bsafe\b/i);
            if (goal === 'avoid') {
              expect(['best', 'ovulation', 'fertile', 'maybe']).not.toContain(kind);
              if (kind === 'low') expect(info.caution).toBe(false);
            }
            if (kind !== 'unknown') expect(key.has(kind) || kind === 'period' || kind === 'expected', `${goal} ${kind}`).toBe(true);
          }
          for (const item of comingUp(model, goal, today)) expect(dayNumber(item.from)).toBeGreaterThanOrEqual(dayNumber(today));
        }
      }
    });
  }
});

describe('icons follow the goal', () => {
  const regular = history([28, 28, 28]);
  const start = regular[regular.length - 1].startsOn;
  const model = on(start, regular);
  const at = (cycleDay: number) => model.info(addDays(start, cycleDay - 1));

  it('avoiding: a shield to protect, an outlined heart only on a lower-chance day', () => {
    expect(dayMark(model, 'avoid', at(13))).toBe('shield');
    expect(dayMark(model, 'avoid', at(26))).toBe('heartOutline');
    expect(dayMark(model, 'avoid', at(2))).toBe('drop');
  });

  it('avoiding: no heart from a typed length, irregular cycles, or a cycle not started', () => {
    const uneven = history([23, 39, 26, 37, 24]);
    const unevenStart = uneven[uneven.length - 1].startsOn;
    for (const [m, from] of [[on('2026-11-02'), '2026-11-01'], [on(unevenStart, uneven), unevenStart], [model, addDays(start, 28)]] as const) {
      for (let i = 0; i < 28; i++) expect(dayMark(m, 'avoid', m.info(addDays(from, i))) ?? '', `${from} +${i}`).not.toMatch(/heart/);
    }
  });

  it('avoiding: late, and the days after it, get a shield', () => {
    const late = on('2026-12-05');
    for (const day of ['2026-12-05', '2026-12-20']) expect(dayMark(late, 'avoid', late.info(day))).toBe('shield');
  });

  it('avoiding never shows the filled heart, and every caution day after bleeding gets a shield', () => {
    for (let d = 1; d <= 28; d++) {
      const mark = dayMark(model, 'avoid', at(d));
      expect(mark).not.toBe('heart');
      // Egg release is the one flower, and asks for protection in words.
      if (at(d).ovulation) expect(dayWord(model, 'avoid', at(d))).toMatch(/use protection/);
      else if (d > 5 && at(d).caution) expect(mark).toMatch(/shield/);
    }
  });

  it('egg release has a flower for every goal, and it is the only flower', () => {
    for (const goal of ['avoid', 'conceive', 'track'] as Goal[]) {
      for (let d = 1; d <= 28; d++) {
        const flower = dayMark(model, goal, at(d)) === 'flower';
        expect(shownKind(model, goal, at(d)) === 'ovulation').toBe(flower);
        expect(flower, `${goal} day ${d}`).toBe(d === 15);
      }
      expect(legendKinds(model, goal)).toContain('ovulation');
      expect(comingUp(model, goal, start).find((u) => u.kind === 'ovulation')?.from).toBe(addDays(start, 14));
    }
  });

  it('avoiding: the flower stands alone, and still asks for protection', () => {
    expect(dayKind(model, 'avoid', at(15))).toBe('care');
    expect(kindWord('ovulation', 'avoid')).toMatch(/use protection/);
    expect(headline(on(addDays(start, 14), regular), 'avoid', addDays(start, 14)).title).toBe('Use protection');
    expect(dayMeaning(model, 'avoid', at(15))).toMatch(/Use protection.*egg/);
    expect(comingUp(model, 'avoid', start).find((u) => u.kind === 'ovulation')?.note).toMatch(/Protect before and after/);
  });

  it('a period does not hide egg release in a short cycle', () => {
    const short = buildCycleModel({ periods: [period('2026-11-01')], settings: { cycleLength: 18, periodLength: 10 }, today: '2026-11-02' });
    const egg = short.info('2026-11-10');
    for (const goal of ['avoid', 'conceive', 'track'] as Goal[]) {
      expect(dayMark(short, goal, egg)).toBe('flower');
      expect(dayWord(short, goal, egg)).toBe('Period and egg release');
      expect(dayMeaning(short, goal, egg)).toMatch(/bleeding.*egg/);
    }
  });

  it('egg release follows Bull 2019 for each cycle length', () => {
    for (const [length, cycleDay] of [[18, 10], [23, 12], [28, 15], [32, 19], [40, 27]]) {
      const m = on('2026-11-02', one, [], length);
      expect(m.info(addDays('2026-11-01', cycleDay - 1)).ovulation, `${length}`).toBe(true);
    }
  });

  it('trying: hearts on good days; tracking: no hearts', () => {
    expect(dayMark(model, 'conceive', at(13))).toBe('heart');
    expect(dayMark(model, 'conceive', at(11))).toBe('heartOutline');
    for (let d = 1; d <= 28; d++) expect(dayMark(model, 'track', at(d)) ?? '').not.toMatch(/heart/);
  });
});

describe('logging a period', () => {
  const saved = [{ id: 'a', ...period('2026-10-01', '2026-10-05') }, { id: 'b', ...period('2026-10-29') }];
  const check = (start: string, end: string | null = null, id: string | null = null) => checkPeriod(period(start, end), saved, id, '2026-11-22');

  it('refuses a near twin, a future day, a backwards end and an overlap', () => {
    expect(check('2026-11-02')).toMatch(/already logged/);
    expect(check('2026-11-25')).toMatch(/not come yet/);
    expect(check('2026-11-12', '2026-11-10')).toMatch(/before the first/);
    expect(check('2026-10-18', '2026-10-30')).toMatch(/overlaps/);
  });

  it('accepts a new period and an edit of itself', () => {
    expect(check('2026-11-20')).toBeNull();
    expect(check('2026-10-29', '2026-11-02', 'b')).toBeNull();
  });

  it('asks for the end for 10 days only', () => {
    expect(ongoingPeriod(one, '2026-11-07')?.startsOn).toBe('2026-11-01');
    expect(ongoingPeriod(one, '2026-11-12')).toBeNull();
  });
});
