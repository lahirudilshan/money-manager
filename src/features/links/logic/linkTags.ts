/**
 * Tags for a saved link, worked out on the phone from what the page says
 * about itself: its title, caption, site, the hashtags in a reel's caption,
 * the place a Maps link names, and the kind of collection it is saved to.
 *
 * Same reasoning as Documents' tags (see documents/logic/tags.ts): a tag is
 * there so a link is found later by a word the user never typed — "kottu"
 * under "food", "Ella" under "travel" — instantly and offline. The user sees
 * them as chips on the save sheet and can drop or add any.
 *
 * Search understands the dictionary too (`linkTopicsOfWord`), so typing
 * "restaurant" finds a link tagged "food" even when the word itself never
 * appeared — the same rule in the Collections search and the global search.
 */

import { serialiseTags, singular, tokenize } from '~/shared/lib/tags';
import { mapsPlaceName } from './linkUrl';

/** Topic → the words that imply it. Matched on whole (singularised) words. */
export const LINK_TOPICS: Record<string, readonly string[]> = {
  food: [
    'food', 'foodie', 'restaurant', 'eat', 'eating', 'eatery', 'dinner', 'lunch', 'breakfast', 'brunch', 'buffet',
    'kottu', 'biriyani', 'biryani', 'rice', 'curry', 'hopper', 'pizza', 'burger', 'sushi', 'ramen', 'noodle',
    'bbq', 'grill', 'seafood', 'crab', 'dessert', 'cake', 'icecream', 'bakery', 'streetfood', 'menu', 'tasty',
    'delicious', 'kitchen', 'dining',
  ],
  cafe: ['cafe', 'coffee', 'espresso', 'latte', 'tea', 'cafes', 'roastery', 'matcha'],
  recipe: ['recipe', 'cook', 'cooking', 'bake', 'baking', 'homemade', 'ingredient', 'howtocook'],
  travel: [
    'travel', 'trip', 'tour', 'tourism', 'visit', 'vacation', 'holiday', 'wanderlust', 'destination', 'itinerary',
    'explore', 'roadtrip', 'backpacking', 'sightseeing', 'travelgram', 'srilankatravel', 'visitsrilanka',
  ],
  stay: [
    'hotel', 'resort', 'villa', 'airbnb', 'bungalow', 'hostel', 'cabana', 'glamping', 'camping', 'campsite',
    'homestay', 'guesthouse', 'booking', 'staycation', 'lodge',
  ],
  beach: ['beach', 'sea', 'ocean', 'surf', 'surfing', 'snorkel', 'snorkeling', 'diving', 'bay', 'island', 'coast', 'sunset'],
  nature: [
    'hike', 'hiking', 'trek', 'trekking', 'trail', 'waterfall', 'falls', 'mountain', 'peak', 'forest', 'rainforest',
    'lake', 'river', 'safari', 'wildlife', 'elephant', 'leopard', 'park', 'viewpoint', 'nature', 'camping',
  ],
  heritage: ['temple', 'kovil', 'church', 'mosque', 'fort', 'ruins', 'ancient', 'heritage', 'museum', 'history', 'stupa', 'dagoba'],
  shopping: ['shop', 'shopping', 'store', 'buy', 'sale', 'deal', 'discount', 'mall', 'amazon', 'daraz', 'aliexpress', 'temu'],
  fashion: ['fashion', 'outfit', 'dress', 'saree', 'shirt', 'shoes', 'sneaker', 'style', 'ootd', 'wear', 'clothing', 'jewellery', 'jewelry'],
  beauty: ['beauty', 'makeup', 'skincare', 'skin', 'hair', 'salon', 'nail', 'perfume', 'cosmetic'],
  home: ['home', 'decor', 'interior', 'furniture', 'garden', 'gardening', 'diy', 'renovation', 'room', 'kitchen', 'plant'],
  tech: ['tech', 'phone', 'iphone', 'android', 'laptop', 'gadget', 'app', 'ai', 'software', 'coding', 'programming', 'unboxing', 'setup', 'pc'],
  fitness: ['fitness', 'workout', 'gym', 'exercise', 'yoga', 'running', 'training', 'diet', 'protein', 'cardio', 'stretch'],
  health: ['health', 'doctor', 'medical', 'clinic', 'hospital', 'wellness', 'sleep', 'mental', 'nutrition'],
  watch: ['movie', 'film', 'series', 'episode', 'trailer', 'netflix', 'anime', 'documentary'],
  music: ['music', 'song', 'album', 'concert', 'dj', 'playlist', 'band', 'lyrics', 'spotify'],
  learning: ['learn', 'tutorial', 'course', 'lesson', 'guide', 'howto', 'tips', 'explained', 'study', 'class'],
  money: ['money', 'finance', 'invest', 'investing', 'stock', 'crypto', 'saving', 'budget', 'bank', 'loan', 'tax'],
  kids: ['kids', 'kid', 'baby', 'toddler', 'parenting', 'family', 'children', 'toy'],
  car: ['car', 'cars', 'vehicle', 'bike', 'motorbike', 'suv', 'ev', 'detailing', 'mechanic'],
  event: ['event', 'festival', 'party', 'wedding', 'ticket', 'tickets', 'concert', 'exhibition', 'expo', 'fair'],
};

