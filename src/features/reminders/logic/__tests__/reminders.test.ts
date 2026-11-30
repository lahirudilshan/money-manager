import { describe, expect, it } from 'vitest';
import {
  ackMark,
  groupReminders,
  MINUTE,
  nextOccurrence,
  occurrencesBetween,
  parseMinutes,
  reminderStatus,
  validateReminder,
  type ReminderSpec,
} from '../reminders';
import { nagTimes, occurrencePrefix, planSchedule, widgetItems } from '../schedule';
import { describeRepeat, formatRelative, formatWhen } from '../wording';
import { parseQuickAdd } from '../quickAdd';

/** Local time, so the tests mean the same in every time zone. */
const t = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

function spec(over: Partial<ReminderSpec> = {}): ReminderSpec {
  return {
    id: 'r1',
    title: 'Pay rent',
    notes: null,
    startsAt: t(2026, 12, 1, 9),
    endsAt: null,
    repeat: 'none',
    repeatDays: [],
    everyMin: null,
    repeatUntil: null,
    alert: 'nag',
    nagEveryMin: 5,
    nagCount: 4,
    leadMins: [],
    snoozeMin: 10,
    ackedThrough: null,
    snoozedUntil: null,
    doneAt: null,
    activeFrom: t(2026, 11, 30),
    ...over,
  };
}

describe('occurrences', () => {
  it('a one-off has exactly one', () => {
    const s = spec();
    expect(occurrencesBetween(s, t(2026, 11, 1), t(2027, 1, 1)).map((o) => o.at)).toEqual([t(2026, 12, 1, 9)]);
  });

  it('weekdays skip Saturday and Sunday', () => {
    // 4 Dec 2026 is a Friday.
    const s = spec({ startsAt: t(2026, 12, 4, 8), repeat: 'weekdays' });
    const days = occurrencesBetween(s, t(2026, 12, 4), t(2026, 12, 9)).map((o) => new Date(o.at).getDate());
    expect(days).toEqual([4, 7, 8]);
  });

  it('weekly on chosen days', () => {
    const s = spec({ startsAt: t(2026, 11, 30, 19), repeat: 'weekly', repeatDays: [0, 3] });
    const days = occurrencesBetween(s, t(2026, 11, 30), t(2026, 12, 14)).map((o) => new Date(o.at).getDate());
    expect(days).toEqual([2, 6, 9, 13]);
  });

  it('monthly on the 31st clamps to short months', () => {
    const s = spec({ startsAt: t(2027, 1, 31, 9), repeat: 'monthly' });
    const got = occurrencesBetween(s, t(2027, 1, 1), t(2027, 5, 1)).map((o) => `${new Date(o.at).getMonth() + 1}/${new Date(o.at).getDate()}`);
    expect(got).toEqual(['1/31', '2/28', '3/31', '4/30']);
  });

  it('every 2 hours inside 9–5 makes five slots a day', () => {
    const s = spec({ startsAt: t(2026, 12, 1, 9), endsAt: t(2026, 12, 1, 17), everyMin: 120, repeat: 'daily' });
    const day1 = occurrencesBetween(s, t(2026, 12, 1), t(2026, 12, 2));
    expect(day1.map((o) => new Date(o.at).getHours())).toEqual([9, 11, 13, 15, 17]);
    expect(day1[2].slot).toEqual({ index: 3, of: 5 });
  });

  it('an open window counts as now, not past', () => {
    const s = spec({ startsAt: t(2026, 12, 1, 14), endsAt: t(2026, 12, 1, 17) });
    expect(occurrencesBetween(s, t(2026, 12, 1, 15), t(2026, 12, 2))).toHaveLength(1);
  });

  it('repeatUntil stops it', () => {
    const s = spec({ repeat: 'daily', repeatUntil: t(2026, 12, 3, 23) });
    expect(occurrencesBetween(s, t(2026, 12, 1), t(2027, 1, 1))).toHaveLength(3);
    expect(nextOccurrence(s, t(2026, 12, 4))).toBeNull();
  });
});

