/**
 * Optional extras the user can switch on, one at a time.
 *
 * The app's core is the funding board, and everything on the dashboard earns
 * its place by being about money moving this month. A fuel log is genuinely
 * useful to someone who drives and pure noise to someone who does not — so
 * rather than shipping it to everybody and apologising with a settings toggle
 * buried later, these are OFF by default and appear only once asked for.
 *
 * The registry is plain data so a new mini app is one entry here plus its
 * screens. Nothing else in the app needs to learn about it.
 *
 * Enabled ids live in a single `settings` row rather than a table of their own:
 * the set is a handful of short strings, and a table would mean a migration
 * every time one is added.
 */

import type { Ionicons } from '@expo/vector-icons';

export type MiniAppId = 'fuel' | 'health' | 'buddyloans' | 'trackers' | 'documents' | 'links' | 'trips' | 'cycle' | 'reminders';

export interface MiniApp {
  id: MiniAppId;
  /** Shown in the settings list and on the dashboard card. */
  name: string;
  /** One line saying what it does, for the settings row. */
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
  /** Accent for the dashboard card, so each mini app is recognisable. */
  color: string;
  /** Where the dashboard card and the settings row navigate to. */
  route: string;
}

export const MINI_APPS: MiniApp[] = [
  {
    id: 'reminders',
    name: 'Reminders',
    description:
      'Reminders that ring like an alarm until you tap Got it — for a time or a time window, with repeats like every 2 hours, early warnings and a lock screen widget.',
    icon: 'alarm-outline',
    /*
     * Blue (category `blue`): calm rather than alarm-orange, and distinct from
     * the sky, indigo and teal the other add-ons use.
     * Never used as text: the dashboard's Glyph draws it as a tile only.
     */
    color: '#2563EB',
    route: '/mini/reminders',
  },
  {
    id: 'fuel',
    name: 'Fuel & vehicles',
    description: 'Track fill-ups, real tank-to-tank mileage, trip costs and services.',
    icon: 'car-sport-outline',
    color: '#0E9F6E',
    route: '/mini/fuel',
  },
  {
    id: 'buddyloans',
    name: 'Buddy loans',
    description: 'Money you lend to friends and family. See who owes you and when it is due back.',
    icon: 'people-outline',
    /*
     * Teal — the far end of the app's own brand gradient (blue → teal), so the
     * add-on reads as part of the product rather than a bolt-on. Distinct from
     * Fuel's green and Health's pink at a glance, which is the whole point of
     * each mini app having its own.
     */
    color: '#0E7C86',
    route: '/mini/buddyloans',
  },
  {
    id: 'trackers',
    name: 'Usage tracker',
    description:
      'How long things last — gas cylinders, water bottles, filters. Track what you replace, what it costs, and when the next one is due.',
    icon: 'repeat-outline',
    color: '#7C3AED',
    route: '/mini/trackers',
  },
  {
    id: 'documents',
    name: 'Documents',
    description:
      'Keep PDFs, photos and files in your own folders, with notes and tags. Find any of them from Search on the home screen.',
    icon: 'folder-open-outline',
    /*
     * Gold: a manila-folder yellow, and the one hue no other add-on uses.
     * Never used as text: the dashboard's Glyph draws it as a tile only.
     */
    color: '#CA8A04',
    route: '/mini/documents',
  },
  {
    /*
     * Shown as "Collections"; the id stays 'links' because it is what devices
     * already have stored as switched on.
     */
    id: 'links',
    name: 'Collections',
    description:
      'Keep reels, posts, places and pages in collections — ideas for a trip, a wishlist, recipes to try. Share a link from any app straight into Dayly.',
    icon: 'albums-outline',
    /*
     * Sky: the open web. Distinct from Documents' gold beside it and from the
     * brand blue, which is reserved for actions.
     */
    color: '#0284C7',
    route: '/mini/links',
  },
  {
    id: 'trips',
    name: 'Trip planner',
    description:
      'Plan trips with AI: days, a free map with directions from home, a checklist and a budget — built from the places you saved in Collections, or from scratch.',
    icon: 'airplane-outline',
    // Indigo: the one hue no other add-on uses.
    color: '#4F46E5',
    route: '/mini/trips',
  },
  {
    id: 'health',
    name: 'Health records',
    description:
      'Medicines, doses taken, doctor visits, prescriptions, readings and lab reports — one timeline per family member.',
    icon: 'heart-outline',
    color: '#D6336C',
    route: '/mini/health',
  },
  {
    id: 'cycle',
    name: 'Periods & best days',
    description:
      'Track your cycle or your partner\'s: periods, the fertile window and the best days — to try for a baby or to take extra care. Worked out from research, with friendly reminders.',
    icon: 'flower-outline',
    /*
     * Fuchsia: soft and warm, and the one hue no other add-on uses — Health's
     * pink sits beside it, so the brighter, purpler one keeps them apart.
     */
    color: '#DB2777',
    route: '/mini/cycle',
  },
];