/** Sri Lankan places people save reels about, matched whole. Multi-word ones are hyphenated as tags. */
const PLACES: readonly string[] = [
  'colombo', 'kandy', 'galle', 'ella', 'nuwara eliya', 'sigiriya', 'dambulla', 'mirissa', 'unawatuna', 'hikkaduwa',
  'bentota', 'negombo', 'trincomalee', 'trinco', 'jaffna', 'anuradhapura', 'polonnaruwa', 'arugam bay', 'weligama',
  'tangalle', 'yala', 'udawalawe', 'haputale', 'bandarawela', 'kitulgala', 'knuckles', 'horton plains', 'adams peak',
  'pasikudah', 'kalpitiya', 'batticaloa', 'matara', 'hambantota', 'kurunegala', 'ratnapura', 'badulla', 'wilpattu',
  'minneriya', 'habarana', 'beruwala', 'kalutara', 'mount lavinia', 'dehiwala', 'nugegoda', 'kotte', 'rajagiriya',
  'battaramulla', 'maharagama', 'kaduwela', 'gampaha', 'kegalle', 'matale', 'hatton', 'nallathanniya', 'koggala',
  'ahangama', 'hiriketiya', 'dickwella', 'induruwa', 'ambalangoda', 'sri lanka', 'maldives', 'dubai', 'singapore',
  'bangkok', 'thailand', 'bali', 'india', 'japan', 'tokyo', 'kerala', 'goa',
];

/** Platform and social filler — never a tag. */
const STOPWORDS = new Set(
  (
    'a an and are as at be by for from has have in into is it its of on or that the this to was were will with ' +
    'my our your their his her me we you they i new old about also all any can etc get got just more most not ' +
    'only other some such than then there these those very what when where which who why how one two three first ' +
    'second best top must try now today here day week year time way thing things people want need make made ' +
    'reel reels video videos post posts watch follow followers like likes comment comments share shares save saved ' +
    'link bio tiktok instagram facebook youtube shorts fyp foryou foryoupage viral trending explorepage reelsinstagram ' +
    'instagood photooftheday views view official channel page www com http https html amp sri lanka srilanka lk ' +
    'pvt ltd'
  ).split(' '),
);

