/**
 * Links add-on: reading a URL out of whatever was shared, cleaning it, and
 * naming where it came from.
 *
 * Pure — no React, no network — so every rule here is tested.
 *
 * ## Why a share is "text", not "a URL"
 *
 * Apps share links in their own words. TikTok sends "Check out this video!
 * https://vm.tiktok.com/ZS…/", Facebook sometimes sends only the URL, Google
 * Maps sends "Galle Fort\nhttps://maps.app.goo.gl/…". So intake always takes
 * TEXT, pulls the first link out of it, and keeps the words around it as a
 * title hint.
 */

export type Platform =
  | 'instagram'
  | 'tiktok'
  | 'facebook'
  | 'youtube'
  | 'maps'
  | 'x'
  | 'pinterest'
  | 'reddit'
  | 'stay'
  | 'web';

export interface PlatformInfo {
  id: Platform;
  label: string;
  /** An Ionicons glyph name. */
  icon: string;
  /** Tile colour from the category palette — never used as text. */
  color: string;
}

/** Filter-chip and legend order. */
export const PLATFORMS: readonly PlatformInfo[] = [
  { id: 'instagram', label: 'Instagram', icon: 'logo-instagram', color: '#C026D3' },
  { id: 'tiktok', label: 'TikTok', icon: 'logo-tiktok', color: '#475569' },
  { id: 'facebook', label: 'Facebook', icon: 'logo-facebook', color: '#2563EB' },
  { id: 'youtube', label: 'YouTube', icon: 'logo-youtube', color: '#DC2626' },
  { id: 'maps', label: 'Places', icon: 'map-outline', color: '#16A34A' },
  { id: 'stay', label: 'Stays', icon: 'bed-outline', color: '#0284C7' },
  { id: 'x', label: 'X', icon: 'logo-x', color: '#57534E' },
  { id: 'pinterest', label: 'Pinterest', icon: 'logo-pinterest', color: '#E11D48' },
  { id: 'reddit', label: 'Reddit', icon: 'logo-reddit', color: '#EA580C' },
  { id: 'web', label: 'Web', icon: 'globe-outline', color: '#0891B2' },
];

export function platformInfo(id: string | null | undefined): PlatformInfo {
  return PLATFORMS.find((p) => p.id === id) ?? PLATFORMS[PLATFORMS.length - 1];
}

/** Hosts by platform. A host matches itself and any subdomain of it. */
const HOSTS: readonly [Platform, readonly string[]][] = [
  ['instagram', ['instagram.com', 'instagr.am']],
  ['tiktok', ['tiktok.com']],
  ['facebook', ['facebook.com', 'fb.com', 'fb.watch', 'fb.me']],
  ['youtube', ['youtube.com', 'youtu.be']],
  ['maps', ['maps.app.goo.gl', 'maps.google.com', 'maps.apple.com', 'goo.gl/maps']],
  [
    'stay',
    ['booking.com', 'airbnb.com', 'agoda.com', 'tripadvisor.com', 'expedia.com', 'hotels.com', 'trivago.com'],
  ],
  ['x', ['x.com', 'twitter.com', 't.co']],
  ['pinterest', ['pinterest.com', 'pin.it']],
  ['reddit', ['reddit.com', 'redd.it']],
];

function hostMatches(host: string, path: string, pattern: string): boolean {
  const [patternHost, patternPath] = pattern.split(/\/(.*)/);
  const hostOk = host === patternHost || host.endsWith(`.${patternHost}`);
  if (!hostOk) return false;
  return patternPath ? path.replace(/^\//, '').startsWith(patternPath) : true;
}

/** Which platform a URL belongs to; 'web' for anything else. */
export function platformOf(url: string): Platform {
  const parsed = safeUrl(url);
  if (!parsed) return 'web';
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname;
  // google.com/maps/... is Maps; the rest of google.com is the web.
  if ((host === 'google.com' || /^google\.[a-z.]+$/.test(host)) && path.startsWith('/maps')) return 'maps';
  for (const [platform, hosts] of HOSTS) {
    if (hosts.some((h) => hostMatches(host, path, h))) return platform;
  }
  return 'web';
}

function safeUrl(text: string): URL | null {
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** Characters that end a URL inside prose, when they are its last character. */
const TRAILING = /[.,;:!?)\]}>'"”’»]+$/;

/**
 * Every http(s) link in a piece of text, in order, cleaned.
 *
 * Also accepts a bare "www.example.com" and promotes it to https, because
 * people paste those from notes.
 */
