/**
 * Trip planner add-on: the AI plan for one trip.
 *
 * A board of saved reels and posts is a pile of intentions — "that waterfall",
 * "this cafe", "the villa from the TikTok". The planner turns the pile into
 * something to act on: where each place actually is, which ones go together
 * on one day, what is worth adding nearby, and roughly what it costs.
 *
 * Pure: the prompt, the reply's JSON Schema, and the validation of what came
 * back. The model's reply is never trusted — every place is re-checked here
 * (real coordinates, known kinds, links that exist), and anything malformed is
 * dropped rather than shown.
 */


export type PlaceKind = 'see' | 'eat' | 'stay' | 'do' | 'shop' | 'other';

export const PLACE_KINDS: Record<PlaceKind, { label: string; icon: string; color: string }> = {
  see: { label: 'See', icon: 'camera-outline', color: '#0284C7' },
  do: { label: 'Do', icon: 'walk-outline', color: '#16A34A' },
  eat: { label: 'Eat', icon: 'restaurant-outline', color: '#EA580C' },
  stay: { label: 'Stay', icon: 'bed-outline', color: '#7C3AED' },
  shop: { label: 'Shop', icon: 'bag-handle-outline', color: '#DB2777' },
  other: { label: 'Other', icon: 'location-outline', color: '#475569' },
};

export interface PlanPlace {
  name: string;
  kind: PlaceKind;
  /** Town or district — "Ella", "Galle Fort". */
  area: string | null;
  lat: number | null;
  lng: number | null;
  /** One line: why it is on the list. */
  why: string | null;
  /** 0-based index into the links the plan was made from; null = suggested nearby. */
  linkIndex: number | null;
  /** The saved link's id — set when the plan is stored, so re-sorting links never mis-points it. */
  linkId?: string | null;
  /** "2 hours", "half a day". */
  time: string | null;
}

export interface PlanDay {
  title: string;
  /** Names from `places`, in visiting order. */
  stops: string[];
  note: string | null;
}

export interface TripPlan {
  summary: string;
  bestTime: string | null;
  /** Places from the saved links. */
  places: PlanPlace[];
  /** Worth adding — not in any saved link. */
  nearby: PlanPlace[];
  days: PlanDay[];
  tips: string[];
  /** Things to book, buy or pack before going — ticked off on the trip. */
  checklist: string[];
  budget: { low: number; high: number; currency: string; note: string | null } | null;
}

const place = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'The real name of the place, as on a map.' },
    kind: { type: 'string', enum: ['see', 'eat', 'stay', 'do', 'shop', 'other'] },
    area: { type: ['string', 'null'], description: 'Town or district.' },
    lat: { type: ['number', 'null'], description: 'Latitude, decimal degrees. Null if unsure.' },
    lng: { type: ['number', 'null'], description: 'Longitude, decimal degrees. Null if unsure.' },
    why: { type: ['string', 'null'], description: 'One short line, under 90 characters.' },
    linkIndex: { type: ['integer', 'null'], description: 'Index of the saved link it came from; null for a suggestion.' },
    time: { type: ['string', 'null'], description: 'Time to allow, e.g. "2 hours".' },
  },
  required: ['name', 'kind', 'area', 'lat', 'lng', 'why', 'linkIndex', 'time'],
};

/** The JSON Schema the reply must follow. */
export const TRIP_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Two or three plain sentences.' },
    bestTime: { type: ['string', 'null'], description: 'When to go and why, one line.' },
    places: { type: 'array', items: place },
    nearby: { type: 'array', items: place, description: 'Your suggestions: up to 6 next to saved places, up to 15 when there are no saved links.' },
    days: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '"Day 1 · Ella" style.' },
          stops: { type: 'array', items: { type: 'string' }, description: 'Place names, in order.' },
          note: { type: ['string', 'null'] },
        },
        required: ['title', 'stops', 'note'],
      },
    },
    tips: { type: 'array', items: { type: 'string' }, description: 'Up to 5 practical tips.' },
    checklist: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 8 things to book, buy or pack before going, each a short action: "Book Kandy–Ella train seats".',
    },
    budget: {
      type: ['object', 'null'],
      properties: {
        low: { type: 'number', description: 'Per person, whole trip, in the currency given.' },
        high: { type: 'number' },
        currency: { type: 'string' },
        note: { type: ['string', 'null'] },
      },
      required: ['low', 'high', 'currency', 'note'],
    },
  },
  required: ['summary', 'bestTime', 'places', 'nearby', 'days', 'tips', 'checklist', 'budget'],
};

