import { describe, expect, it } from 'vitest';
import {
  destinationPrompt,
  readDestinations,
  allStops,
  allStopsRoutes,
  googleMapsPlaceUrl,
  googleMapsRouteUrl,
  linksSincePlan,
  mappablePlaces,
  parseStoredPlan,
  planBasis,
  scriptSafeJson,
  plannerPrompt,
  readTripPlan,
  stopsOf,
  tripDays,
} from '../tripPlan';

const reply = {
  summary: 'Three days around Ella: hikes, the bridge and tea country.',
  bestTime: 'January to April, drier mornings.',
  places: [
    { name: 'Nine Arches Bridge', kind: 'see', area: 'Ella', lat: 6.8768, lng: 81.0608, why: 'The train crossing', linkIndex: 0, time: '1 hour' },
    { name: 'Little Adam’s Peak', kind: 'do', area: 'Ella', lat: 6.8667, lng: 81.0617, why: null, linkIndex: 7, time: null },
    { name: 'Made-up Cafe', kind: 'dine', area: 'Ella', lat: 0, lng: 0, why: 'x', linkIndex: 1, time: null },
    { name: 'nine arches bridge', kind: 'see', area: null, lat: 1, lng: 1, why: null, linkIndex: 0, time: null },
    { name: '', kind: 'see' },
  ],
  nearby: [
    { name: 'Ravana Falls', kind: 'see', area: 'Ella', lat: 6.8411, lng: 81.0544, why: 'On the way out', linkIndex: 2, time: '30 min' },
    { name: 'Nine Arches Bridge', kind: 'see', area: 'Ella', lat: 6.87, lng: 81.06, why: 'dup', linkIndex: null, time: null },
  ],
  days: [
    { title: 'Day 1 · Ella', stops: ['Nine Arches Bridge', 'Little Adam’s Peak', 'Nowhere'], note: 'Start early' },
    { title: 'Day 2', stops: ['Invented place'], note: null },
  ],
  tips: ['Take the 6am train', '', 42],
  budget: { low: 45000, high: 90000, currency: 'lkr', note: 'Per person' },
};

describe('reading the AI plan', () => {
  const plan = readTripPlan(reply, 2)!;

  it('keeps real places, drops nonsense pins, duplicates and bad link refs', () => {
    expect(plan.places.map((p) => p.name)).toEqual(['Nine Arches Bridge', 'Little Adam’s Peak', 'Made-up Cafe']);
    expect(plan.places[1].linkIndex).toBeNull(); // index 7 of 2 links
    expect(plan.places[2]).toMatchObject({ kind: 'other', lat: null, lng: null }); // unknown kind, (0,0)
  });

  it('keeps suggestions separate and never a saved place twice', () => {
    expect(plan.nearby.map((p) => p.name)).toEqual(['Ravana Falls']);
    expect(plan.nearby[0].linkIndex).toBeNull();
  });

  it('keeps only stops that are known places, and drops empty days', () => {
    expect(plan.days).toEqual([{ title: 'Day 1 · Ella', stops: ['Nine Arches Bridge', 'Little Adam’s Peak'], note: 'Start early' }]);
    expect(stopsOf(plan, plan.days[0]).map((p) => p.lat)).toEqual([6.8768, 6.8667]);
  });

  it('cleans tips and the budget', () => {
    expect(plan.tips).toEqual(['Take the 6am train']);
    expect(plan.budget).toEqual({ low: 45000, high: 90000, currency: 'LKR', note: 'Per person' });
    expect(readTripPlan({ ...reply, budget: { low: 9, high: 1, currency: 'LKR', note: null } }, 2)!.budget).toBeNull();
  });

  it('rejects a reply without a summary', () => {
    expect(readTripPlan({ places: [] }, 0)).toBeNull();
    expect(readTripPlan('nope', 0)).toBeNull();
  });

  it('maps only pinned places, saved before suggested', () => {
    expect(mappablePlaces(plan).map((p) => [p.name, p.suggested])).toEqual([
      ['Nine Arches Bridge', false],
      ['Little Adam’s Peak', false],
      ['Ravana Falls', true],
    ]);
  });
});