/** Hashtags in text, lower case without the '#'. "#ElaTrip" → "elatrip". */
export function hashtags(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|[^\p{L}\p{N}_&])#([\p{L}\p{N}_]{2,30})/gu)) {
    const tag = m[1].toLowerCase().replace(/_/g, '');
    if (tag.length >= 3 && !/^\d+$/.test(tag) && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** Places named in a piece of text, as tags ("Nuwara Eliya" → "nuwara-eliya"). */
export function placesIn(text: string | null | undefined): string[] {
  const words = tokenize(text);
  if (words.length === 0) return [];
  const joined = ` ${words.join(' ')} `;
  const squashed = words.join('');
  return PLACES.filter((p) => joined.includes(` ${p} `) || (p.includes(' ') && squashed.includes(p.replace(/ /g, '')))).map(
    (p) => p.replace(/ /g, '-'),
  );
}

/** The topics a set of words implies, in dictionary order. */
export function linkTopicsFor(words: readonly string[]): string[] {
  const set = new Set(words.flatMap((w) => [w, singular(w)]));
  return Object.entries(LINK_TOPICS)
    .filter(([topic, triggers]) => set.has(topic) || triggers.some((t) => set.has(t)))
    .map(([topic]) => topic);
}

/** The topics one typed search word stands for: "restaurants" → ["food"]. */
export function linkTopicsOfWord(word: string): string[] {
  const s = singular(word);
  return Object.entries(LINK_TOPICS)
    .filter(([, triggers]) => triggers.includes(s) || triggers.includes(word))
    .map(([topic]) => topic);
}

function isKeyword(word: string): boolean {
  if (word.length < 4) return false;
  if (/^\d+$/.test(word)) return false;
  if (/^\d/.test(word)) return false;
  return !STOPWORDS.has(word) && !STOPWORDS.has(singular(word));
}

/** A collection kind's own topic, so a link in "Food spots" is tagged food even with a bare caption. */
const KIND_TOPIC: Record<string, string> = {
  trip: 'travel',
  food: 'food',
  wishlist: 'shopping',
  watch: 'watch',
};

export interface LinkTagInput {
  title?: string | null;
  description?: string | null;
  url?: string | null;
  siteName?: string | null;
  /** The collection's kind (boards.ts), when the link is saved into one. */
  boardKind?: string | null;
  /** The collection's or trip's name — "Ella trip" says where. */
  boardName?: string | null;
}

/**
 * Suggest tags. Order: topics (the words people search by but did not
 * write), places, the caption's own hashtags, then a few title words.
 * Capped, deduplicated, lower case.
 */
export function generateLinkTags(input: LinkTagInput, max = 8): string[] {
  const { title, description, url, siteName, boardKind, boardName } = input;
  const mapsPlace = url ? mapsPlaceName(url) : null;
  const titleWords = tokenize(title);
  const descWords = tokenize(description);
  const tags = [...hashtags(title), ...hashtags(description)];
  const all = [...titleWords, ...descWords, ...tokenize(mapsPlace), ...tokenize(boardName), ...tags];

  const out: string[] = [];
  const add = (tag: string) => {
    if (tag && !out.includes(tag) && out.length < max) out.push(tag);
  };

  for (const topic of linkTopicsFor(all)) add(topic);
  if (boardKind && KIND_TOPIC[boardKind]) add(KIND_TOPIC[boardKind]);
  if (mapsPlace) add('place');
  const placeText = [title, description, mapsPlace, boardName, tags.join(' ')].filter(Boolean).join(' ');
  for (const place of placesIn(placeText)) add(place);

  // Hashtags are the creator's own tags — the best signal after topics.
  for (const tag of tags) if (isKeyword(tag) && !LINK_TOPICS[tag]) add(tag);

  // A couple of distinctive title words: the dish, the shop, the gadget.
  const site = tokenize(siteName);
  const titleKeys = titleWords.filter((w) => isKeyword(w) && !site.includes(w)).map(singular);
  [...new Set(titleKeys)]
    .sort((a, b) => b.length - a.length)
    .slice(0, 2)
    .forEach(add);

  return out;
}

/** Tags as stored on the row (space-separated), or null. */
export function linkTagsText(input: LinkTagInput): string | null {
  return serialiseTags(generateLinkTags(input));
}

/** The most used tags across links, for one-tap filter chips. */
export function topLinkTags(links: readonly { tags?: string | null }[], limit = 10, minCount = 1): string[] {
  const counts = new Map<string, number>();
  for (const link of links) {
    for (const tag of (link.tags ?? '').split(' ').filter(Boolean)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tag]) => tag);
}