export interface PlanLink {
  title: string;
  platform: string;
  url: string;
  author: string | null;
  description: string | null;
  note: string | null;
}

export type Pace = 'relaxed' | 'balanced' | 'packed';
export type Party = 'solo' | 'couple' | 'family' | 'friends';
export type BudgetLevel = 'budget' | 'mid' | 'comfort';

export const PACES: readonly { id: Pace; label: string; stops: number }[] = [
  { id: 'relaxed', label: 'Relaxed', stops: 3 },
  { id: 'balanced', label: 'Balanced', stops: 4 },
  { id: 'packed', label: 'Packed', stops: 6 },
];

export const BUDGETS: readonly { id: BudgetLevel; label: string; words: string }[] = [
  { id: 'budget', label: 'Budget', words: 'guesthouses, buses and trains, local food' },
  { id: 'mid', label: 'Mid-range', words: 'good hotels, some private transport, mixed dining' },
  { id: 'comfort', label: 'Comfort', words: 'top hotels, a private car, nicer restaurants' },
];

export const INTERESTS: readonly { id: string; label: string; icon: string }[] = [
  { id: 'nature', label: 'Nature', icon: 'leaf-outline' },
  { id: 'hikes', label: 'Hikes', icon: 'trail-sign-outline' },
  { id: 'beach', label: 'Beaches', icon: 'water-outline' },
  { id: 'food', label: 'Food', icon: 'restaurant-outline' },
  { id: 'culture', label: 'Culture', icon: 'library-outline' },
  { id: 'history', label: 'History', icon: 'business-outline' },
  { id: 'wildlife', label: 'Wildlife', icon: 'paw-outline' },
  { id: 'shopping', label: 'Shopping', icon: 'bag-handle-outline' },
  { id: 'nightlife', label: 'Nightlife', icon: 'moon-outline' },
  { id: 'kids', label: 'With kids', icon: 'happy-outline' },
];

export const OCCASIONS: readonly { id: string; label: string; icon: string; words: string }[] = [
  { id: 'honeymoon', label: 'Honeymoon', icon: 'heart-outline', words: 'a honeymoon — romantic stays, sunsets, privacy' },
  { id: 'anniversary', label: 'Anniversary', icon: 'wine-outline', words: 'an anniversary — one special dinner, a memorable view' },
  { id: 'birthday', label: 'Birthday', icon: 'gift-outline', words: 'a birthday — make one day stand out' },
  { id: 'family', label: 'Family holiday', icon: 'home-outline', words: 'a family holiday — easy days, things for every age' },
  { id: 'getaway', label: 'Weekend getaway', icon: 'cafe-outline', words: 'a short getaway — little travel time, rest' },
  { id: 'adventure', label: 'Adventure', icon: 'trail-sign-outline', words: 'an adventure — hikes, outdoors, early starts are fine' },
  { id: 'work', label: 'Work trip', icon: 'briefcase-outline', words: 'a work trip — short outings around work hours' },
];

/** Quick things people tell a planner — tapped to add to the description. */
export const PLANNER_HINTS: readonly string[] = [
  'Easy walks only',
  'Vegetarian food',
  'Scenic train ride',
  'No early mornings',
  'Travelling with a baby',
  'Hidden gems, not crowds',
  'Good photo spots',
  'Local food, not hotels',
];

export function parseInterests(raw: string | null | undefined): string[] {
  const known = new Set(INTERESTS.map((i) => i.id));
  return (raw ?? '').split(/\s+/).filter((x) => known.has(x));
}

export interface PlanRequest {
  tripName: string;
  place: string | null;
  startsOn: string | null;
  endsOn: string | null;
  travellers: number;
  party?: Party | null;
  occasion?: string | null;
  pace: Pace | null;
  budget: BudgetLevel | null;
  interests: readonly string[];
  note: string | null;
  /** Links from the collections the trip uses. May be empty. */
  links: readonly PlanLink[];
  /** The user's home currency, for the budget. */
  currency: string;
  /** "Sri Lanka" — where the user lives, so suggestions and costs fit. */
  homeCountry: string | null;
}

