/**
 * Whether a period can be saved. A wrong date here moves every prediction, so
 * each refusal says what to do instead.
 *
 * Pure: no React, no database.
 */

import { daysBetween, MAX_PERIOD_DAYS, SAME_PERIOD_DAYS, type PeriodInput } from './cycle';
import { short } from './reminders';

export function checkPeriod(
  entry: PeriodInput,
  saved: readonly (PeriodInput & { id: string })[],
  editingId: string | null,
  today: string,
): string | null {
  const { startsOn, endsOn } = entry;
  if (daysBetween(startsOn, today) < 0 || (endsOn && daysBetween(endsOn, today) < 0)) return 'A day that has not come yet cannot be logged.';
  if (endsOn) {
    const days = daysBetween(startsOn, endsOn) + 1;
    if (days < 1) return 'The last day is before the first day.';
    if (days > MAX_PERIOD_DAYS) return `That is ${days} days of bleeding. Check the dates, and see a doctor if it is right.`;
  }
  const before = saved.find((p) => p.id === editingId);
  for (const p of saved) {
    if (p.id === editingId) continue;
    const gap = daysBetween(startsOn, p.startsOn);
    // An older entry that already sits this close can still have its end corrected.
    if (Math.abs(gap) < SAME_PERIOD_DAYS && before?.startsOn !== startsOn) {
      return `A period starting ${short(p.startsOn)} is already logged. Edit that one instead.`;
    }
    if (endsOn && gap > 0 && daysBetween(endsOn, p.startsOn) <= 0) return `It overlaps the period starting ${short(p.startsOn)}.`;
  }
  return null;
}
