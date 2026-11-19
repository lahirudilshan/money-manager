import { describe, expect, it } from 'vitest';
import {
  cleanUrl,
  extractUrls,
  fallbackTitle,
  firstUrl,
  linkKey,
  mapsPlaceName,
  platformOf,
  textAroundUrl,
} from '../linkUrl';
import {
  cleanTitle,
  fetchLinkPreview,
  isPrivateHost,
  oembedEndpoint,
  previewFromHtml,
  type FetchLike,
} from '../linkPreview';
import { sortBoards, suggestKind } from '../boards';
import { textFromShareUrl } from '../pendingShare';
import { boardProgress, findDuplicate, platformCounts, searchLinks, sortLinks, type LinkLike } from '../linkList';

describe('reading a shared link', () => {
  it('pulls the link out of share text and keeps the words as a hint', () => {
    const tiktok = 'Check out this video! https://vm.tiktok.com/ZSabc123/ #ella #srilanka';
    expect(firstUrl(tiktok)).toBe('https://vm.tiktok.com/ZSabc123/');
    expect(textAroundUrl(tiktok)).toBeNull();

    const maps = 'Nine Arches Bridge\nhttps://maps.app.goo.gl/AbCdEf';
    expect(firstUrl(maps)).toBe('https://maps.app.goo.gl/AbCdEf');
    expect(textAroundUrl(maps)).toBe('Nine Arches Bridge');
  });

  it('drops prose punctuation after a link, promotes www., and dedupes', () => {
    expect(extractUrls('see https://example.com/a. and (www.foo.lk/b), https://example.com/a')).toEqual([
      'https://example.com/a',
      'https://www.foo.lk/b',
    ]);
    expect(extractUrls('no links here')).toEqual([]);
    expect(firstUrl(null)).toBeNull();
  });

  it('strips share tracking but keeps meaningful params', () => {
    expect(cleanUrl('https://www.instagram.com/reel/C1abc/?igsh=MWx0eGF')).toBe('https://www.instagram.com/reel/C1abc/');
    expect(cleanUrl('https://youtu.be/dQw4w9WgXcQ?si=XYZ&t=42')).toBe('https://youtu.be/dQw4w9WgXcQ?t=42');
    expect(cleanUrl('https://shop.lk/item?id=9&utm_source=fb&fbclid=1')).toBe('https://shop.lk/item?id=9');
    // "s" is a search on most sites — only X uses it for tracking.
    expect(cleanUrl('https://blog.lk/?s=kottu')).toBe('https://blog.lk/?s=kottu');
    expect(cleanUrl('https://x.com/a/status/1?s=20&t=abc')).toBe('https://x.com/a/status/1');
    expect(cleanUrl('ftp://x')).toBeNull();
  });

  it('treats mobile, www and trailing slash variants as the same link', () => {
    expect(linkKey('https://m.facebook.com/story/1/')).toBe(linkKey('https://www.facebook.com/story/1?fbclid=x'));
    expect(linkKey('https://a.lk/x?b=2&a=1')).toBe(linkKey('http://a.lk/x/?a=1&b=2'));
    expect(linkKey('https://a.lk/x')).not.toBe(linkKey('https://a.lk/y'));
  });

  it('names the platform', () => {
    expect(platformOf('https://www.instagram.com/p/abc')).toBe('instagram');
    expect(platformOf('https://vm.tiktok.com/x')).toBe('tiktok');
    expect(platformOf('https://fb.watch/abc')).toBe('facebook');
    expect(platformOf('https://m.youtube.com/watch?v=1')).toBe('youtube');
    expect(platformOf('https://maps.app.goo.gl/x')).toBe('maps');
    expect(platformOf('https://www.google.com/maps/place/Ella')).toBe('maps');
    expect(platformOf('https://www.google.com/search?q=ella')).toBe('web');
    expect(platformOf('https://goo.gl/maps/abc')).toBe('maps');
    expect(platformOf('https://www.booking.com/hotel/lk/x.html')).toBe('stay');
    expect(platformOf('https://notinstagram.com/x')).toBe('web');
  });

  it('gives a useful title before any preview arrives', () => {
    expect(fallbackTitle('https://www.google.com/maps/place/Little+Adam%27s+Peak/@6.8,81.0,15z')).toBe("Little Adam's Peak");
    expect(fallbackTitle('https://www.instagram.com/reel/abc/')).toBe('Instagram reel');
    expect(fallbackTitle('https://www.instagram.com/visitsrilanka/')).toBe('@visitsrilanka on Instagram');
    expect(fallbackTitle('https://www.tiktok.com/@traveller/video/1')).toBe('@traveller on TikTok');
    expect(fallbackTitle('https://www.example.lk/a')).toBe('example.lk');
    expect(mapsPlaceName('https://maps.apple.com/?q=Galle%20Fort')).toBe('Galle Fort');
    expect(mapsPlaceName('https://maps.google.com/?q=6.9,79.8')).toBeNull();
  });
});

