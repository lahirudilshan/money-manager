/**
 * Trip planner add-on: making a trip's AI plan, and pinning its places.
 *
 * AI is optional, as everywhere in Dayly: `plannerBlocked()` says why it
 * cannot run, and a trip works fully without it — dates, collections and
 * links are all usable by hand.
 *
 * Pins: the model's coordinates are a first guess. Any place it could not
 * place is looked up on OpenStreetMap's free geocoder (Nominatim) — one
 * request a second, as its usage policy asks, with a generic app name and
 * nothing about the user.
 */

import { getLocales } from 'expo-localization';
import { linkBoardRepo } from '~/db/repositories/links';
import { settingsRepo } from '~/db/repositories/settings';
import { tripRepo } from '~/db/repositories/trips';
import type { SavedLink, Trip } from '~/db/schema';
import { aiFillBlocked, aiReady } from '~/features/ai/services/aiFill';
import { generateAnalysisJson } from '~/features/health/services/firebaseAi';
import { platformInfo } from '~/features/links/logic/linkUrl';
import { withLiveWork } from '~/shared/lib/liveWork';
import {
  DESTINATIONS_SCHEMA,
  DESTINATIONS_SYSTEM,
  destinationPrompt,
  readDestinations,
  type DestinationIdea,
  type PlanRequest,
  PLANNER_SYSTEM,
  TRIP_PLAN_SCHEMA,
  parseInterests,
  planBasis,
  plannerPrompt,
  readTripPlan,
  type BudgetLevel,
  type Pace,
  type Party,
  type PlanPlace,
  type TripPlan,
} from '../logic/tripPlan';
import { tripsFromBoards } from '../logic/trips';

export function plannerBlocked(): string | null {
  return aiFillBlocked();
}

const COUNTRY: Record<string, string> = { LK: 'Sri Lanka', IN: 'India', AE: 'United Arab Emirates', GB: 'the United Kingdom', US: 'the United States', AU: 'Australia', MV: 'the Maldives' };

function homeCountry(): string | null {
  try {
    const region = getLocales()[0]?.regionCode;
    return region ? (COUNTRY[region] ?? region) : null;
  } catch {
    return null;
  }
}

export type PlanResult = { ok: true; plan: TripPlan; trip: Trip } | { ok: false; error: string };

/**
 * Make (or remake) a trip's plan from its preferences and the links in its
 * collections, save it, and return it. Works with no links at all: the
 * planner then suggests every place. Pins are refined by `refinePins`.
 */
export async function makePlan(trip: Trip, links: readonly SavedLink[], currency: string): Promise<PlanResult> {
  const blocked = await aiReady();
  if (blocked) return { ok: false, error: blocked };
  if (!trip.place && links.length === 0) {
    return { ok: false, error: 'Say where you are going, or add a collection of links, first.' };
  }

  const ordered = [...links].slice(0, 60);
  const prompt = plannerPrompt({
    tripName: trip.name,
    place: trip.place,
    startsOn: trip.startsOn,
    endsOn: trip.endsOn,
    travellers: trip.travellers,
    party: (trip.party as Party | null) ?? null,
    occasion: trip.occasion,
    pace: (trip.pace as Pace | null) ?? null,
    budget: (trip.budget as BudgetLevel | null) ?? null,
    interests: parseInterests(trip.interests),
    note: trip.note,
    currency,
    homeCountry: homeCountry(),
    links: ordered.map((l) => ({
      title: l.title,
      platform: platformInfo(l.platform).label,
      url: l.url,
      author: l.author,
      description: l.description,
      note: l.note,
    })),
  });

  return withLiveWork(
    {
      title: 'Planning your trip',
      subtitle: trip.name,
      expectedSeconds: 30,
      done: (r: PlanResult) =>
        r.ok
          ? { title: `${trip.name} is planned`, body: `${r.plan.days.length} days, ${r.plan.places.length + r.plan.nearby.length} places.` }
          : { title: 'Could not make the plan', body: r.error },
      failed: { title: 'Could not make the plan', body: 'Try again in a minute.' },
    },
    async (): Promise<PlanResult> => {
      const result = await generateAnalysisJson({
        task: 'explain',
        schema: TRIP_PLAN_SCHEMA,
        files: [],
        systemInstruction: PLANNER_SYSTEM,
        prompt,
      });
      if (!result.ok) return result;
      const plan = readTripPlan(result.data, ordered.length);
      if (!plan) return { ok: false, error: 'The plan came back empty. Try again.' };
      for (const p of plan.places) p.linkId = p.linkIndex !== null ? (ordered[p.linkIndex]?.id ?? null) : null;
      const saved = tripRepo.update(trip.id, {
        aiPlan: JSON.stringify(plan),
        aiPlanAt: new Date(),
        aiPlanBasis: planBasis(ordered.map((l) => l.id)),
      });
      return { ok: true, plan, trip: saved ?? trip };
    },
  );
}

/**
 * Where could they go? A few destinations that fit what the form says so far
 * — for someone who knows the occasion and the mood but not the place.
 */