describe('planner helpers', () => {
  it('counts trip days', () => {
    expect(tripDays('2026-12-12', '2026-12-15')).toBe(4);
    expect(tripDays('2026-12-12', null)).toBe(1);
    expect(tripDays(null, null)).toBeNull();
  });

  it('notices links added since the plan', () => {
    const basis = planBasis(['b', 'a']);
    expect(basis).toBe('a,b');
    expect(linksSincePlan(basis, ['a', 'b'])).toBe(0);
    expect(linksSincePlan(basis, ['a', 'b', 'c'])).toBe(1);
    expect(linksSincePlan(null, ['a'])).toBe(1);
  });

  it('builds free Google Maps links', () => {
    expect(googleMapsPlaceUrl({ name: 'X', area: null, lat: 6.9, lng: 79.8 })).toBe(
      'https://www.google.com/maps/search/?api=1&query=6.9%2C79.8',
    );
    expect(googleMapsPlaceUrl({ name: 'Galle Fort', area: 'Galle', lat: null, lng: null })).toContain('Galle%20Fort%2C%20Galle');
    const three = [
      { name: 'A', area: null, lat: 1, lng: 2 },
      { name: 'B', area: null, lat: 3, lng: 4 },
      { name: 'C', area: null, lat: 5, lng: 6 },
    ];
    // A place with its town is written by name — readable in Google Maps.
    expect(googleMapsRouteUrl([{ name: 'Nine Arches Bridge', area: 'Ella', lat: 6.8, lng: 81 }])).toContain(
      'destination=Nine%20Arches%20Bridge%2C%20Ella',
    );
    // From the live location: no origin, every stop but the last is a waypoint.
    const here = googleMapsRouteUrl(three)!;
    expect(here).not.toContain('origin=');
    expect(here).toContain('destination=5%2C6');
    expect(here).toContain('waypoints=1%2C2%7C3%2C4');
    // From home: the address is the origin.
    const home = googleMapsRouteUrl(three, { kind: 'address', address: 'Colombo 05' })!;
    expect(home).toContain('origin=Colombo%2005');
    expect(googleMapsRouteUrl([])).toBeNull();
  });

  it('opens the whole trip in day order, split to fit Google Maps', () => {
    const plan = readTripPlan(reply, 2)!;
    expect(allStops(plan).map((p) => p.name)).toEqual(['Nine Arches Bridge', 'Little Adam’s Peak', 'Made-up Cafe']);
    const many = {
      ...plan,
      days: [],
      places: Array.from({ length: 13 }, (_, i) => ({ ...plan.places[0], name: `P${i}`, lat: i + 1, lng: i + 1 })),
    };
    const parts = allStopsRoutes(many, { kind: 'here' });
    expect(parts.map((p) => p.count)).toEqual([10, 3]);
    expect(parts[0].url).not.toContain('origin=');
    // Part 2 starts where part 1 ended.
    expect(parts[1].url).toContain('origin=P9%2C%20Ella');
  });

  it('puts the dates, preferences and every link in the prompt', () => {
    const prompt = plannerPrompt({
      tripName: 'Ella in December',
      place: 'Ella',
      startsOn: '2026-12-12',
      endsOn: '2026-12-14',
      travellers: 5,
      party: 'family',
      pace: 'relaxed',
      budget: 'budget',
      interests: ['hikes', 'food', 'unknown'],
      note: null,
      currency: 'LKR',
      homeCountry: 'Sri Lanka',
      links: [
        { title: 'Nine Arches at sunrise', platform: 'Instagram', url: 'https://instagram.com/p/1', author: '@x', description: null, note: 'go early' },
      ],
    });
    expect(prompt).toContain('plan exactly 3 days');
    expect(prompt).toContain('Travellers: 5 (a family)');
    expect(prompt).toContain('at most 3 stops a day');
    expect(prompt).toContain('Budget: budget (guesthouses');
    expect(prompt).toContain('Interests: hikes, food.');
    expect(prompt).toContain('0: [Instagram] Nine Arches at sunrise');
    expect(prompt).toContain("traveller's note: go early");
    expect(prompt).toContain('Currency for money: LKR');
  });

  it('plans from scratch when there are no links', () => {
    const prompt = plannerPrompt({
      tripName: 'Japan', place: 'Japan', startsOn: null, endsOn: null, travellers: 1, pace: null, budget: null,
      interests: [], note: null, currency: 'LKR', homeCountry: null, links: [],
    });
    expect(prompt).toContain('No saved links — suggest the places yourself');
    expect(prompt).toContain('No dates yet');
  });

  it('reads a checklist and tolerates old plans without one', () => {
    const plan = readTripPlan({ ...reply, checklist: ['Book train', 'Book train', '', 'Pack a rain jacket'] }, 2)!;
    expect(plan.checklist).toEqual(['Book train', 'Pack a rain jacket']);
    expect(parseStoredPlan(JSON.stringify({ ...plan, checklist: undefined }))!.checklist).toEqual([]);
  });
});