export function extractUrls(text: string | null | undefined): string[] {
  if (!text) return [];
  const found: string[] = [];
  const pattern = /\bhttps?:\/\/[^\s<>"]+|\bwww\.[^\s<>"]+\.[^\s<>"]+/gi;
  for (const match of text.matchAll(pattern)) {
    let raw = match[0].replace(TRAILING, '');
    if (!raw.toLowerCase().startsWith('http')) raw = `https://${raw}`;
    const clean = cleanUrl(raw);
    if (clean && !found.includes(clean)) found.push(clean);
  }
  return found;
}

/** The first link in the text, or null. */
export function firstUrl(text: string | null | undefined): string | null {
  return extractUrls(text)[0] ?? null;
}

/**
 * The words that came WITH the link — a title hint.
 *
 * "Galle Fort\nhttps://maps.app.goo.gl/x" gives "Galle Fort". Generic share
 * boilerplate ("Check out this video!") is dropped, because a title like that
 * is worse than the page's own.
 */
export function textAroundUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const pattern = /\bhttps?:\/\/[^\s<>"]+|\bwww\.[^\s<>"]+\.[^\s<>"]+/gi;
  const rest = text.replace(pattern, ' ').replace(/\s+/g, ' ').trim();
  if (!rest) return null;
  const boilerplate =
    /^(check (this|it) out[^a-z]*|check out (this|my|the) (video|post|reel|place|profile|link)[^a-z]*|watch (this|more)[^a-z]*|shared (via|from) [a-z ]+|see this [a-z]+ on [a-z]+)[!.:\s]*$/i;
  const cleaned = rest
    .replace(/#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || boilerplate.test(cleaned)) return null;
  return cleaned.length > 120 ? `${cleaned.slice(0, 117).trimEnd()}…` : cleaned;
}

/**
 * Query parameters that only say who shared it or which campaign sent it.
 * Removing them makes the same post saved twice look like the same post, and
 * keeps the link from reporting back who opened it.
 */
const TRACKING_PARAMS = new Set([
  'igsh',
  'igshid',
  'fbclid',
  'gclid',
  'dclid',
  'mibextid',
  'rdid',
  'sharer_id',
  'si',
  'is_from_webapp',
  'sender_device',
  'sender_web_id',
  'share_app_id',
  'share_link_id',
  'social_share',
  'ref_src',
  'ref_url',
  'mc_cid',
  'mc_eid',
]);

/**
 * Params that are tracking only on one site. "s" and "t" are a search and a
 * timestamp on most of the web, but on X they only say who shared it.
 */
const HOST_TRACKING: Record<string, readonly string[]> = {
  'x.com': ['s', 't'],
  'twitter.com': ['s', 't'],
  'youtube.com': ['feature', 'pp'],
  'youtu.be': ['feature'],
  'tiktok.com': ['_t', '_r', 'u_code', 'preview_pb', 'language', 'timestamp', 'user_id', 'share_item_id', 'tt_from', 'enter_method', 'checksum', 'sec_user_id', 'utm_campaign'],
};

/**
 * Tidy a link without changing where it goes: https where it was given,
 * tracking params dropped, the fragment kept (a recipe's #step-3 matters).
 * Returns null for anything that is not an http(s) URL.
 */
export function cleanUrl(text: string): string | null {
  const url = safeUrl(text.trim());
  if (!url) return null;
  url.hostname = url.hostname.toLowerCase();
  const host = url.hostname.replace(/^www\./, '');
  const hostOnly = Object.entries(HOST_TRACKING).find(([h]) => host === h || host.endsWith(`.${h}`))?.[1] ?? [];
  for (const key of [...url.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower) || hostOnly.includes(lower)) {
      url.searchParams.delete(key);
    }
  }
  let out = url.toString();
  // URL adds "?" back when every param was removed on some engines; drop it.
  out = out.replace(/\?(#|$)/, '$1');
  return out;
}

/**
 * A comparison key: two links with the same key are the same thing saved
 * twice. Ignores scheme, "www.", "m." (mobile sites), a trailing slash, the
 * fragment and param order.
 */
export function linkKey(url: string): string {
  const parsed = safeUrl(cleanUrl(url) ?? url);
  if (!parsed) return url.trim().toLowerCase();
  const host = parsed.hostname.replace(/^(www|m|mobile)\./, '');
  const path = parsed.pathname.replace(/\/+$/, '') || '/';
  const params = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join('&')}` : '';
  return `${host}${path}${query}`.toLowerCase();
}

/** "instagram.com" — for the line under a title when the page gave no site name. */
export function displayHost(url: string): string {
  const parsed = safeUrl(url);
  if (!parsed) return url;
  return parsed.hostname.replace(/^(www|m)\./, '');
}

/**
 * A title to show when nothing better is known yet: the place in a Maps link,
 * the handle in a social profile link, else the host.
 */
export function fallbackTitle(url: string): string {
  const parsed = safeUrl(url);
  if (!parsed) return url;
  const platform = platformOf(url);
  const segments = parsed.pathname.split('/').filter(Boolean).map(decodeSegment);

  if (platform === 'maps') {
    const place = mapsPlaceName(url);
    if (place) return place;
    return 'Place on the map';
  }
  if (platform === 'instagram') {
    if (segments[0] === 'reel' || segments[0] === 'reels') return 'Instagram reel';
    if (segments[0] === 'p') return 'Instagram post';
    if (segments[0] && segments[0] !== 'stories') return `@${segments[0]} on Instagram`;
  }
  if (platform === 'tiktok') {
    const handle = segments.find((s) => s.startsWith('@'));
    if (handle && segments.includes('video')) return `${handle} on TikTok`;
    if (handle) return `${handle} on TikTok`;
    return 'TikTok video';
  }
  if (platform === 'youtube') return 'YouTube video';
  if (platform === 'facebook') {
    if (segments[0] === 'reel' || segments[0] === 'watch') return 'Facebook video';
    return 'Facebook post';
  }
  return displayHost(url);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment.replace(/\+/g, ' '));
  } catch {
    return segment;
  }
}

/** The place name in a full Google Maps or Apple Maps link, if it names one. */
export function mapsPlaceName(url: string): string | null {
  const parsed = safeUrl(url);
  if (!parsed) return null;
  const segments = parsed.pathname.split('/').filter(Boolean).map(decodeSegment);
  const placeAt = segments.indexOf('place');
  if (placeAt >= 0 && segments[placeAt + 1] && !segments[placeAt + 1].startsWith('@')) {
    return segments[placeAt + 1].trim();
  }
  const q = parsed.searchParams.get('q') ?? parsed.searchParams.get('query');
  if (q && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(q.trim())) return q.trim();
  return null;
}

/**
 * Where to send the user to get directions: the link itself for Maps, else a
 * Maps search for the title. Only meaningful for places.
 */
export function directionsUrl(url: string, title: string | null): string | null {
  if (platformOf(url) === 'maps') return url;
  if (!title) return null;
  return `https://maps.apple.com/?q=${encodeURIComponent(title)}`;
}