export function miniAppById(id: string): MiniApp | undefined {
  return MINI_APPS.find((app) => app.id === id);
}

/**
 * Read the stored list into a set of ids.
 *
 * Tolerant of anything the column might hold: an absent key on a device that
 * has never opened the section, stray whitespace, and — importantly — ids that
 * no longer exist, so removing a mini app from the registry cannot leave a
 * device pointing at a route that was deleted with it.
 */
export function parseEnabled(raw: string | undefined | null): Set<MiniAppId> {
  if (!raw) return new Set();

  const known = new Set(MINI_APPS.map((app) => app.id as string));

  return new Set(
    raw
      .split(',')
      .map((id) => id.trim())
      .filter((id) => known.has(id)) as MiniAppId[],
  );
}

/**
 * Serialise back to the stored form.
 *
 * Sorted by registry order rather than insertion order, so the value is stable:
 * enabling A then B and enabling B then A produce the same string, and a diff
 * of the settings table does not churn.
 */
export function serialiseEnabled(enabled: ReadonlySet<MiniAppId>): string {
  return MINI_APPS.filter((app) => enabled.has(app.id))
    .map((app) => app.id)
    .join(',');
}

/**
 * The registry entries that are currently switched on.
 *
 * In the user's own arrangement when `orderRaw` is given (the home grid's
 * drag-to-reorder), otherwise registry order. Anything the saved order does not
 * mention — an add-on switched on after the last rearrange — goes at the end,
 * the way a newly installed app lands on the last home-screen page.
 */
export function enabledMiniApps(
  raw: string | undefined | null,
  orderRaw?: string | undefined | null,
): MiniApp[] {
  const enabled = parseEnabled(raw);
  return orderMiniApps(
    MINI_APPS.filter((app) => enabled.has(app.id)),
    orderRaw,
  );
}

/**
 * Sort add-ons by a saved comma-separated id order.
 *
 * Kept separate from the enabled list on purpose: switching an add-on off and
 * back on should bring it back where the user had put it, and the enabled
 * string stays in its stable registry order (see `serialiseEnabled`).
 * Unknown ids in the saved order are ignored; unmentioned apps keep their
 * relative order after the mentioned ones.
 */
export function orderMiniApps<T extends { id: string }>(
  apps: readonly T[],
  orderRaw: string | undefined | null,
): T[] {
  const order = parseOrder(orderRaw);
  if (order.length === 0) return [...apps];
  const rank = new Map(order.map((id, index) => [id, index]));
  return apps
    .map((app, index) => ({ app, index }))
    .sort((a, b) => {
      const ra = rank.get(a.app.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.app.id) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb || a.index - b.index;
    })
    .map(({ app }) => app);
}

function parseOrder(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const known = new Set(MINI_APPS.map((app) => app.id as string));
  const seen = new Set<string>();
  return raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => known.has(id) && !seen.has(id) && Boolean(seen.add(id)));
}

/**
 * The new saved order after the user rearranged the VISIBLE (enabled) ones.
 *
 * Disabled add-ons that already had a place keep it relative to each other
 * and are appended after the visible ones, so switching one back on returns
 * it near where it was rather than losing it.
 */
export function reorderMiniApps(
  orderRaw: string | undefined | null,
  visibleIds: readonly string[],
): string {
  const known = new Set(MINI_APPS.map((app) => app.id as string));
  const visible = visibleIds.filter((id) => known.has(id));
  const shown = new Set(visible);
  const rest = parseOrder(orderRaw).filter((id) => !shown.has(id));
  return [...visible, ...rest].join(',');
}

/** Flip one id on or off, returning the new stored string. */
export function toggleMiniApp(
  raw: string | undefined | null,
  id: MiniAppId,
  on: boolean,
): string {
  const next = parseEnabled(raw);
  if (on) next.add(id);
  else next.delete(id);
  return serialiseEnabled(next);
}
