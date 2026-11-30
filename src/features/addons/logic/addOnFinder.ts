/**
 * "What do you need?" → which add-ons help, worked out on the phone.
 *
 * People don't know an add-on's name before they've met it, so a name search
 * answers "no matches" to the words they actually use: "I drive a bike to work",
 * "my mum takes pills", "my friend owes me 5000". Each add-on has the everyday
 * words it is wanted for; a sentence is scored against all of them, so one
 * sentence can suggest several ("I drive and lend money to friends").
 *
 * Offline and instant on purpose: it covers nearly every request, costs no AI
 * read, and sends nothing anywhere. AI (addOnAi.ts) is only the fallback for a
 * sentence these words miss.
 */

import { MINI_APPS, type MiniApp, type MiniAppId } from '~/shared/lib/miniApps';

/**
 * Everyday words per add-on. Single words match a whole word (with simple
 * plural/-ing endings); entries with a space match as a phrase.
 * Weight 2 = says the add-on outright, 1 = a hint.
 */
const NEEDS: Record<MiniAppId, { strong: string[]; weak: string[] }> = {
  fuel: {
    strong: ['fuel', 'petrol', 'diesel', 'mileage', 'fill up', 'fillup', 'km per litre', 'kmpl', 'odometer', 'oil change', 'tyre', 'tire', 'garage', 'vehicle'],
    weak: ['car', 'bike', 'motorbike', 'scooter', 'van', 'lorry', 'truck', 'tuk', 'thel', 'drive', 'service', 'maintenance', 'engine', 'litre', 'liter', 'km', 'battery', 'brake', 'mechanic'],
  },
  buddyloans: {
    strong: ['lend', 'lent', 'owe', 'owes', 'owed', 'borrow', 'borrowed', 'pay me back', 'paid back', 'iou', 'debt', 'naya'],
    weak: ['friend', 'family', 'brother', 'sister', 'cousin', 'colleague', 'loan', 'give back', 'return'],
  },
  trackers: {
    strong: ['cylinder', 'gas', 'refill', 'how long', 'run out', 'replace', 'replaced', 'water filter', 'water bottle', 'litro', 'laugfs'],
    weak: ['filter', 'bottle', 'bulb', 'toner', 'cartridge', 'diaper', 'nappy', 'soap', 'rice', 'last', 'next one', 'usage'],
  },
  documents: {
    strong: ['document', 'pdf', 'passport', 'nic', 'licence', 'license', 'certificate', 'warranty', 'deed', 'insurance', 'policy', 'contract', 'scan'],
    weak: ['file', 'paper', 'receipt', 'bill copy', 'id card', 'birth certificate', 'folder', 'keep safe', 'store'],
  },
  links: {
    strong: ['reel', 'reels', 'instagram', 'tiktok', 'youtube', 'facebook post', 'link', 'bookmark', 'wishlist', 'recipe', 'save post'],
    weak: ['post', 'video', 'idea', 'ideas', 'inspiration', 'restaurant', 'cafe', 'place to visit', 'shop', 'buy later', 'collection'],
  },
  trips: {
    strong: ['trip', 'gaman', 'holiday', 'vacation', 'travel', 'itinerary', 'tour', 'journey', 'road trip'],
    weak: ['hotel', 'visit', 'ella', 'kandy', 'galle', 'nuwara eliya', 'beach', 'packing', 'checklist', 'map', 'directions', 'weekend'],
  },
  health: {
    strong: ['medicine', 'beheth', 'behet', 'medication', 'pill', 'tablet', 'dose', 'doctor', 'prescription', 'lab report', 'blood test', 'sugar', 'cholesterol', 'pressure', 'clinic', 'hospital'],
    weak: ['health', 'sick', 'mum', 'mom', 'dad', 'father', 'mother', 'grandma', 'grandpa', 'parent', 'kid', 'child', 'weight', 'reading', 'report', 'diabetes', 'bp', 'channel', 'checkup'],
  },
  reminders: {
    strong: ['remind', 'reminder', 'reminders', 'alarm', 'alarms', 'forget', 'forgot', 'dont forget', 'wake me', 'nag me', 'every hour', 'every day at'],
    weak: ['remember', 'appointment', 'meeting', 'deadline', 'pick up', 'call', 'water', 'snooze', 'notify', 'alert', 'todo', 'to do', 'schedule', 'on time'],
  },
  cycle: {
    strong: ['period', 'periods', 'cycle', 'menstrual', 'ovulation', 'fertile', 'pregnant', 'pregnancy', 'conceive', 'baby'],
    weak: ['wife', 'girlfriend', 'partner', 'cramps', 'pms', 'late', 'trying', 'best days'],
  },
};