/** Days in a trip from its dates, or null. */
export function tripDays(startsOn: string | null, endsOn: string | null): number | null {
  if (!startsOn) return null;
  const s = Date.parse(`${startsOn}T00:00:00`);
  const e = Date.parse(`${endsOn ?? startsOn}T00:00:00`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

/** The fixed rules — the same every call. */
export const PLANNER_SYSTEM = [
  'You plan trips. The traveller may have saved links (Instagram, TikTok, Facebook, YouTube, Google Maps, the web) about places they want to see.',
  'Work from what each link says (title, caption, creator, the traveller\'s note) plus well-known public facts about real places.',
  '"places" are the places named in the saved links, with linkIndex set. Never invent a place, and never put a place there that no link names.',
  '"nearby" are your own suggestions — real, well-known places that fit the traveller\'s interests — with linkIndex null. With no saved links, the whole plan is built from "nearby".',
  'Coordinates must be the real location of the place. If you are not sure, use null — a wrong pin is worse than none.',
  'Day plans: realistic travel times, nearby places on the same day, never more stops a day than the pace allows. A day may use places from both lists.',
  'Keep every text short and plain. No emoji. No marketing words.',
  'Money in the currency you are given, as plain numbers, per person for the whole trip.',
].join('\n');

/** The prompt for one trip. */
export function plannerPrompt(req: PlanRequest): string {
  const days = tripDays(req.startsOn, req.endsOn);
  const pace = PACES.find((p) => p.id === req.pace) ?? PACES[1];
  const budget = BUDGETS.find((b) => b.id === req.budget);
  const interests = req.interests
    .map((id) => INTERESTS.find((i) => i.id === id)?.label.toLowerCase())
    .filter(Boolean);
  const lines: (string | null)[] = [
    `Trip: "${req.tripName}"`,
    req.place ? `Destination: ${req.place}` : 'Destination: work it out from the trip name and the links.',
    req.startsOn
      ? `Dates: ${req.startsOn}${req.endsOn && req.endsOn !== req.startsOn ? ` to ${req.endsOn}` : ''}${days ? ` (${days} days — plan exactly ${days} days)` : ''}`
      : 'No dates yet: plan as many days as the places need, at most 5.',
    `Travellers: ${Math.max(1, req.travellers)}${req.party && req.party !== 'solo' ? ` (${req.party === 'family' ? 'a family' : req.party === 'friends' ? 'a group of friends' : 'a couple'})` : ''}`,
    `Pace: ${pace.label.toLowerCase()} — at most ${pace.stops} stops a day.`,
    budget ? `Budget: ${budget.label.toLowerCase()} (${budget.words}).` : null,
    req.occasion ? `Occasion: ${OCCASIONS.find((o) => o.id === req.occasion)?.words ?? req.occasion}.` : null,
    interests.length ? `Interests: ${interests.join(', ')}.` : null,
    req.note ? `What the traveller wants (follow this closely): ${req.note.slice(0, 600)}` : null,
    req.homeCountry ? `The traveller lives in ${req.homeCountry}.` : null,
    `Currency for money: ${req.currency}`,
    '',
    req.links.length ? 'Saved links (index: details):' : 'No saved links — suggest the places yourself, in "nearby".',
    ...req.links.map((l, i) =>
      [
        `${i}: [${l.platform}] ${l.title}`,
        l.author ? `   by ${l.author}` : null,
        l.description ? `   caption: ${l.description.slice(0, 280)}` : null,
        l.note ? `   traveller's note: ${l.note.slice(0, 200)}` : null,
        `   ${l.url}`,
      ]
        .filter(Boolean)
        .join('\n'),
    ),
  ];
  return lines.filter((l) => l !== null).join('\n');
}

const str = (v: unknown, max = 200): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function readPlace(raw: unknown, linkCount: number, suggestion: boolean): PlanPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name, 80);
  if (!name) return null;
  let lat = num(r.lat);
  let lng = num(r.lng);
  // (0,0) is the Gulf of Guinea, not a guess; out-of-range is nonsense.
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) {
    lat = null;
    lng = null;
  }
  const kind = typeof r.kind === 'string' && r.kind in PLACE_KINDS ? (r.kind as PlaceKind) : 'other';
  const index = typeof r.linkIndex === 'number' && Number.isInteger(r.linkIndex) ? r.linkIndex : null;
  return {
    name,
    kind,
    area: str(r.area, 60),
    lat,
    lng,
    why: str(r.why, 140),
    linkIndex: suggestion ? null : index !== null && index >= 0 && index < linkCount ? index : null,
    time: str(r.time, 40),
  };
}

