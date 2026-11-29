/**
 * Free, key-less extras for a trip: photos of each place, and the real road
 * route between a day's stops.
 *
 *   - Photos: Wikipedia's lead image for the place, then photos taken within
 *     a few hundred metres of its pin on Wikimedia Commons. Free to show,
 *     credited in the viewer.
 *   - Route: the public OSRM server (OpenStreetMap roads) — distance, drive
 *     time and the path itself, drawn on the map.
 *
 * Only the place's name/area and coordinates leave the phone. Results are
 * kept in memory for the session; nothing is stored.
 */

import type { LatLng } from '../logic/placeLocation';

const UA = { 'Api-User-Agent': 'Dayly/1.0 (personal planner app)', Accept: 'application/json' };

export interface PlacePhoto {
  /** ~400px, for a row or a strip. */
  thumb: string;
  /** ~1280px, for the full-screen viewer. */
  full: string;
  /** Who took it / where it is from. */
  credit: string;
}

const photoCache = new Map<string, Promise<PlacePhoto[]>>();

/** At most two lookups at once, so a long plan does not flood Wikimedia. */
let running = 0;
const waiting: (() => void)[] = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((go) => waiting.push(go));
  running += 1;
  try {
    return await job();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

async function getJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url, { headers: UA });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

const stripHtml = (s: string) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

/** Wikipedia's own picture of the place, when it has an article. */
async function wikipediaLead(query: string): Promise<PlacePhoto[]> {
  const url =
    'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=1' +
    `&gsrsearch=${encodeURIComponent(query)}&prop=pageimages&piprop=thumbnail|original&pithumbsize=480`;
  const json = (await getJson(url)) as {
    query?: { pages?: Record<string, { title?: string; thumbnail?: { source: string }; original?: { source: string } }> };
  } | null;
  const page = Object.values(json?.query?.pages ?? {})[0];
  if (!page?.thumbnail?.source) return [];
  return [{ thumb: page.thumbnail.source, full: page.original?.source ?? page.thumbnail.source, credit: `Wikipedia · ${page.title ?? query}` }];
}

/** Photos taken near the pin, from Wikimedia Commons. */
async function commonsNear(at: LatLng): Promise<PlacePhoto[]> {
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch' +
    `&ggscoord=${at.lat}|${at.lng}&ggsradius=400&ggsnamespace=6&ggslimit=12` +
    '&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=1280';
  const json = (await getJson(url)) as {
    query?: { pages?: Record<string, { title?: string; imageinfo?: { thumburl?: string; url?: string; mime?: string; extmetadata?: { Artist?: { value?: string } } }[] }> };
  } | null;
  const out: PlacePhoto[] = [];
  for (const page of Object.values(json?.query?.pages ?? {})) {
    const info = page.imageinfo?.[0];
    if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/.test(info.mime ?? '')) continue;
    // Maps, plans and logos are not photos of the place.
    if (/\b(map|plan|logo|locator|diagram)\b/i.test(page.title ?? '')) continue;
    const artist = info.extmetadata?.Artist?.value ? stripHtml(info.extmetadata.Artist.value) : '';
    out.push({
      thumb: info.thumburl.replace(/\/\d+px-/, '/480px-'),
      full: info.thumburl,
      credit: `Wikimedia Commons${artist ? ` · ${artist}` : ''}`,
    });
  }
  return out.slice(0, 8);
}

/** Photos of one place: the article's lead image first, then nearby shots. */
export function placePhotos(place: { name: string; area: string | null; lat: number | null; lng: number | null }): Promise<PlacePhoto[]> {
  const key = `${place.name}|${place.area ?? ''}|${place.lat ?? ''}|${place.lng ?? ''}`;
  const cached = photoCache.get(key);
  if (cached) return cached;
  const job = limited(async () => {
    const [lead, near] = await Promise.all([
      wikipediaLead([place.name, place.area].filter(Boolean).join(' ')),
      place.lat !== null && place.lng !== null ? commonsNear({ lat: place.lat, lng: place.lng }) : Promise.resolve([]),
    ]);
    const seen = new Set<string>();
    return [...lead, ...near].filter((p) => (seen.has(p.full) ? false : (seen.add(p.full), true)));
  });
  photoCache.set(key, job);
  // A failed lookup (offline) is retried next time rather than cached as "none".
  void job.then((photos) => {
    if (photos.length === 0) photoCache.delete(key);
  });
  return job;
}

export interface DriveRoute {
  meters: number;
  seconds: number;
  /** [lng, lat] along the roads, for the map. */
  path: [number, number][];
}

const routeCache = new Map<string, Promise<DriveRoute | null>>();

/** The road route through stops in order, or null (offline, no road, < 2 stops). */
export function driveRoute(stops: readonly LatLng[]): Promise<DriveRoute | null> {
  if (stops.length < 2) return Promise.resolve(null);
  const coords = stops.map((s) => `${s.lng.toFixed(5)},${s.lat.toFixed(5)}`).join(';');
  const cached = routeCache.get(coords);
  if (cached) return cached;
  const job = (async () => {
    const json = (await getJson(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`,
    )) as { code?: string; routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] } | null;
    const route = json?.code === 'Ok' ? json.routes?.[0] : undefined;
    if (!route) return null;
    return { meters: route.distance, seconds: route.duration, path: route.geometry?.coordinates ?? [] };
  })();
  routeCache.set(coords, job);
  void job.then((r) => {
    if (!r) routeCache.delete(coords);
  });
  return job;
}

/**
 * Where a Google Maps short link ("maps.app.goo.gl/…") really points: opened
 * once, its final address carries the coordinates.
 */
export async function expandShortLink(url: string): Promise<string | null> {
  try {
    const res = await fetch(url.trim(), { method: 'GET' });
    return res.url || null;
  } catch {
    return null;
  }
}
