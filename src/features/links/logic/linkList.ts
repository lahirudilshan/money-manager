/**
 * Links add-on: filtering, searching and summing a board's links. Pure.
 */

import { singular } from '~/shared/lib/tags';
import { linkTopicsOfWord } from './linkTags';
import { linkKey, platformInfo, type Platform, type PlatformInfo } from './linkUrl';

export interface LinkLike {
  id: string;
  boardId: string | null;
  url: string;
  title: string;
  description: string | null;
  note: string | null;
  author: string | null;
  siteName: string | null;
  platform: string;
  done: boolean;
  pinned: boolean;
  priceMinor: number | null;
  /** Space-separated search tags (linkTags.ts); null on links saved before tags. */
  tags?: string | null;
  createdAt: Date;
}

/**
 * Pinned, then newest. `byDone` (trips, where places get ticked) also sinks
 * the done ones; Collections have no ticks, so they ignore it.
 */
export function sortLinks<T extends LinkLike>(links: readonly T[], { byDone = false }: { byDone?: boolean } = {}): T[] {
  return [...links].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (byDone ? Number(a.done) - Number(b.done) : 0) ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
}

/** Platforms present in a list, with counts, in the registry's order. */
export function platformCounts(links: readonly LinkLike[]): { info: PlatformInfo; count: number }[] {
  const counts = new Map<string, number>();
  for (const link of links) counts.set(link.platform, (counts.get(link.platform) ?? 0) + 1);
  return [...counts.entries()]
    .map(([id, count]) => ({ info: platformInfo(id), count }))
    .sort((a, b) => order(a.info.id) - order(b.info.id));
}

const ORDER: Platform[] = ['instagram', 'tiktok', 'facebook', 'youtube', 'maps', 'stay', 'x', 'pinterest', 'reddit', 'web'];
function order(id: Platform): number {
  const i = ORDER.indexOf(id);
  return i < 0 ? ORDER.length : i;
}

function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Lower case, accent-folded words, '#' and '@' dropped. */
function wordsOf(text: string | null | undefined): string[] {
  if (!text) return [];
  return fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function prefixHit(haystack: readonly string[], needle: string): boolean {
  return haystack.some((w) => w.startsWith(needle) || singular(w) === singular(needle));
}

export interface LinkSearchOptions {
  /** A link's collection name — "food" finds everything in "Food spots". */
  boardName?: (boardId: string | null) => string | null | undefined;
}

/**
 * The one link search — the Collections screens and the global search both
 * rank with it, so a link is found the same way everywhere.
 *
 * Every word typed must match something (AND, by prefix), so typing more
 * narrows. A word can hit, best first: the title, a tag, a tag the word
 * implies ("restaurant" → #food, see linkTags.ts), the collection's name, the
 * creator or site, the note, then the caption, platform and address. A "#tag"
 * word matches tags only. Pinned and newer win a tie.
 */
export function scoreLink(link: LinkLike, terms: readonly string[], opts: LinkSearchOptions = {}): number | null {
  const tags = (link.tags ?? '').split(' ').filter(Boolean);
  const fields = {
    title: wordsOf(link.title),
    board: wordsOf(opts.boardName?.(link.boardId)),
    who: wordsOf([link.author, link.siteName].filter(Boolean).join(' ')),
    note: wordsOf(link.note),
    rest: wordsOf([link.description, platformInfo(link.platform).label].filter(Boolean).join(' ')),
    url: fold(link.url),
  };
  let score = 0;
  for (const raw of terms) {
    const tagOnly = raw.startsWith('#');
    const term = fold(raw.replace(/^[#@]+/, ''));
    if (!term) continue;
    let best = 0;
    if (tags.includes(term)) best = 6;
    else if (prefixHit(tags, term)) best = 4;
    if (!tagOnly) {
      if (fields.title.some((w) => w.startsWith(term))) best = Math.max(best, 5);
      else if (fields.title.some((w) => singular(w) === singular(term))) best = Math.max(best, 5);
      if (linkTopicsOfWord(term).some((t) => tags.includes(t))) best = Math.max(best, 3);
      if (prefixHit(fields.board, term)) best = Math.max(best, 3);
      if (prefixHit(fields.who, term)) best = Math.max(best, 3);
      if (prefixHit(fields.note, term)) best = Math.max(best, 2);
      if (prefixHit(fields.rest, term)) best = Math.max(best, 1);
      if (best === 0 && term.length >= 3 && fields.url.includes(term)) best = 0.5;
    }
    if (best === 0) return null;
    score += best;
  }
  return score + (link.pinned ? 0.5 : 0);
}

export function searchLinks<T extends LinkLike>(links: readonly T[], query: string, opts: LinkSearchOptions = {}): T[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return sortLinks(links);
  const scored: { link: T; score: number }[] = [];
  for (const link of links) {
    const score = scoreLink(link, terms, opts);
    if (score != null) scored.push({ link, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || b.link.createdAt.getTime() - a.link.createdAt.getTime())
    .map((s) => s.link);
}

/** The link already saved at this address, if any — to warn before a duplicate. */
export function findDuplicate<T extends LinkLike>(links: readonly T[], url: string, exceptId?: string): T | null {
  const key = linkKey(url);
  return links.find((l) => l.id !== exceptId && linkKey(l.url) === key) ?? null;
}

export interface BoardProgress {
  total: number;
  done: number;
  /** Prices of links not yet done (wishlists). */
  stillToSpendMinor: number;
  /** Prices of links done. */
  spentMinor: number;
  /** How many links carry a price — so "LKR 0" is never shown as a total of nothing. */
  priced: number;
}

export function boardProgress(links: readonly LinkLike[]): BoardProgress {
  let done = 0;
  let still = 0;
  let spent = 0;
  let priced = 0;
  for (const link of links) {
    if (link.done) done += 1;
    if (link.priceMinor != null) {
      priced += 1;
      if (link.done) spent += link.priceMinor;
      else still += link.priceMinor;
    }
  }
  return { total: links.length, done, stillToSpendMinor: still, spentMinor: spent, priced };
}
