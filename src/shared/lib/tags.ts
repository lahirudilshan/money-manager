/**
 * Tag text helpers shared by every add-on that tags things (Documents,
 * Collections, health records): tags are stored space-separated and lower
 * case, so a multi-word tag is hyphenated ("road-trip").
 */

/** Lower case words, letters and digits only. */
export function tokenize(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * A crude singular, enough for a dictionary match: "receipts" → "receipt",
 * "policies" → "policy". Short words are left alone ("gas", "bus").
 */
export function singular(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ses')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Normalise free-typed tags: "Car, Insurance  2026" → ["car", "insurance", "2026"]. */
export function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const piece of raw.split(/[,\s]+/)) {
    const tag = piece
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/[^\p{L}\p{N}-]+/gu, '');
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** The stored form: space-separated, or null when there are none. */
export function serialiseTags(tags: readonly string[]): string | null {
  const clean = parseTags(tags.join(' '));
  return clean.length > 0 ? clean.join(' ') : null;
}
