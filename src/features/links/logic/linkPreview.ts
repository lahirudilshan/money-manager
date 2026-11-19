/**
 * Links add-on: what a link IS — its title, picture, creator and site — read
 * from the page itself.
 *
 * ## How
 *
 * 1. oEmbed where the platform offers it without a key (TikTok, YouTube,
 *    Vimeo): structured, and it names the creator.
 * 2. Otherwise the page's Open Graph / Twitter-card tags. Requested as
 *    Facebook's link crawler, because that is the one client every social
 *    site answers with real tags — Instagram and TikTok send a blank app
 *    shell to a browser, and the full post card to the crawler (checked
 *    2026-11-17 against Instagram, Facebook, TikTok, YouTube and Booking).
 *
 * Every step is best-effort. A preview that fails leaves the link saved with
 * its fallback title; nothing here may throw at the caller.
 *
 * The network goes through an injected `fetch`, so this is tested offline.
 */

import { cleanUrl, fallbackTitle, mapsPlaceName, platformOf, type Platform } from './linkUrl';

export interface LinkPreview {
  /** Where the link ended up after redirects (vm.tiktok.com → tiktok.com/@…). */
  finalUrl: string;
  platform: Platform;
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
  author: string | null;
}

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  url?: string;
  status?: number;
  headers?: { get(name: string): string | null };
  text(): Promise<string>;
}>;

/** A page bigger than this is not a web page worth reading for a title. */
const MAX_PAGE_BYTES = 3_000_000;

/**
 * Hosts a preview must never reach: this phone, and the local network it is
 * on. A shared "http://192.168.1.1/…" link is saved as the user typed it, but
 * Dayly does not go and fetch it — that would let any shared text make the
 * phone call devices on the home Wi-Fi.
 */
export function isPrivateHost(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return true;
  }
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (!host.includes('.') && !host.includes(':')) return true; // bare intranet names
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
    );
  }
  if (host.includes(':')) {
    return host === '::1' || host === '::' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.startsWith('::ffff:');
  }
  return false;
}

/** Only https pictures: http is blocked by iOS anyway, and data: URIs can be huge. */
function httpsOnly(url: string | null): string | null {
  return url && url.startsWith('https://') ? url : null;
}

export const CRAWLER_UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
/**
 * Some sites (Wikipedia, some shops) refuse the crawler with a 403 but serve
 * a browser normally — so a refused or empty answer is asked again as Safari.
 */
export const BROWSER_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Only the head of a page is needed; real pages can be megabytes. */
const MAX_HTML = 600_000;
const TIMEOUT_MS = 9_000;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  bull: '•',
  middot: '·',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function attr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  if (!match) return null;
  return match[2] ?? match[3] ?? match[4] ?? null;
}

function tidy(text: string | null | undefined, max = 300): string | null {
  if (!text) return null;
  const clean = decodeEntities(text).replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** The meta tags of a page, keyed by property/name, first value wins. */
export function readMeta(html: string): Map<string, string> {
  const meta = new Map<string, string>();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop'))?.toLowerCase();
    const value = attr(tag, 'content');
    if (key && value != null && !meta.has(key)) meta.set(key, value);
  }
  return meta;
}

/**
 * Social titles carry the site's own furniture: "Name (@handle) • Instagram
 * photos and videos", "Dilshan on Instagram: "caption"", "Video | TikTok".
 * Strip it so the title is the thing itself.
 */
export function cleanTitle(title: string | null, platform: Platform): string | null {
  if (!title) return null;
  let t = decodeEntities(title);
  if (platform === 'instagram') {
    t = t.replace(/\s*[•·]\s*Instagram photos and videos\s*$/i, '');
    // `X on Instagram: "caption"` → the caption, which says what the post is.
    const caption = t.match(/^(.+?) on Instagram:\s*["“](.+?)["”]?\s*$/s);
    if (caption) t = caption[2];
    t = t.replace(/\s*[|•·-]\s*Instagram\s*$/i, '');
  }
  if (platform === 'tiktok') t = t.replace(/\s*\|\s*TikTok\s*$/i, '').replace(/^TikTok\s*[·•|-]\s*/i, '');
  if (platform === 'youtube') t = t.replace(/\s*-\s*YouTube\s*$/i, '');
  if (platform === 'facebook') t = t.replace(/\s*\|\s*Facebook\s*$/i, '');
  t = t.replace(/^["“](.*)["”]$/s, '$1');
  return tidy(t, 160);
}

