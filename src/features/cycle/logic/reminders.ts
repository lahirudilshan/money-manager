/**
 * The reminders a cycle sends: friendly, few, and only ever about the next
 * two cycles (iOS keeps at most 64 pending notifications for the whole app).
 */

import { addDays, bestDays, cautionDays, dayNumber, type CycleModel, type Goal } from './cycle';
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
  if (!model.nextPeriod) return [];
  const her = possessive(who);
  const out: CycleReminder[] = [];

  // Two cycles ahead: walk from today, one window at a time.
  let from = today;
  for (let cycle = 0; cycle < 2; cycle++) {
    if (goal === 'conceive') {
      const best = bestDays(model, from);
      if (!best) break;
      out.push({
        key: `best:${best.from}`,
        day: addDays(best.from, -1),
        title: 'The best days start tomorrow',
        body: `${cap(her)} most fertile days begin tomorrow. Trying every day or two until ${short(best.to)} gives the best chance.`,
      });
      const peak = peakDay(model, best.from, best.to);
      if (peak) {
        out.push({
          key: `peak:${peak}`,
          day: peak,
          title: 'Today is a peak day',
          body: 'One of the highest-chance days this cycle. Good luck to you both.',
        });
      }
      from = addDays(best.to, 1);
    } else if (goal === 'avoid') {
      const care = cautionDays(model, from);
      if (!care) break;
      out.push({
        key: `care:${care.from}`,
        day: addDays(care.from, -1),
        title: 'Fertile days start tomorrow',
        body: `Take extra care from tomorrow until ${short(care.to)}. Use protection on these days.`,
      });
      out.push({
        key: `cared:${care.to}`,
        day: addDays(care.to, 1),
        title: 'The fertile days have passed',
        body: 'The chance is lower now, though never zero. Protection is still the sure way.',
      });
      from = addDays(care.to, 1);
    }
  }

  // Period reminders, two days ahead — for every goal.
  const period = model.nextPeriod;
  out.push({
    key: `period:${period}`,
    day: addDays(period, -2),
    title: 'Period expected in 2 days',
    body:
      who.relation === 'self'
        ? `Around ${short(period)}. A good time to keep supplies in your bag.`
        : `${cap(her)} period is expected around ${short(period)}. A little extra care and kindness goes a long way.`,
  });

  if (goal === 'conceive') {
    // A late period is the moment someone trying wants to know about.
    out.push({
      key: `test:${period}`,
      day: addDays(period, 3),
      title: 'Period a few days late?',
      body: 'If it has not started, a home pregnancy test is reliable from now. Log the period if it came.',
    });
  }

  const t = dayNumber(today);
  return out
    .filter((r) => dayNumber(r.day) > t)
    .sort((a, b) => dayNumber(a.day) - dayNumber(b.day))
    .slice(0, 12)
    .map((r) => (discreet ? { ...r, ...DISCREET } : r));
}

function peakDay(model: CycleModel, from: string, to: string): string | null {
  let best: string | null = null;
  let chance = 0;
  for (let d = from; dayNumber(d) <= dayNumber(to); d = addDays(d, 1)) {
    const c = model.info(d).chance;
    if (c > chance) {
      chance = c;
      best = d;
    }
  }
  return best;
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
