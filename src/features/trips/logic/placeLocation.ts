/**
 * Reading a location the user typed or pasted, and summing a drive.
 *
 * Pure: the trip screen's "Fix location" and the route card call these; the
 * network lookups live in services/.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

const valid = (lat: number, lng: number): LatLng | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
    ? { lat, lng }
    : null;

/**
 * Coordinates in what the user pasted, or null when it is a search instead.
 *
 * Accepts what Google Maps hands out when you share or copy a place:
 *
 *   "6.0329, 80.2168"                                   (long-press a pin)
 *   https://www.google.com/maps/place/X/@6.03,80.21,17z (the address bar)
 *   …!3d6.0329!4d80.2168                                (the exact pin, preferred over @)
 *   https://maps.google.com/?q=6.03,80.21
 *   https://www.google.com/maps/search/?api=1&query=6.03,80.21
 *
 * `!3d…!4d…` wins over `@…`: the `@` is where the screen was centred, the
 * `!3d!4d` pair is the place itself.
 */
export function parseCoordinates(input: string): LatLng | null {
  const text = input.trim();
  if (!text) return null;
  const pin = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pin) return valid(Number(pin[1]), Number(pin[2]));
  const query = text.match(/[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i);
  if (query) return valid(Number(query[1]), Number(query[2]));
  const at = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) return valid(Number(at[1]), Number(at[2]));
  const bare = text.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (bare) return valid(Number(bare[1]), Number(bare[2]));
  return null;
}

/** A Google Maps short link ("maps.app.goo.gl/…") that has to be opened to read. */
export function isShortMapsLink(input: string): boolean {
  return /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(input.trim());
}

/** "42 km · 1 h 10 min" — a drive in words. Under 10 km keeps one decimal. */
export function formatDrive(meters: number, seconds: number): string {
  const km = meters / 1000;
  const distance = km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const time = h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
  return `${distance} · ${time}`;
}
