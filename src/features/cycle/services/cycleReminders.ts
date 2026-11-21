/**
 * Glue between the stored cycle and the phone's notification queue — kept out
 * of `logic/` because it reads the database.
 */

import { cycleRepo } from '~/db/repositories/cycle';
import { settingsRepo, SETTINGS_KEYS } from '~/db/repositories/settings';
import { parseEnabled } from '~/shared/lib/miniApps';
import { syncCycleReminders } from '~/shared/lib/notifications';
import { buildCycleModel, fromIso, toIso, type Goal } from '../logic/cycle';
import { cycleReminders } from '../logic/reminders';
import type { Relation } from '../logic/wording';

/** Rebuild from what is saved; clears them when the add-on or the switch is off. */
export async function resyncCycleReminders(): Promise<number> {
  try {
    const enabled = parseEnabled(settingsRepo.get(SETTINGS_KEYS.miniApps)).has('cycle');
    const profile = enabled ? cycleRepo.profile() : undefined;
    if (!profile || !profile.notify) return await syncCycleReminders([]);

    const today = toIso(new Date());
    const model = buildCycleModel({
      periods: cycleRepo.periods(profile.id),
      logs: cycleRepo.logs(profile.id),
      settings: { cycleLength: profile.cycleLength, periodLength: profile.periodLength },
      today,
    });
    const plan = cycleReminders({
      model,
      goal: profile.goal as Goal,
      who: { relation: profile.relation as Relation, name: profile.name },
      today,
      discreet: profile.notifyDiscreet,
    });
    return await syncCycleReminders(
      plan.map((r) => {
        const fireAt = fromIso(r.day);
        fireAt.setHours(9, 0, 0, 0);
        return { key: r.key, fireAt, title: r.title, body: r.body, route: '/mini/cycle' };
      }),
    );
  } catch (error) {
    console.warn('Cycle reminders skipped:', error);
    return 0;
  }
}