/** The creator named in a social title, when the page has no author tag. */
function authorFromTitle(title: string | null, platform: Platform): string | null {
  if (!title) return null;
  if (platform === 'instagram') {
    const m = title.match(/\(@([\w.]+)\)/) ?? title.match(/^(.+?) on Instagram/);
    return m ? (m[1].startsWith('@') ? m[1] : title.includes('(@') ? `@${m[1]}` : m[1]) : null;
  }
  if (platform === 'tiktok') {
    const m = title.match(/^TikTok\s*[·•|-]\s*(.+)$/i) ?? title.match(/^(.+?) on TikTok/);
    return m ? m[1] : null;
  }
  return null;
}

function absolute(url: string | null, base: string): string | null {
  if (!url) return null;
  try {
    const resolved = new URL(decodeEntities(url), base);
    return resolved.protocol === 'https:' || resolved.protocol === 'http:' ? resolved.toString() : null;
  } catch {
    return null;
  }
}

/** Build a preview from a page's HTML. Pure. */
export function previewFromHtml(html: string, pageUrl: string): LinkPreview {
  const head = html.slice(0, MAX_HTML);
  const meta = readMeta(head);
  const platform = platformOf(pageUrl);
  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? null;
  const rawTitle = meta.get('og:title') ?? meta.get('twitter:title') ?? titleTag;

  const image =
    meta.get('og:image:secure_url') ?? meta.get('og:image') ?? meta.get('twitter:image') ?? meta.get('twitter:image:src') ?? null;

  let title = cleanTitle(rawTitle, platform);
  let description = tidy(meta.get('og:description') ?? meta.get('description') ?? meta.get('twitter:description'));
  // Instagram's description is "123 likes, 4 comments - handle on date: caption"; keep the caption.
  if (platform === 'instagram' && description) {
    const caption = description.match(/:\s*["“](.+?)["”]\.?\s*$/s);
    description = caption ? tidy(caption[1]) : description.replace(/^[\d,.KkMm]+ (Followers|likes)[^-]*-\s*/i, '');
  }
  // TikTok's page title is only "TikTok · <creator>"; the caption says what the video is.
  if (platform === 'tiktok' && rawTitle && /^TikTok\s*[·•|-]/i.test(decodeEntities(rawTitle))) {
    // With no caption the "title" is only the creator, already on the line
    // below — leave it empty so the caller falls back to "@handle on TikTok".
    title = description ? tidy(description, 160) : null;
    description = null;
  }
  if (description && title && description.startsWith(title)) description = null;

  if (platform === 'maps') title = mapsPlaceName(pageUrl) ?? title;

  return {
    finalUrl: pageUrl,
    platform,
    title,
    description,
    imageUrl: httpsOnly(absolute(image, pageUrl)),
    siteName: tidy(meta.get('og:site_name'), 60),
    author: tidy(meta.get('author') ?? meta.get('article:author') ?? authorFromTitle(rawTitle ? decodeEntities(rawTitle) : null, platform), 60),
  };
}