describe('previews', () => {
  const instagramHtml = `<html><head>
    <meta property="og:title" content="Visit Sri Lanka on Instagram: &quot;Sunrise at Ella Rock &#x1F305;&quot;" />
    <meta property="og:image" content="https://scontent.cdninstagram.com/v/abc.jpg?x=1&amp;y=2" />
    <meta property="og:description" content="1,204 likes, 33 comments - visitsrilanka on November 2, 2026: &quot;Sunrise at Ella Rock&quot;." />
    <meta property="og:site_name" content="Instagram" />
    </head></html>`;

  it('reads Open Graph tags and cleans social furniture', () => {
    const p = previewFromHtml(instagramHtml, 'https://www.instagram.com/p/abc/');
    expect(p.title).toBe('Sunrise at Ella Rock 🌅');
    expect(p.imageUrl).toBe('https://scontent.cdninstagram.com/v/abc.jpg?x=1&y=2');
    expect(p.author).toBe('Visit Sri Lanka');
    expect(p.siteName).toBe('Instagram');
    expect(p.platform).toBe('instagram');
  });

  it('cleans titles per platform', () => {
    expect(cleanTitle('National Geographic (&#064;natgeo) • Instagram photos and videos', 'instagram')).toBe(
      'National Geographic (@natgeo)',
    );
    expect(cleanTitle('Best kottu in Colombo | TikTok', 'tiktok')).toBe('Best kottu in Colombo');
    expect(cleanTitle('Train to Ella - YouTube', 'youtube')).toBe('Train to Ella');
    expect(cleanTitle('TikTok · Scout, Suki &amp; Stella', 'tiktok')).toBe('Scout, Suki & Stella');
  });

  it('takes the creator and caption from a TikTok page', () => {
    const p = previewFromHtml(
      '<meta property="og:title" content="TikTok · Travel Lanka"/><meta property="og:description" content="Sunrise at Little Adam&#39;s Peak #ella">',
      'https://www.tiktok.com/@travellanka/video/1',
    );
    expect(p.author).toBe('Travel Lanka');
    expect(p.title).toBe("Sunrise at Little Adam's Peak #ella");
    const bare = previewFromHtml('<meta property="og:title" content="TikTok · Travel Lanka"/>', 'https://www.tiktok.com/@travellanka/video/1');
    expect(bare.title).toBeNull();
    expect(bare.author).toBe('Travel Lanka');
  });

  it('falls back to the <title> and resolves relative images', () => {
    const p = previewFromHtml('<title>Hotel Ella View</title><meta name="twitter:image" content="/img/a.jpg">', 'https://stay.lk/h/1');
    expect(p.title).toBe('Hotel Ella View');
    expect(p.imageUrl).toBe('https://stay.lk/img/a.jpg');
  });

  it('knows which platforms have keyless oEmbed', () => {
    expect(oembedEndpoint('https://www.tiktok.com/@a/video/1')).toContain('tiktok.com/oembed');
    expect(oembedEndpoint('https://youtu.be/x')).toContain('youtube.com/oembed');
    expect(oembedEndpoint('https://www.instagram.com/p/x')).toBeNull();
  });

  it('follows redirects, merges oEmbed and never throws', async () => {
    const calls: string[] = [];
    const fake: FetchLike = async (url) => {
      calls.push(url);
      if (url.startsWith('https://vm.tiktok.com')) {
        return {
          ok: true,
          url: 'https://www.tiktok.com/@traveller/video/7?_t=abc',
          text: async () => '<meta property="og:image" content="https://p16.tiktokcdn.com/big.jpg"><meta property="og:title" content="Ella in 60 seconds | TikTok">',
        };
      }
      return {
        ok: true,
        text: async () => JSON.stringify({ title: 'Ella in 60 seconds', author_name: 'Traveller', thumbnail_url: 'https://p16.tiktokcdn.com/small.jpg' }),
      };
    };
    const p = await fetchLinkPreview('https://vm.tiktok.com/ZS1/', fake);
    expect(p.finalUrl).toBe('https://www.tiktok.com/@traveller/video/7');
    expect(p.title).toBe('Ella in 60 seconds');
    expect(p.author).toBe('Traveller');
    expect(p.imageUrl).toBe('https://p16.tiktokcdn.com/big.jpg');
    expect(calls[1]).toContain('oembed');

    // Refused as a crawler, served as a browser (Wikipedia).
    const picky: FetchLike = async (_url, init) =>
      init?.headers?.['User-Agent']?.startsWith('facebookexternalhit')
        ? { ok: false, status: 403, text: async () => '' }
        : { ok: true, text: async () => '<meta property="og:title" content="Nine Arches Bridge - Wikipedia"><meta property="og:image" content="https://upload.wikimedia.org/x.jpg">' };
    const wiki = await fetchLinkPreview('https://en.wikipedia.org/wiki/Nine_Arches_Bridge', picky);
    expect(wiki.imageUrl).toBe('https://upload.wikimedia.org/x.jpg');

    const broken: FetchLike = async () => {
      throw new Error('offline');
    };
    const offline = await fetchLinkPreview('https://www.instagram.com/reel/abc/', broken);
    expect(offline.title).toBe('Instagram reel');
    expect(offline.imageUrl).toBeNull();
  });
});