describe('map data', () => {
  it('cannot end the inline script, and round-trips', () => {
    const data = [{ name: '</script><img src=x onerror=alert(1)>', area: 'a & b\u2028' }];
    const out = scriptSafeJson(data);
    expect(out).not.toMatch(/[<>&\u2028]/);
    expect(JSON.parse(out)).toEqual(data);
  });
});

describe('destination ideas', () => {
  it('describes the traveller, and keeps clean unique ideas', () => {
    const prompt = destinationPrompt({
      startsOn: '2026-12-12', endsOn: '2026-12-14', travellers: 2, party: 'couple', occasion: 'honeymoon',
      pace: 'relaxed', budget: 'comfort', interests: ['beach'], note: 'quiet places', currency: 'LKR', homeCountry: 'Sri Lanka',
    });
    expect(prompt).toContain('Occasion: a honeymoon');
    expect(prompt).toContain('(3 days)');
    expect(prompt).toContain('What they want: quiet places');
    const ideas = readDestinations({
      ideas: [
        { place: 'Mirissa', why: 'Quiet beaches and sunsets', bestFor: 'beach sunsets' },
        { place: 'mirissa', why: 'dup', bestFor: null },
        { place: '', why: 'x', bestFor: null },
        { place: 'Ella', why: '', bestFor: null },
      ],
    });
    expect(ideas).toEqual([{ place: 'Mirissa', why: 'Quiet beaches and sunsets', bestFor: 'beach sunsets' }]);
    expect(readDestinations(null)).toEqual([]);
  });
});

describe('tripPoints', () => {
  const plan = {
    summary: 's',
    bestTime: null,
    places: [
      { name: 'Fort', kind: 'see', area: 'Galle', lat: 6.02, lng: 80.21, why: null, linkIndex: 0, time: null },
      { name: 'Lighthouse', kind: 'see', area: 'Galle', lat: 6.03, lng: 80.22, why: null, linkIndex: 1, time: null },
    ],
    nearby: [
      { name: 'Beach', kind: 'see', area: 'Mirissa', lat: 5.94, lng: 80.45, why: null, linkIndex: null, time: null },
      { name: 'Cafe', kind: 'eat', area: 'Mirissa', lat: 5.95, lng: 80.46, why: null, linkIndex: null, time: null },
    ],
    days: [
      { title: 'Day 1', stops: ['Fort', 'beach'], note: null },
      { title: 'Day 2', stops: ['Beach', 'Nowhere'], note: null },
    ],
    tips: [],
    checklist: [],
    budget: null,
  } as const;

  it('numbers day stops in order, then unused saved places, then ideas unnumbered', async () => {
    const { tripPoints } = await import('../tripPlan');
    const pts = tripPoints(plan as never);
    expect(pts.map((p) => [p.place.name, p.order, p.day, p.idea])).toEqual([
      ['Fort', 1, 0, false],
      ['Beach', 2, 0, false],
      ['Lighthouse', 3, null, false],
      ['Cafe', null, null, true],
    ]);
  });
});
