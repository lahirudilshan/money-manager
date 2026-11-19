import { describe, expect, it } from 'vitest';
import {
  formatTripDates,
  groupTrips,
  parseChecklistDone,
  parseCollectionIds,
  serialiseCollectionIds,
  toggleChecklist,
  tripLinks,
  tripsFromBoards,
  tripTiming,
} from '../trips';

const today = new Date(2026, 10, 17);

describe('trip timing', () => {
  it('counts a trip down, through, and past', () => {
    expect(tripTiming(null, null, today).phase).toBe('unplanned');
    expect(tripTiming('2026-11-18', '2026-11-20', today).label).toBe('Tomorrow');
    expect(tripTiming('2026-11-29', null, today).label).toBe('In 12 days');
    expect(tripTiming('2026-12-20', null, today).label).toBe('In 5 weeks');
    expect(tripTiming('2026-11-16', '2026-11-20', today).label).toBe('Day 2 of 5');
    expect(tripTiming('2026-11-01', '2026-11-03', today)).toMatchObject({ phase: 'past', label: '2 weeks ago' });
  });

  it('formats trip dates compactly', () => {
    expect(formatTripDates('2026-12-12', '2026-12-15', today)).toBe('12 – 15 Dec');
    expect(formatTripDates('2026-12-28', '2027-01-02', today)).toBe('28 Dec 2026 – 2 Jan 2027');
    expect(formatTripDates('2026-12-12', null, today)).toBe('12 Dec');
    expect(formatTripDates(null, null, today)).toBeNull();
  });
});

describe('trip lists', () => {
  const t = (id: string, startsOn: string | null, endsOn: string | null = null, pinned = false, updated = 0) => ({
    id,
    pinned,
    startsOn,
    endsOn,
    updatedAt: new Date(updated),
  });

  it('groups now, upcoming soonest first, someday, past newest first', () => {
    const g = groupTrips(
      [
        t('far', '2027-03-01'),
        t('near', '2026-11-25'),
        t('now', '2026-11-16', '2026-11-19'),
        t('idea', null, null, false, 5),
        t('old', '2026-01-01'),
        t('older', '2025-06-01'),
        t('pinned-far', '2027-05-01', null, true),
      ],
      today,
    );
    expect(g.now.map((x) => x.id)).toEqual(['now']);
    expect(g.upcoming.map((x) => x.id)).toEqual(['pinned-far', 'near', 'far']);
    expect(g.someday.map((x) => x.id)).toEqual(['idea']);
    expect(g.past.map((x) => x.id)).toEqual(['old', 'older']);
  });

  it('reads links from its collections, not-done first', () => {
    const l = (id: string, boardId: string | null, done = false, at = 0) => ({ id, boardId, done, createdAt: new Date(at) });
    const links = [l('a', 'c1', true, 9), l('b', 'c1', false, 1), l('c', 'c2'), l('d', null), l('e', 'c3')];
    expect(tripLinks(links, ['c1', 'c2']).map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(tripLinks(links, [])).toEqual([]);
  });

  it('round-trips collection ids without duplicates', () => {
    expect(parseCollectionIds(' a, b,a ,,')).toEqual(['a', 'b']);
    expect(serialiseCollectionIds(['a', 'b', 'a'])).toBe('a,b');
    expect(serialiseCollectionIds([])).toBeNull();
  });

  it('ticks and unticks checklist items, tolerating bad JSON', () => {
    const once = toggleChecklist(null, 'Book train');
    expect([...parseChecklistDone(once)]).toEqual(['Book train']);
    expect([...parseChecklistDone(toggleChecklist(once, 'Book train'))]).toEqual([]);
    expect(parseChecklistDone('not json').size).toBe(0);
  });
});

describe('moving old trip boards', () => {
  const board = (over: Partial<Parameters<typeof tripsFromBoards>[0][number]>) => ({
    id: 'b',
    name: 'Ella in December',
    kind: 'trip',
    place: null,
    startsOn: null,
    endsOn: null,
    note: null,
    aiOn: false,
    aiPlan: null,
    aiPlanAt: null,
    aiPlanBasis: null,
    ...over,
  });

  it('turns a planned or dated trip board into a trip that reads it', () => {
    const made = tripsFromBoards([
      board({ id: 'planned', aiOn: true, aiPlan: '{"summary":"x"}', place: 'Ella', startsOn: '2026-12-12' }),
      board({ id: 'bare' }),
      board({ id: 'recipes', kind: 'food', aiOn: true }),
    ]);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ name: 'Ella in December', place: 'Ella', collectionIds: 'planned', aiPlan: '{"summary":"x"}' });
  });
});