describe('collections', () => {
  it('suggests a kind from the name', () => {
    expect(suggestKind('Ella in December')).toBe('trip');
    expect(suggestKind('Gift ideas for Amma')).toBe('wishlist');
    expect(suggestKind('Recipes to try')).toBe('food');
    expect(suggestKind('React courses')).toBe('watch');
    expect(suggestKind('Misc')).toBeNull();
  });

  it('orders pinned first, then most recently touched', () => {
    const b = (id: string, updated: number, pinned = false) => ({ id, pinned, updatedAt: new Date(updated) });
    expect(sortBoards([b('old', 1), b('new', 9), b('pin', 0, true)]).map((x) => x.id)).toEqual(['pin', 'new', 'old']);
  });
});

describe('link lists', () => {
  const link = (over: Partial<LinkLike>): LinkLike => ({
    id: 'x',
    boardId: null,
    url: 'https://example.com',
    title: 'Example',
    description: null,
    note: null,
    author: null,
    siteName: null,
    platform: 'web',
    done: false,
    pinned: false,
    priceMinor: null,
    createdAt: new Date(0),
    ...over,
  });

  it('searches every word, title first', () => {
    const links = [
      link({ id: 'a', title: 'Ravana falls', note: 'stop on the way to ella', createdAt: new Date(2) }),
      link({ id: 'b', title: 'Ella rock hike', createdAt: new Date(1) }),
      link({ id: 'c', title: 'Kottu place', platform: 'tiktok' }),
    ];
    expect(searchLinks(links, 'ella').map((l) => l.id)).toEqual(['b', 'a']);
    expect(searchLinks(links, 'tiktok').map((l) => l.id)).toEqual(['c']);
    expect(searchLinks(links, 'ella hike').map((l) => l.id)).toEqual(['b']);
  });

  it('sorts pinned, then newest; done sinks only when asked (trips)', () => {
    const links = [
      link({ id: 'done', done: true, createdAt: new Date(9) }),
      link({ id: 'old', createdAt: new Date(1) }),
      link({ id: 'new', createdAt: new Date(5) }),
      link({ id: 'pin', pinned: true, done: true }),
    ];
    expect(sortLinks(links).map((l) => l.id)).toEqual(['pin', 'done', 'new', 'old']);
    expect(sortLinks(links, { byDone: true }).map((l) => l.id)).toEqual(['pin', 'new', 'old', 'done']);
  });

  it('counts platforms, finds duplicates, totals a wishlist', () => {
    const links = [
      link({ id: '1', platform: 'tiktok', url: 'https://www.tiktok.com/@a/video/1', priceMinor: 500_00 }),
      link({ id: '2', platform: 'instagram', priceMinor: 1_200_00, done: true }),
      link({ id: '3', platform: 'tiktok' }),
    ];
    expect(platformCounts(links).map((p) => [p.info.id, p.count])).toEqual([
      ['instagram', 1],
      ['tiktok', 2],
    ]);
    expect(findDuplicate(links, 'https://m.tiktok.com/@a/video/1/?_t=zz')?.id).toBe('1');
    expect(findDuplicate(links, 'https://www.tiktok.com/@a/video/1', '1')).toBeNull();
    expect(boardProgress(links)).toEqual({ total: 3, done: 1, stillToSpendMinor: 500_00, spentMinor: 1_200_00, priced: 2 });
  });
});

