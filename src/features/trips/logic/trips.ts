/**
 * Trip planner add-on: where a trip stands in time, in what order trips are
 * listed, which links feed a trip's plan, and its checklist. Pure.
 */

export type TripPhase = 'unplanned' | 'upcoming' | 'now' | 'past';

export interface TripTiming {
  phase: TripPhase;
  /** "In 12 days", "Tomorrow", "Day 2 of 5", "Last month". */
  label: string;
  /** Days until it starts (upcoming only). */
  daysUntil: number | null;
}

const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseDay(day: string | null | undefined): Date | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function toDay(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Where a trip stands relative to today. */
export function tripTiming(
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  today: Date = new Date(),
): TripTiming {
  const start = parseDay(startsOn);
  const end = parseDay(endsOn) ?? start;
  if (!start || !end) return { phase: 'unplanned', label: 'No dates yet', daysUntil: null };
  const t = startOfDay(today);
  const s = start.getTime();
  const e = Math.max(end.getTime(), s);

  if (t < s) {
    const days = Math.round((s - t) / DAY);
    const label =
      days === 1
        ? 'Tomorrow'
        : days < 14
          ? `In ${days} days`
          : days < 60
            ? `In ${Math.round(days / 7)} weeks`
            : `In ${Math.round(days / 30)} months`;
    return { phase: 'upcoming', label, daysUntil: days };
  }
  if (t <= e) {
    const day = Math.round((t - s) / DAY) + 1;
    const total = Math.round((e - s) / DAY) + 1;
    return { phase: 'now', label: total === 1 ? 'Today' : `Day ${day} of ${total}`, daysUntil: 0 };
  }
  const ago = Math.round((t - e) / DAY);
  /*
   * Said as time since it ENDED. "This week" under "Past trips" read as a trip
   * still to come, and 7–10 days came out as "1 weeks ago".
   */
  const weeks = Math.round(ago / 7);
  const months = Math.round(ago / 30);
  const label =
    ago <= 1
      ? 'Yesterday'
      : ago < 7
        ? `${ago} days ago`
        : ago < 45
          ? weeks === 1
            ? 'Last week'
            : `${weeks} weeks ago`
          : months === 1
            ? 'A month ago'
            : `${months} months ago`;
  return { phase: 'past', label, daysUntil: null };
}

/** "12 – 15 Dec", "28 Dec 2026 – 2 Jan 2027", "12 Dec". Year only when not this year. */
export function formatTripDates(
  startsOn: string | null | undefined,
  endsOn: string | null | undefined,
  today: Date = new Date(),
): string | null {
  const start = parseDay(startsOn);
  if (!start) return null;
  const end = parseDay(endsOn);
  const year = (d: Date) => (d.getFullYear() === today.getFullYear() ? '' : ` ${d.getFullYear()}`);
  const one = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  if (!end || end.getTime() <= start.getTime()) return `${one(start)}${year(start)}`;
  if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
    return `${start.getDate()} – ${one(end)}${year(end)}`;
  }
  if (start.getFullYear() === end.getFullYear()) return `${one(start)} – ${one(end)}${year(end)}`;
  return `${one(start)}${year(start) || ` ${start.getFullYear()}`} – ${one(end)} ${end.getFullYear()}`;
}

export interface TripLike {
  id: string;
  pinned: boolean;
  startsOn: string | null;
  endsOn: string | null;
  updatedAt: Date;
}

export interface TripSections<T> {
  now: T[];
  upcoming: T[];
  someday: T[];
  past: T[];
}

/**
 * Trips grouped the way someone thinks about them: the one happening now,
 * then the next ones soonest first, then the undated ideas, then the past —
 * newest first. Pinned trips lead their own group.
 */
export function groupTrips<T extends TripLike>(trips: readonly T[], today: Date = new Date()): TripSections<T> {
  const out: TripSections<T> = { now: [], upcoming: [], someday: [], past: [] };
  for (const trip of trips) {
    const phase = tripTiming(trip.startsOn, trip.endsOn, today).phase;
    (phase === 'unplanned' ? out.someday : out[phase]).push(trip);
  }
  const pinnedFirst = (a: T, b: T) => Number(b.pinned) - Number(a.pinned);
  out.now.sort((a, b) => pinnedFirst(a, b) || (a.startsOn ?? '').localeCompare(b.startsOn ?? ''));
  out.upcoming.sort((a, b) => pinnedFirst(a, b) || (a.startsOn ?? '').localeCompare(b.startsOn ?? ''));
  out.someday.sort((a, b) => pinnedFirst(a, b) || b.updatedAt.getTime() - a.updatedAt.getTime());
  out.past.sort((a, b) => pinnedFirst(a, b) || (b.endsOn ?? b.startsOn ?? '').localeCompare(a.endsOn ?? a.startsOn ?? ''));
  return out;
}

/** Collection ids a trip reads, in order, de-duplicated. */
export function parseCollectionIds(raw: string | null | undefined): string[] {
  return [...new Set((raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
}

export function serialiseCollectionIds(ids: readonly string[]): string | null {
  const clean = [...new Set(ids.filter(Boolean))];
  return clean.length ? clean.join(',') : null;
}

/** The links that feed a trip: every live link in its collections, not-done first. */
export function tripLinks<T extends { boardId: string | null; done: boolean; createdAt: Date }>(
  links: readonly T[],
  collectionIds: readonly string[],
): T[] {
  const wanted = new Set(collectionIds);
  return links
    .filter((l) => l.boardId !== null && wanted.has(l.boardId))
    .sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt.getTime() - a.createdAt.getTime());
}

/** Checklist items ticked, from the stored JSON. Tolerant of anything. */
export function parseChecklistDone(raw: string | null | undefined): Set<string> {
  try {
    const list = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Tick or untick one item; returns the JSON to store. */
export function toggleChecklist(raw: string | null | undefined, item: string): string {
  const done = parseChecklistDone(raw);
  if (done.has(item)) done.delete(item);
  else done.add(item);
  return JSON.stringify([...done]);
}

export interface BoardForMigration {
  id: string;
  name: string;
  kind: string;
  place: string | null;
  startsOn: string | null;
  endsOn: string | null;
  note: string | null;
  aiOn: boolean;
  aiPlan: string | null;
  aiPlanAt: Date | null;
  aiPlanBasis: string | null;
}

/**
 * The trips that the old "trip board" planner implies. Before the Trip
 * planner was its own add-on, a board of kind trip carried a place, dates and
 * an AI plan; each such board becomes a trip that reads that board's links,
 * keeping its plan. A board with none of those is just a collection.
 */
export function tripsFromBoards(boards: readonly BoardForMigration[]) {
  return boards
    .filter((b) => b.kind === 'trip' && (b.aiOn || b.aiPlan || b.startsOn || b.place))
    .map((b) => ({
      name: b.name,
      place: b.place,
      startsOn: b.startsOn,
      endsOn: b.endsOn,
      note: b.note,
      collectionIds: b.id,
      aiPlan: b.aiPlan,
      aiPlanAt: b.aiPlanAt,
      aiPlanBasis: b.aiPlanBasis,
    }));
}