/** Ready-made sentences for the empty state — one tap shows what it finds. */
export const NEED_EXAMPLES: readonly string[] = [
  'I drive a car to work',
  'My friend owes me money',
  'Mum takes daily medicine',
  'Planning a trip to Ella',
  'When will the gas run out?',
  'Keep my passport and warranties',
  'I always forget to call mum',
];

export interface AddOnMatch {
  app: MiniApp;
  score: number;
  /** The user's own words that matched, for the "why" line. */
  hits: string[];
}

/** Lowercase, punctuation to spaces, single-spaced, padded for phrase search. */
function normalise(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

/** Strip the endings that keep "pills", "driving", "filters" from matching. */
function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  // "drive"/"driving" and "tyre"/"tyres" meet at the same stem.
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** Edit distance, capped: anything past `max` returns max + 1. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** One slip allowed in words of 5+ letters ("petral", "medicin", "remider"). */
function typoOf(word: string, term: string): boolean {
  return word.length >= 5 && term.length >= 5 && within(word, term, 1);
}

/**
 * Add-ons for a sentence, best first.
 *
 * Forgiving the way a person types: word endings, one-letter typos, and the
 * word still being typed ("medi" already finds Health). A short query (one
 * word, the old search) also matches name and description, so typing "usage"
 * or "collections" still finds the add-on by name.
 */
export function findAddOns(need: string): AddOnMatch[] {
  const text = normalise(need);
  if (!text.trim()) return [];
  const words = text.trim().split(' ');
  const stems = new Set(words.map(stem));
  const raw = need.trim().toLowerCase();
  // The last word is still being typed unless a space or full stop follows it.
  const typing = /[a-z0-9]$/i.test(need) ? words[words.length - 1] : '';

  const allTerms = (id: MiniAppId) => [...NEEDS[id].strong, ...NEEDS[id].weak];
  const exact = (term: string) => (term.includes(' ') ? text.includes(` ${term} `) : stems.has(stem(term)));
  // A finished word ("car") never also counts as the start of another ("cartridge").
  const typingIsWord = !!typing && MINI_APPS.some((a) => allTerms(a.id).some((t) => !t.includes(' ') && stem(t) === stem(typing)));

  const matches: AddOnMatch[] = [];
  for (const app of MINI_APPS) {
    const hits: string[] = [];
    let score = 0;
    const consider = (term: string, weight: number) => {
      if (hits.includes(term)) return;
      let w = 0;
      if (exact(term)) w = weight;
      else if (!term.includes(' ') && words.some((word) => typoOf(word, term))) w = weight;
      else if (typing.length >= 3 && !typingIsWord && term.startsWith(typing)) w = 1;
      if (w > 0) {
        hits.push(term);
        score += w;
      }
    };
    NEEDS[app.id].strong.forEach((t) => consider(t, 2));
    NEEDS[app.id].weak.forEach((t) => consider(t, 1));

    // The name / description search the sheet always had.
    if (raw.length >= 3 && (app.name.toLowerCase().includes(raw) || app.description.toLowerCase().includes(raw))) {
      score += 2;
      if (hits.length === 0) hits.push(raw);
    }
    if (score > 0) matches.push({ app, score, hits });
  }

  // Stable: equal scores keep registry order.
  return matches
    .map((m, i) => ({ m, i }))
    .sort((a, b) => b.m.score - a.m.score || a.i - b.i)
    .map(({ m }) => m);
}

/**
 * Worth an automatic AI read: a real sentence (or non-Latin script, which the
 * word lists cannot read at all) that the on-device words missed.
 */
export function worthAskingAi(need: string, localCount: number): boolean {
  if (localCount > 0) return false;
  const t = need.trim();
  if (/[^\u0000-\u024f]/.test(t)) return t.length >= 2;
  return t.split(/\s+/).length >= 3 && t.length >= 10;
}

/** "Because you said “petrol” and “service”." */
export function whyLine(hits: readonly string[]): string {
  const quoted = hits.slice(0, 3).map((h) => `“${h}”`);
  if (quoted.length === 0) return '';
  const list = quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
  return `You said ${list}`;
}