describe('status', () => {
  it('upcoming before, now while nagging, missed after', () => {
    const s = spec();
    expect(reminderStatus(s, t(2026, 12, 1, 8)).kind).toBe('upcoming');
    expect(reminderStatus(s, t(2026, 12, 1, 9, 10)).kind).toBe('now');
    // 4 nags 5 min apart → stops trying at 9:15.
    expect(reminderStatus(s, t(2026, 12, 1, 9, 30)).kind).toBe('missed');
  });

  it('a window keeps it "now" until it closes', () => {
    const s = spec({ startsAt: t(2026, 12, 1, 14), endsAt: t(2026, 12, 1, 17) });
    expect(reminderStatus(s, t(2026, 12, 1, 16, 50)).kind).toBe('now');
    expect(reminderStatus(s, t(2026, 12, 1, 17, 30)).kind).toBe('missed');
  });

  it('Got it answers it, and a one-off is then done', () => {
    const s = spec();
    const now = t(2026, 12, 1, 9, 2);
    const answered = { ...s, ackedThrough: ackMark(s, now) };
    expect(reminderStatus(answered, now).kind).toBe('done');
  });

  it('Got it on a daily reminder moves it to tomorrow', () => {
    const s = spec({ repeat: 'daily' });
    const now = t(2026, 12, 1, 9, 2);
    const status = reminderStatus({ ...s, ackedThrough: ackMark(s, now) }, now);
    expect(status.kind).toBe('upcoming');
    if (status.kind === 'upcoming') expect(status.occ.at).toBe(t(2026, 12, 2, 9));
  });

  it('missed counts every unanswered day, and ignores time before it existed', () => {
    const s = spec({ repeat: 'daily', startsAt: t(2026, 11, 20, 9), activeFrom: t(2026, 11, 28) });
    const status = reminderStatus(s, t(2026, 11, 30, 12));
    expect(status.kind).toBe('missed');
    if (status.kind === 'missed') expect(status.count).toBe(3);
  });

  it('groups by section', () => {
    const now = t(2026, 12, 1, 9, 5);
    const g = groupReminders(
      [
        { spec: spec({ id: 'a' }) },
        { spec: spec({ id: 'b', startsAt: t(2026, 12, 1, 18) }) },
        { spec: spec({ id: 'c', startsAt: t(2026, 12, 5, 9) }) },
        { spec: spec({ id: 'd', doneAt: now }) },
      ],
      now,
    );
    expect([g.now, g.today, g.upcoming, g.done].map((x) => x.map((r) => r.spec.id))).toEqual([['a'], ['b'], ['c'], ['d']]);
  });
});

describe('schedule plan', () => {
  const now = t(2026, 12, 1, 8);

  it('nag: a chain of loud notifications, with ids the native Got it can cancel', () => {
    const plan = planSchedule([spec()], { now, alarmsAvailable: true });
    expect(plan.notifications.map((n) => new Date(n.fireAt).getMinutes())).toEqual([0, 5, 10, 15]);
    expect(plan.notifications.every((n) => n.loud && n.id.startsWith(occurrencePrefix('r1', t(2026, 12, 1, 9))))).toBe(true);
    expect(plan.alarms).toHaveLength(0);
  });

  it('alarm uses AlarmKit when available, else falls back to nagging', () => {
    const s = spec({ alert: 'alarm' });
    expect(planSchedule([s], { now, alarmsAvailable: true }).alarms).toHaveLength(1);
    const fallback = planSchedule([s], { now, alarmsAvailable: false });
    expect(fallback.alarms).toHaveLength(0);
    expect(fallback.notifications.length).toBeGreaterThan(1);
  });

  it('early warnings are quiet and fire before', () => {
    const plan = planSchedule([spec({ alert: 'gentle', leadMins: [1440, 60] })], { now: t(2026, 11, 29), alarmsAvailable: true });
    expect(plan.notifications.map((n) => [n.fireAt, n.loud])).toEqual([
      [t(2026, 11, 30, 9), false],
      [t(2026, 12, 1, 8), false],
      [t(2026, 12, 1, 9), false],
    ]);
  });

  it('a window nags through to its last call', () => {
    const s = spec({ startsAt: t(2026, 12, 1, 14), endsAt: t(2026, 12, 1, 15), nagEveryMin: 20, nagCount: 2 });
    const times = nagTimes(s, { reminderId: 'r1', at: s.startsAt, end: s.endsAt }, now).map((x) => new Date(x).toTimeString().slice(0, 5));
    expect(times).toEqual(['14:00', '14:20', '14:40', '14:50', '15:00']);
  });

  it('snooze restarts the chain from the snooze time', () => {
    const s = spec({ snoozedUntil: t(2026, 12, 1, 9, 20) });
    const plan = planSchedule([s], { now: t(2026, 12, 1, 9, 3), alarmsAvailable: true });
    expect(new Date(plan.notifications[0].fireAt).getMinutes()).toBe(20);
  });

  it('answered occurrences are not scheduled', () => {
    const s = spec({ repeat: 'daily', ackedThrough: t(2026, 12, 1, 9) });
    const plan = planSchedule([s], { now, alarmsAvailable: true });
    expect(plan.notifications[0].occurrenceAt).toBe(t(2026, 12, 2, 9));
  });

  it('stays inside the notification budget, nearest first', () => {
    const many = Array.from({ length: 10 }, (_, i) => spec({ id: `r${i}`, startsAt: t(2026, 12, 1, 9 + i) }));
    const plan = planSchedule(many, { now, alarmsAvailable: false, notificationBudget: 24 });
    expect(plan.notifications).toHaveLength(24);
    expect(plan.notifications[0].reminderId).toBe('r0');
  });

  it('widget lists what is ringing first, then what is next', () => {
    const items = widgetItems(
      [spec({ id: 'later', startsAt: t(2026, 12, 2, 9) }), spec({ id: 'ringing', startsAt: t(2026, 12, 1, 7, 58) })],
      now,
      (s) => reminderStatus(s, now),
    );
    expect(items.map((i) => [i.id, i.state])).toEqual([
      ['ringing', 'now'],
      ['later', 'upcoming'],
    ]);
  });
});