export async function suggestDestinations(
  input: Omit<PlanRequest, 'links' | 'tripName' | 'place' | 'currency' | 'homeCountry'>,
): Promise<{ ok: true; ideas: DestinationIdea[] } | { ok: false; error: string }> {
  const blocked = await aiReady();
  if (blocked) return { ok: false, error: blocked };
  const result = await generateAnalysisJson({
    task: 'explain',
    schema: DESTINATIONS_SCHEMA,
    files: [],
    systemInstruction: DESTINATIONS_SYSTEM,
    prompt: destinationPrompt({ ...input, currency: 'LKR', homeCountry: homeCountry() }),
  });
  if (!result.ok) return result;
  const ideas = readDestinations(result.data);
  return ideas.length ? { ok: true, ideas } : { ok: false, error: 'No ideas came back. Try again, or add a few interests.' };
}

const MIGRATED_KEY = 'trips.migratedFromBoards';

/**
 * Once per phone: turn every old "trip board" (place, dates or an AI plan on
 * a collection) into a trip that reads that collection, keeping its plan.
 * The board's old planner columns are left as they are; nothing reads them
 * now, and clearing them would only churn sync. Returns how many trips it made,
 * so the caller can switch the Trip planner on for someone who was using it.
 */
export function migrateTripBoards(): number {
  if (settingsRepo.get(MIGRATED_KEY) === '1') return 0;
  let made = 0;
  try {
    const boards = linkBoardRepo.all();
    const existing = new Set(tripRepo.all().map((t) => t.collectionIds));
    for (const t of tripsFromBoards(boards)) {
      if (existing.has(t.collectionIds)) continue;
      tripRepo.create(t);
      made += 1;
    }
  } finally {
    settingsRepo.set(MIGRATED_KEY, '1');
  }
  return made;
}

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const GAP_MS = 1100;
/** A geocoder hit further than this from the destination is the wrong place. */
const MAX_FROM_CENTRE_KM = 300;

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export async function geocode(query: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const res = await fetch(`${NOMINATIM}?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Dayly/1.0 (personal planner app)', Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as { lat?: string; lon?: string }[];
    const lat = Number(rows[0]?.lat);
    const lng = Number(rows[0]?.lon);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Pin every place the model could not, once per plan. Places the model did
 * pin are left alone: for a named landmark its coordinates are good, and a
 * geocoder match on a common name ("Cafe Chill") can be a different place.
 * Saves as it goes; `onChange` lets the map redraw. Returns how many changed.
 */
export async function refinePins(tripId: string, onChange?: (plan: TripPlan) => void): Promise<number> {
  const trip = tripRepo.byId(tripId);
  if (!trip?.aiPlan) return 0;
  const plan = JSON.parse(trip.aiPlan) as TripPlan & { pinsChecked?: boolean };
  if (plan.pinsChecked) return 0;
  const all: PlanPlace[] = [...plan.places, ...plan.nearby];
  const pinned = all.filter((p) => p.lat !== null && p.lng !== null) as (PlanPlace & { lat: number; lng: number })[];
  const centre =
    pinned.length > 0
      ? { lat: pinned.reduce((s, p) => s + p.lat, 0) / pinned.length, lng: pinned.reduce((s, p) => s + p.lng, 0) / pinned.length }
      : null;

  let changed = 0;
  for (const p of all.filter((x) => x.lat === null || x.lng === null).slice(0, 20)) {
    const hit = await geocode([p.name, p.area ?? trip.place].filter(Boolean).join(', '));
    await sleep(GAP_MS);
    if (!hit || (centre && km(hit, centre) > MAX_FROM_CENTRE_KM)) continue;
    p.lat = hit.lat;
    p.lng = hit.lng;
    changed += 1;
    onChange?.(plan);
  }
  // Re-read before saving: the user may have remade the plan meanwhile.
  const latest = tripRepo.byId(tripId);
  if (latest?.aiPlanAt?.getTime() === trip.aiPlanAt?.getTime()) {
    tripRepo.update(tripId, { aiPlan: JSON.stringify({ ...plan, pinsChecked: true }) });
  }
  return changed;
}

/**
 * Put one place where the user says it is — a pasted Google Maps link,
 * coordinates, or a search they confirmed. Every copy of the place in the
 * plan (a saved place and an idea can share a name) moves together.
 */
export function setPlaceLocation(tripId: string, placeName: string, at: { lat: number; lng: number }): TripPlan | null {
  const trip = tripRepo.byId(tripId);
  if (!trip?.aiPlan) return null;
  const plan = JSON.parse(trip.aiPlan) as TripPlan;
  const key = placeName.toLowerCase();
  let moved = false;
  for (const p of [...plan.places, ...plan.nearby]) {
    if (p.name.toLowerCase() !== key) continue;
    p.lat = at.lat;
    p.lng = at.lng;
    moved = true;
  }
  if (!moved) return null;
  tripRepo.update(tripId, { aiPlan: JSON.stringify(plan) });
  return plan;
}