/** Validate the model's reply. Returns null when it is not a usable plan. */
export function readTripPlan(raw: unknown, linkCount: number): TripPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const summary = str(r.summary, 600);
  if (!summary) return null;

  const dedupe = (list: PlanPlace[]) => {
    const seen = new Set<string>();
    return list.filter((p) => {
      const key = p.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const places = dedupe(
    (Array.isArray(r.places) ? r.places : []).map((p) => readPlace(p, linkCount, false)).filter((p): p is PlanPlace => p !== null),
  ).slice(0, 40);
  const placeNames = new Set(places.map((p) => p.name.toLowerCase()));
  const nearby = dedupe(
    (Array.isArray(r.nearby) ? r.nearby : [])
      .map((p) => readPlace(p, linkCount, true))
      .filter((p): p is PlanPlace => p !== null && !placeNames.has(p.name.toLowerCase())),
  ).slice(0, 16);
  const known = new Set([...places, ...nearby].map((p) => p.name.toLowerCase()));

  const days: PlanDay[] = (Array.isArray(r.days) ? r.days : [])
    .map((d): PlanDay | null => {
      if (!d || typeof d !== 'object') return null;
      const dd = d as Record<string, unknown>;
      const title = str(dd.title, 60);
      const stops = (Array.isArray(dd.stops) ? dd.stops : [])
        .map((s) => str(s, 80))
        .filter((s): s is string => s !== null && known.has(s.toLowerCase()));
      if (!title || stops.length === 0) return null;
      return { title, stops: stops.slice(0, 8), note: str(dd.note, 200) };
    })
    .filter((d): d is PlanDay => d !== null)
    .slice(0, 14);

  const tips = (Array.isArray(r.tips) ? r.tips : []).map((t) => str(t, 200)).filter((t): t is string => t !== null).slice(0, 6);
  const checklist = [
    ...new Set((Array.isArray(r.checklist) ? r.checklist : []).map((t) => str(t, 120)).filter((t): t is string => t !== null)),
  ].slice(0, 10);

  let budget: TripPlan['budget'] = null;
  if (r.budget && typeof r.budget === 'object') {
    const b = r.budget as Record<string, unknown>;
    const low = num(b.low);
    const high = num(b.high);
    const currency = str(b.currency, 8);
    if (low !== null && high !== null && currency && low >= 0 && high >= low) {
      budget = { low, high, currency: currency.toUpperCase(), note: str(b.note, 160) };
    }
  }

  return { summary, bestTime: str(r.bestTime, 160), places, nearby, days, tips, checklist, budget };
}

export function parseStoredPlan(json: string | null | undefined): TripPlan | null {
  if (!json) return null;
  try {
    const data = JSON.parse(json) as TripPlan;
    if (!data || typeof data.summary !== 'string') return null;
    // Plans made before the checklist existed.
    return { ...data, checklist: Array.isArray(data.checklist) ? data.checklist : [] };
  } catch {
    return null;
  }
}

/** Which links a plan was made from: sorted ids, so order never matters. */
export function planBasis(linkIds: readonly string[]): string {
  return [...linkIds].sort().join(',');
}

/** Links added since the plan was made. */
export function linksSincePlan(basis: string | null | undefined, linkIds: readonly string[]): number {
  const before = new Set((basis ?? '').split(',').filter(Boolean));
  return linkIds.filter((id) => !before.has(id)).length;
}

/** Every place with a pin, saved ones first. */
export function mappablePlaces(plan: TripPlan): (PlanPlace & { suggested: boolean })[] {
  return [
    ...plan.places.map((p) => ({ ...p, suggested: false })),
    ...plan.nearby.map((p) => ({ ...p, suggested: true })),
  ].filter((p) => p.lat !== null && p.lng !== null);
}

/** Google Maps for one place — the free URL scheme; opens the app if installed. */
export function googleMapsPlaceUrl(p: Pick<PlanPlace, 'name' | 'area' | 'lat' | 'lng'>): string {
  if (p.lat !== null && p.lng !== null) {
    return `https://www.google.com/maps/search/?api=1&query=${p.lat}%2C${p.lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.name, p.area].filter(Boolean).join(', '))}`;
}

/** Where directions start: the phone's live location, or a typed address. */
export type RouteStart = { kind: 'here' } | { kind: 'address'; address: string };

/**
 * Most stops one free Google Maps directions link can carry. The documented
 * limit is 9 waypoints plus the destination; starting from the live location
 * leaves the origin out, so 10 places fit when starting "here", and 10 when
 * starting from home (home is the origin, not a stop).
 */
export const MAX_STOPS_PER_ROUTE = 10;

/**
 * How a stop is written in the route. "Nine Arches Bridge, Ella" reads as a
 * place in Google Maps' stop list, where "6.8768,81.0645" reads as nothing; a
 * name with its town is unambiguous, so coordinates are only the fallback for
 * a place with no town to pin the name to.
 */
function at(p: Pick<PlanPlace, 'name' | 'area' | 'lat' | 'lng'>): string {
  if (p.area) return `${p.name}, ${p.area}`;
  return p.lat !== null && p.lng !== null ? `${p.lat},${p.lng}` : p.name;
}

/**
 * Google Maps directions through stops, in order — the free Maps URL, which
 * opens the Google Maps app when installed. With no `origin`, Google starts
 * from wherever the phone is right now.
 */
export function googleMapsRouteUrl(
  stops: readonly Pick<PlanPlace, 'name' | 'area' | 'lat' | 'lng'>[],
  start: RouteStart = { kind: 'here' },
): string | null {
  if (stops.length === 0) return null;
  const list = stops.slice(0, MAX_STOPS_PER_ROUTE);
  const destination = at(list[list.length - 1]);
  const waypoints = list.slice(0, -1).map(at).join('|');
  const origin = start.kind === 'address' && start.address.trim() ? start.address.trim() : null;
  return (
    'https://www.google.com/maps/dir/?api=1' +
    (origin ? `&origin=${encodeURIComponent(origin)}` : '') +
    `&destination=${encodeURIComponent(destination)}` +
    (waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : '') +
    '&travelmode=driving'
  );
}

/**
 * Every place in the order you would visit it: the days first, in order,
 * then any saved place no day used. Suggestions are left out — they are
 * ideas, not stops — unless a day already includes them.
 */
export function allStops(plan: TripPlan): PlanPlace[] {
  const out: PlanPlace[] = [];
  const seen = new Set<string>();
  const add = (p: PlanPlace) => {
    const key = p.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };
  for (const day of plan.days) stopsOf(plan, day).forEach(add);
  plan.places.forEach(add);
  return out;
}

/** The whole trip as one or more Google Maps links, each within the stop limit. */
export function allStopsRoutes(plan: TripPlan, start: RouteStart): { label: string; url: string; count: number }[] {
  const stops = allStops(plan);
  const parts: PlanPlace[][] = [];
  for (let i = 0; i < stops.length; i += MAX_STOPS_PER_ROUTE) parts.push(stops.slice(i, i + MAX_STOPS_PER_ROUTE));
  return parts.map((part, i) => ({
    label: parts.length === 1 ? `All ${part.length} stops` : `Part ${i + 1} · ${part.length} stops`,
    // Later parts continue from where the last one ended, not from home.
    url: googleMapsRouteUrl(part, i === 0 ? start : { kind: 'address', address: at(parts[i - 1][parts[i - 1].length - 1]) })!,
    count: part.length,
  }));
}

/** Colours a day's pins and route line take on the map, in day order. */
export const DAY_COLORS = ['#2563EB', '#E11D48', '#059669', '#D97706', '#7C3AED', '#0891B2', '#DB2777', '#65A30D'] as const;

export function dayColor(day: number | null): string {
  return day === null ? '#64748B' : DAY_COLORS[day % DAY_COLORS.length];
}

/** One place on the trip, as the screen and the map show it. */
export interface TripPoint {
  place: PlanPlace;
  /** 1-based visiting order across the whole trip; null for an idea. */
  order: number | null;
  /** 0-based day it is visited on; null when no day uses it. */
  day: number | null;
  /** Not part of the route — a suggestion to maybe add. */
  idea: boolean;
}

/**
 * Every place once, numbered in the order you would visit it — the same
 * number on the map pin and in the list, so "3" means one thing. Day stops
 * come first; saved places no day used are still stops; suggestions no day
 * used are ideas, unnumbered.
 */
export function tripPoints(plan: TripPlan): TripPoint[] {
  const out: TripPoint[] = [];
  const seen = new Set<string>();
  let order = 0;
  plan.days.forEach((day, d) => {
    for (const p of stopsOf(plan, day)) {
      const key = p.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ place: p, order: ++order, day: d, idea: false });
    }
  });
  for (const p of plan.places) {
    const key = p.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ place: p, order: ++order, day: null, idea: false });
  }
  for (const p of plan.nearby) {
    const key = p.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ place: p, order: null, day: null, idea: true });
  }
  return out;
}