/** The keyless oEmbed endpoint for a link, if its platform has one. */
export function oembedEndpoint(url: string): string | null {
  const platform = platformOf(url);
  const q = encodeURIComponent(url);
  if (platform === 'tiktok') return `https://www.tiktok.com/oembed?url=${q}`;
  if (platform === 'youtube') return `https://www.youtube.com/oembed?format=json&url=${q}`;
  if (/^https?:\/\/(www\.)?vimeo\.com\//i.test(url)) return `https://vimeo.com/api/oembed.json?url=${q}`;
  return null;
}

interface OEmbed {
  title?: string;
  author_name?: string;
  thumbnail_url?: string;
  provider_name?: string;
}

export function previewFromOembed(json: string, pageUrl: string): LinkPreview | null {
  let data: OEmbed;
  try {
    data = JSON.parse(json) as OEmbed;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || (!data.title && !data.thumbnail_url)) return null;
  const platform = platformOf(pageUrl);
  return {
    finalUrl: pageUrl,
    platform,
    title: cleanTitle(data.title ?? null, platform),
    description: null,
    imageUrl: httpsOnly(absolute(data.thumbnail_url ?? null, pageUrl)),
    siteName: tidy(data.provider_name, 60),
    author: tidy(data.author_name, 60),
  };
}

/** Prefer A's fields, fill gaps from B. */
function merge(a: LinkPreview, b: LinkPreview | null): LinkPreview {
  if (!b) return a;
  return {
    finalUrl: a.finalUrl,
    platform: a.platform,
    title: a.title ?? b.title,
    description: a.description ?? b.description,
    imageUrl: a.imageUrl ?? b.imageUrl,
    siteName: a.siteName ?? b.siteName,
    author: a.author ?? b.author,
  };
}

async function withTimeout<T>(work: (signal?: AbortSignal) => Promise<T>): Promise<T> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), TIMEOUT_MS);
  try {
    return await work(controller?.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** A titles-only preview, for when the network gives nothing. */
export function offlinePreview(url: string): LinkPreview {
  return {
    finalUrl: url,
    platform: platformOf(url),
    title: fallbackTitle(url),
    description: null,
    imageUrl: null,
    siteName: null,
    author: null,
  };
}

/**
 * Look a link up. Never throws: the worst case is `offlinePreview`, with
 * `title` set to the fallback so the caller can tell nothing was found by
 * comparing against `fallbackTitle`.
 */
export async function fetchLinkPreview(url: string, fetchImpl: FetchLike): Promise<LinkPreview> {
  const start = cleanUrl(url) ?? url;
  if (isPrivateHost(start)) return offlinePreview(start);
  let page: LinkPreview | null = null;
  let finalUrl = start;

  const fetchPage = async (userAgent: string): Promise<LinkPreview | null> => {
    try {
      return await withTimeout(async (signal) => {
        const res = await fetchImpl(start, {
          headers: { 'User-Agent': userAgent, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en' },
          signal,
        });
        finalUrl = cleanUrl(res.url || start) ?? start;
        if (!res.ok) return null;
        // A redirect can land somewhere private too.
        if (isPrivateHost(finalUrl)) return null;
        // Read only web pages of a sane size: a link to a 2 GB video is not
        // read into memory to look for a <title>.
        const type = res.headers?.get('content-type') ?? '';
        if (type && !/html|xml/i.test(type)) return null;
        const length = Number(res.headers?.get('content-length') ?? 0);
        if (length > MAX_PAGE_BYTES) return null;
        return previewFromHtml(await res.text(), finalUrl);
      });
    } catch {
      return null;
    }
  };

  page = await fetchPage(CRAWLER_UA);
  if (!page || (!page.imageUrl && !page.title)) {
    const retry = await fetchPage(BROWSER_UA);
    if (retry) page = retry;
  }

  let embed: LinkPreview | null = null;
  const endpoint = oembedEndpoint(finalUrl);
  if (endpoint) {
    try {
      embed = await withTimeout(async (signal) => {
        const res = await fetchImpl(endpoint, { signal });
        return res.ok ? previewFromOembed(await res.text(), finalUrl) : null;
      });
    } catch {
      embed = null;
    }
  }

  const base = offlinePreview(finalUrl);
  // oEmbed names the creator properly; the page usually has the bigger picture.
  const combined = embed ? merge({ ...embed, imageUrl: page?.imageUrl ?? embed.imageUrl }, page) : page;
  if (!combined) return base;
  return { ...combined, finalUrl, platform: platformOf(finalUrl), title: combined.title ?? base.title };
}
