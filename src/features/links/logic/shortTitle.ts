/**
 * Collections: a saved link's title is a LABEL, not the caption.
 *
 * Pages hand over whole captions as their title — "Best kottu in Colombo!! 🔥
 * You have to try this place #food #srilanka" — which wrap to four lines in a
 * list. A label of four words or fewer ("Best kottu in Colombo") is what
 * someone scans for; the full caption still travels as the description.
 *
 * Pure: no React, no database.
 */

export const TITLE_MAX_WORDS = 4;
/**
 * The fewest words a shortened title aims for. One or two words ("Wow",
 * "Day 1") say nothing a person can scan for, so a short first clause borrows
 * words from the next one until it reaches this — when the source has them.
 */
export const TITLE_MIN_WORDS = 3;

/** Words a short title should not end on — "Places to visit in" reads cut off. */
const TRAILING = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by',
  'is', 'are', 'my', 'your', 'our', 'this', 'that', '&', '+', '-', '|', 'vs',
]);

/** Leading filler a caption opens with before saying what it is. */
const LEADING = /^(?:(?:pov|new|omg|wow|ok|okay|so|hey|guys|check (?:this|it) out|you (?:have|need) to (?:try|see|visit))\b[\s:,!.-]*)+/i;

/**
 * Platform wrappers around the real caption: Instagram's
 * `Name on Instagram: "caption"`, TikTok's `TikTok · Name`, and the like.
 */
const PLATFORM_PREFIX = /^(?:[^:]{0,80}?\s+on\s+(?:instagram|tiktok|facebook|threads|x|twitter|pinterest)\s*:\s*|(?:tiktok|instagram|facebook|youtube)\s*[·•|-]\s*)/i;

/** "How to fix a leaking tap" → "Fix a leaking tap": the verb is the label. */
const HOW_TO = /^how\s+to\s+(?=\S+\s+\S+)/i;

/** Articles carry no meaning in a label, so they go before words are counted. */
const ARTICLES = /(?<=\S)\s+(?:a|an|the)(?=\s+\S)/gi;

/** Emoji and pictographs, without touching letters of any script. */
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function clean(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(^|\s)@[\p{L}\p{N}_.]+/gu, ' ')
    .replace(EMOJI, ' ')
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/["“”«»]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalise(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/**
 * The first idea of a title, at most `max` words. A title already that short
 * comes back only tidied. Never empty when the input had words.
 */
export function shortTitle(title: string | null | undefined, max = TITLE_MAX_WORDS): string {
  const raw = (title ?? '').trim();
  if (!raw) return '';
  let t = clean(raw.replace(PLATFORM_PREFIX, ''));
  if (!t) return raw.split(/\s+/).slice(0, max).join(' ');

  // Site furniture after a separator: "Kottu recipe | BBC Good Food".
  const parts = t.split(/\s+[|·•—–]\s+|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1 && wordCount(parts[0]) >= 1) t = parts[0];

  t = t.replace(LEADING, '').trim() || t;
  t = t.replace(HOW_TO, '');

  // The first sentence or clause: "Best kottu in Colombo!! You have to…" —
  // topped up from the clauses after it when it is too short to mean much
  // ("Wow. Sunrise at Little Adams Peak" → "Sunrise at Little Adams", not
  // "Wow"). Words are borrowed whole and in order, never reshuffled.
  const clauses = t
    .split(/[.!?…\n]+|:\s|;\s|,\s(?=\S+\s+\S+\s+\S+)/)
    .map((c) => c.replace(/[,;:]+$/, '').trim())
    .filter(Boolean);
  if (clauses.length > 0) {
    let joined = clauses[0];
    for (let i = 1; i < clauses.length && wordCount(joined) < Math.min(TITLE_MIN_WORDS, max); i += 1) {
      joined = `${joined} ${clauses[i]}`;
    }
    t = joined;
  }

  // Too long: shed articles before cutting, so the words that stay are the
  // ones that mean something ("Fix leaking kitchen tap", not "Fix a leaking").
  if (wordCount(t) > max) t = t.replace(ARTICLES, '');

  let words = t.split(/\s+/).filter(Boolean);
  if (words.length > max) words = words.slice(0, max);
  while (words.length > 1 && TRAILING.has(words[words.length - 1].toLowerCase().replace(/[^\p{L}&+|-]/gu, ''))) {
    words.pop();
  }
  const out = words.join(' ').replace(/[\s,;:–—-]+$/, '').trim();
  return capitalise(out || words[0] || raw.split(/\s+/)[0]);
}