/** Look a day's stop names up in the plan. */
export function stopsOf(plan: TripPlan, day: PlanDay): PlanPlace[] {
  const byName = new Map([...plan.places, ...plan.nearby].map((p) => [p.name.toLowerCase(), p]));
  return day.stops.map((s) => byName.get(s.toLowerCase())).filter((p): p is PlanPlace => p !== undefined);
}

/**
 * JSON that is safe inside an inline <script>. Place names come from the AI,
 * which reads captions strangers wrote — a name containing "</script>" must
 * not be able to end the script and inject markup.
 */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/* ---------- Where to go: destination ideas when the traveller is not sure ---------- */

export interface DestinationIdea {
  place: string;
  why: string;
  bestFor: string | null;
}

export const DESTINATIONS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          place: { type: 'string', description: 'A real town, region or country — as it appears on a map.' },
          why: { type: 'string', description: 'One short line on why it fits this traveller.' },
          bestFor: { type: ['string', 'null'], description: '2–4 words: "tea country walks".' },
        },
        required: ['place', 'why', 'bestFor'],
      },
    },
  },
  required: ['ideas'],
};

export const DESTINATIONS_SYSTEM = [
  'You suggest where to travel. Suggest 4 real destinations that fit what the traveller says.',
  'Prefer places reachable from where they live within the trip length; if no dates, assume 2–4 days.',
  'Keep every line short and plain. No emoji. No marketing words.',
].join('\n');