describe('wording', () => {
  const now = t(2026, 12, 1, 8);
  it('reads windows compactly', () => {
    expect(formatWhen({ at: t(2026, 12, 2, 14), end: t(2026, 12, 2, 17) }, now)).toBe('Tomorrow, 2:00 – 5:00 PM');
    expect(formatWhen({ at: t(2026, 12, 1, 9), end: null }, now)).toBe('Today, 9:00 AM');
  });
  it('relative times', () => {
    expect(formatRelative(now + 25 * MINUTE, now)).toBe('in 25 min');
    expect(formatRelative(now + 130 * MINUTE, now)).toBe('in 2 h 10 min');
    expect(formatRelative(now - 5 * MINUTE, now)).toBe('5 min ago');
  });
  it('repeat rules', () => {
    expect(describeRepeat(spec({ repeat: 'weekly', repeatDays: [1, 3, 5] }))).toBe('Every Mon, Wed, Fri');
    expect(describeRepeat(spec({ repeat: 'daily', everyMin: 120, endsAt: t(2026, 12, 1, 17) }))).toBe('Every day, every 2 hours');
  });
  it('lead list parsing is tolerant', () => {
    expect(parseMinutes('60, 1440,abc,60')).toEqual([1440, 60]);
  });
  it('validation', () => {
    const base = { title: 'x', startsAt: t(2026, 12, 1, 9), endsAt: null, repeat: 'none' as const, everyMin: null, repeatUntil: null };
    expect(validateReminder(base, now)).toBeNull();
    expect(validateReminder({ ...base, title: ' ' }, now)).toMatch(/name/);
    expect(validateReminder({ ...base, startsAt: t(2026, 11, 1) }, now)).toMatch(/passed/);
    expect(validateReminder({ ...base, everyMin: 60 }, now)).toMatch(/end time/);
  });
});

describe('quick add', () => {
  // Monday 30 Nov 2026, 10:00.
  const now = t(2026, 11, 30, 10);

  it('tomorrow at a time', () => {
    const r = parseQuickAdd('Pay electricity bill tomorrow 6pm', now);
    expect(r.title).toBe('Pay electricity bill');
    expect(r.startsAt).toBe(t(2026, 12, 1, 18));
    expect(r.repeat).toBe('none');
  });

  it('strips "remind me to"', () => {
    expect(parseQuickAdd('remind me to call the bank at 3', now)).toMatchObject({ title: 'Call the bank', startsAt: t(2026, 11, 30, 15) });
  });

  it('a window with a shared pm', () => {
    const r = parseQuickAdd('Pick up the kids between 2 and 3:30pm', now);
    expect(r.title).toBe('Pick up the kids');
    expect([r.startsAt, r.endsAt]).toEqual([t(2026, 11, 30, 14), t(2026, 11, 30, 15, 30)]);
  });

  it('every 2 hours from 9am to 5pm daily', () => {
    const r = parseQuickAdd('Drink water every 2 hours from 9am to 5pm', now);
    expect(r).toMatchObject({ title: 'Drink water', everyMin: 120, repeat: 'daily' });
    expect(new Date(r.startsAt!).getHours()).toBe(9);
    expect(new Date(r.endsAt!).getHours()).toBe(17);
  });

  it('every Sunday at 7 → weekly, evening', () => {
    const r = parseQuickAdd('Call mum every Sunday at 7', now);
    expect(r).toMatchObject({ title: 'Call mum', repeat: 'weekly', repeatDays: [0] });
    expect(r.startsAt).toBe(t(2026, 12, 6, 19));
  });

  it('every Mon and Thu', () => {
    expect(parseQuickAdd('Gym every mon and thu 6am', now)).toMatchObject({ title: 'Gym', repeat: 'weekly', repeatDays: [1, 4] });
  });

  it('in 25 min', () => {
    expect(parseQuickAdd('Take the cake out in 25 min', now)).toMatchObject({ title: 'Take the cake out', startsAt: now + 25 * MINUTE });
  });

  it('alarm keyword', () => {
    expect(parseQuickAdd('Wake me at 5:30am tomorrow', now)).toMatchObject({ alert: 'alarm', startsAt: t(2026, 12, 1, 5, 30) });
  });

  it('a date, day first', () => {
    expect(parseQuickAdd('Renew licence on 15 Jan', now).startsAt).toBe(t(2027, 1, 15, 9));
    expect(parseQuickAdd('Insurance 15/12', now).startsAt).toBe(t(2026, 12, 15, 9));
  });

  it('a time already past today means tomorrow', () => {
    expect(parseQuickAdd('Stretch at 8am', now).startsAt).toBe(t(2026, 12, 1, 8));
  });

  it('monthly with nothing else starts tomorrow 9 AM', () => {
    expect(parseQuickAdd('Pay the card monthly', now)).toMatchObject({ title: 'Pay the card', repeat: 'monthly', startsAt: t(2026, 12, 1, 9) });
  });

  it('plain text stays plain', () => {
    expect(parseQuickAdd('Buy milk', now)).toMatchObject({ title: 'Buy milk', startsAt: null, understood: [] });
  });
});