describe('preview safety', () => {
  it('never fetches the phone or the local network', async () => {
    for (const url of [
      'http://localhost:8081/',
      'http://192.168.1.1/admin',
      'http://10.0.0.5/',
      'http://172.20.1.1/',
      'http://127.0.0.1/',
      'http://169.254.169.254/latest',
      'http://router.local/',
      'http://intranet/',
      'http://[::1]/',
      'http://[fd00::1]/',
    ]) {
      expect(isPrivateHost(url)).toBe(true);
    }
    expect(isPrivateHost('https://www.instagram.com/p/x')).toBe(false);
    expect(isPrivateHost('https://172.217.0.1/')).toBe(false);

    let called = false;
    const spy: FetchLike = async () => {
      called = true;
      return { ok: true, text: async () => '' };
    };
    const p = await fetchLinkPreview('http://192.168.1.1/', spy);
    expect(called).toBe(false);
    expect(p.title).toBe('192.168.1.1');
  });

  it('does not read a video or a huge page, nor follow a redirect inward', async () => {
    let read = false;
    const video: FetchLike = async () => ({
      ok: true,
      headers: { get: (h) => (h === 'content-type' ? 'video/mp4' : '2000000000') },
      text: async () => {
        read = true;
        return '';
      },
    });
    await fetchLinkPreview('https://cdn.example.com/a.mp4', video);
    expect(read).toBe(false);

    const inward: FetchLike = async () => ({
      ok: true,
      url: 'http://192.168.0.10/',
      text: async () => '<meta property="og:title" content="Router">',
    });
    expect((await fetchLinkPreview('https://short.example/x', inward)).title).not.toBe('Router');
  });

  it('keeps only https pictures', () => {
    expect(previewFromHtml('<meta property="og:image" content="http://a.lk/x.jpg">', 'https://a.lk/').imageUrl).toBeNull();
    expect(previewFromHtml('<meta property="og:image" content="data:image/png;base64,AAAA">', 'https://a.lk/').imageUrl).toBeNull();
  });
});

describe('share intake URL', () => {
  it('keeps newlines and every character the extension encoded', () => {
    const text = 'Galle Fort\nhttps://maps.app.goo.gl/AbC?x=1&y=2 #ella';
    const url = `dayly://save-link?text=${encodeURIComponent(text)}`;
    expect(textFromShareUrl(url)).toBe(text);
    expect(firstUrl(textFromShareUrl(url))).toBe('https://maps.app.goo.gl/AbC?x=1&y=2');
    expect(textAroundUrl(textFromShareUrl(url))).toBe('Galle Fort');
    expect(textFromShareUrl('dayly://save-link')).toBeNull();
    expect(textFromShareUrl(null)).toBeNull();
  });
});
