/**
 * The reminders a cycle sends: friendly, few, and only ever about the next
 * two cycles (iOS keeps at most 64 pending notifications for the whole app).
 */

import { addDays, cautionDays, dayNumber, isoOf, type CycleModel, type Goal } from './cycle';
import { possessive, type Who } from './wording';

export interface CycleReminder {
  /** Stable per event, so a rebuild replaces rather than duplicates. */
  key: string;
  /** YYYY-MM-DD; fired at 9:00 local. */
  day: string;
  title: string;
  body: string;
}

const DISCREET = { title: 'Dayly', body: 'You have a note for today. Tap to see it.' };

export function cycleReminders(input: {
  model: CycleModel;
  goal: Goal;
  who: Who;
  today: string;
  discreet: boolean;
}): CycleReminder[] {
  const { model, goal, who, today, discreet } = input;
  const { current, expected } = model;
  if (!current || !expected) return [];
  const her = possessive(who);
  const out: CycleReminder[] = [];

  // Nothing about fertile days is promised from a date that has passed.
  if (model.lateBy === 0 && goal === 'conceive') {
    // This cycle and the next. Worked from each window itself: walking on from
    // today cut a window already begun short and lost its peak reminder.
    for (const c of model.cycles.slice(model.cycles.indexOf(current)).slice(0, 2)) {
      const from = isoOf(c.ovulation - 2);
      const peak = isoOf(c.ovulation - 1);
      out.push(
        {
          key: `best:${from}`,
          day: addDays(from, -1),
          title: 'The best days start tomorrow',
          body: `${cap(her)} best days to try are likely ${short(from)} to ${short(isoOf(c.ovulation))}. Trying every day or two gives the best chance.`,
        },
        {
          key: `peak:${peak}`,
          day: peak,
          title: 'Today is a peak day',
          body: 'Likely one of the best days this cycle. Good luck to you both.',
        },
      );
    }
  }

  // With no calendar rule every day needs care, so there is no start to announce.
  // There is deliberately no "fertile days are over" reminder: it would be
  // scheduled on a guess and read as permission.
  if (model.lateBy === 0 && goal === 'avoid' && model.calendar.days) {
    let from = today;
    for (let i = 0; i < 2; i++) {
      const care = cautionDays(model, from);
      if (!care) break;
      out.push({
        key: `care:${care.from}`,
        day: addDays(care.from, -1),
        title: 'Fertile days start tomorrow',
        body: `Use protection from tomorrow until at least ${short(care.to)}. Other days are lower chance, never zero.`,
      });
      from = addDays(care.to, 1);
    }
  }

  // Period reminder, two days ahead, for every goal.
  out.push({
    key: `period:${expected}`,
    day: addDays(expected, -2),
    title: 'Period expected in about 2 days',
    body:
      who.relation === 'self'
        ? `Around ${short(expected)}, but it can come early. A good time to keep supplies in your bag.`
        : `${cap(her)} period is expected around ${short(expected)}. A little extra care and kindness goes a long way.`,
  });

  if (goal !== 'track') {
    // NHS: a test is most reliable from the first day of a missed period.
    out.push({
      key: `test:${expected}`,
      day: addDays(expected, 1),
      title: 'Has the period started?',
      body: 'If it has, log the first day. If it is late and pregnancy is possible, a home test works from now.',
    });
  }

  const t = dayNumber(today);
  return out
    // Today's counts: saved before 9:00 it still fires, and the scheduler drops past times.
    .filter((r) => dayNumber(r.day) >= t)
    .sort((a, b) => dayNumber(a.day) - dayNumber(b.day))
    .slice(0, 12)
    .map((r) => (discreet ? { ...r, ...DISCREET } : r));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "24 Nov". */
export function short(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