export function destinationPrompt(req: Omit<PlanRequest, 'links' | 'tripName' | 'place'>): string {
  const days = tripDays(req.startsOn, req.endsOn);
  const budget = BUDGETS.find((b) => b.id === req.budget);
  const interests = req.interests.map((id) => INTERESTS.find((i) => i.id === id)?.label.toLowerCase()).filter(Boolean);
  return [
    req.homeCountry ? `The traveller lives in ${req.homeCountry}.` : null,
    req.startsOn ? `Dates: ${req.startsOn}${days ? ` (${days} days)` : ''}` : 'No dates yet.',
    `Travellers: ${Math.max(1, req.travellers)}${req.party ? ` (${req.party})` : ''}`,
    req.occasion ? `Occasion: ${OCCASIONS.find((o) => o.id === req.occasion)?.words ?? req.occasion}.` : null,
    budget ? `Budget: ${budget.label.toLowerCase()}.` : null,
    interests.length ? `Interests: ${interests.join(', ')}.` : null,
    req.note ? `What they want: ${req.note.slice(0, 600)}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export function readDestinations(raw: unknown): DestinationIdea[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { ideas?: unknown }).ideas) ? (raw as { ideas: unknown[] }).ideas : [];
  const seen = new Set<string>();
  const out: DestinationIdea[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const place = str(r.place, 60);
    const why = str(r.why, 140);
    if (!place || !why || seen.has(place.toLowerCase())) continue;
    seen.add(place.toLowerCase());
    out.push({ place, why, bestFor: str(r.bestFor, 40) });
  }
  return out.slice(0, 5);
}
