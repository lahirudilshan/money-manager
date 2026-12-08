/**
 * Track-only, shared: pull which kinds of spending most people track without
 * a budget, and offer this device's own answers. See logic/trackOnly.ts.
 *
 * Runs inside the catalog sync, so it follows the same "Share with other
 * users" switch, and like it every failure is silent: offline, the app asks
 * about the shipped seed list only.
 */

import { settingsRepo } from '~/db/repositories';
import { getDeviceId } from '~/shared/lib/deviceId';
import { isCatalogConfigured, pullTrackOnlyHints, pushBudgetStyles } from '~/shared/lib/catalogApi';
import { SEED_TRACK_ONLY_HINTS, trackOnlyVotes } from '~/features/budget/logic/trackOnly';
import type { CategoryHint } from '~/features/sms/logic/smsCategoryHints';

const PULLED_KEY = 'trackOnlyHints';
const SENT_KEY = 'trackOnlyVotesSent';

/** The seed plus what the crowd agreed on at the last sync. */
export function crowdTrackOnlyHints(): Set<string> {
  const hints = new Set<string>(SEED_TRACK_ONLY_HINTS);
  try {
    const pulled = JSON.parse(settingsRepo.get(PULLED_KEY) ?? '[]') as unknown;
    if (Array.isArray(pulled)) for (const h of pulled) if (typeof h === 'string') hints.add(h);
  } catch {
    // A bad stored value is the same as none.
  }
  return hints;
}

export async function syncBudgetStyles(
  categories: readonly { trackOnly: boolean | null | undefined; hint: CategoryHint | null }[],
): Promise<void> {
  if (!isCatalogConfigured()) return;
  try {
    const pulled = await pullTrackOnlyHints();
    settingsRepo.set(PULLED_KEY, JSON.stringify(pulled));

    const votes = trackOnlyVotes(categories).sort((a, b) => a.hint.localeCompare(b.hint));
    const payload = JSON.stringify(votes);
    // Only when an answer changed — one vote per device per hint, re-sending is noise.
    if (votes.length === 0 || settingsRepo.get(SENT_KEY) === payload) return;
    const deviceId = await getDeviceId();
    if (deviceId && (await pushBudgetStyles(deviceId, votes))) settingsRepo.set(SENT_KEY, payload);
  } catch {
    // Silent, like the rest of the catalog sync.
  }
}
