/**
 * Collections add-on: what a collection is FOR changes what it shows.
 *
 * A collection (a `link_boards` row — the table kept its first name) is a
 * named pile of links — "Ella ideas", "Gift ideas", "Recipes to try". Its KIND
 * decides the extras: a wishlist has prices and a total; every kind has its
 * own word for "done" ("Been there", "Bought", "Tried it"), because ticking a
 * place off is not the same act as ticking a recipe off. Dates, plans and maps
 * belong to the Trip planner add-on, which reads a collection's links.
 *
 * Pure: no React, no database.
 */

export type BoardKind = 'trip' | 'wishlist' | 'food' | 'watch' | 'ideas' | 'general';

export interface BoardKindInfo {
  id: BoardKind;
  label: string;
  /** One line for the kind picker. */
  hint: string;
  icon: string;
  /** Category-palette colour for a new board of this kind. */
  color: string;
  /** The verb for a ticked link, as a button and a filter. */
  doneLabel: string;
  /** Links that are not done yet, as a section heading. */
  todoLabel: string;
  /** Wishlist-only: a price on each link and a total. */
  hasPrices: boolean;
  placeholder: string;
}

export const BOARD_KINDS: readonly BoardKindInfo[] = [
  {
    id: 'trip',
    label: 'Travel',
    hint: 'Places, stays and reels to visit one day',
    icon: 'airplane-outline',
    color: '#0284C7',
    doneLabel: 'Been there',
    todoLabel: 'To visit',
    hasPrices: false,
    placeholder: 'Places in Ella',
  },
  {
    id: 'wishlist',
    label: 'Wishlist',
    hint: 'Things to buy, with prices and a total',
    icon: 'gift-outline',
    color: '#DB2777',
    doneLabel: 'Bought',
    todoLabel: 'Still to buy',
    hasPrices: true,
    placeholder: 'For the new house',
  },
  {
    id: 'food',
    label: 'Food',
    hint: 'Recipes and places to eat',
    icon: 'restaurant-outline',
    color: '#EA580C',
    doneLabel: 'Tried it',
    todoLabel: 'To try',
    hasPrices: false,
    placeholder: 'Recipes to try',
  },
  {
    id: 'watch',
    label: 'Watch & learn',
    hint: 'Videos, courses and articles for later',
    icon: 'play-circle-outline',
    color: '#4F46E5',
    doneLabel: 'Watched',
    todoLabel: 'For later',
    hasPrices: false,
    placeholder: 'Watch later',
  },
  {
    id: 'ideas',
    label: 'Ideas',
    hint: 'Home, DIY, gifts, anything to come back to',
    icon: 'bulb-outline',
    color: '#CA8A04',
    doneLabel: 'Done',
    todoLabel: 'Ideas',
    hasPrices: false,
    placeholder: 'Garden ideas',
  },
  {
    id: 'general',
    label: 'Other',
    hint: 'Any useful links',
    icon: 'bookmark-outline',
    color: '#0891B2',
    doneLabel: 'Done',
    todoLabel: 'Links',
    hasPrices: false,
    placeholder: 'Useful links',
  },
];

export function boardKind(id: string | null | undefined): BoardKindInfo {
  return BOARD_KINDS.find((k) => k.id === id) ?? BOARD_KINDS[BOARD_KINDS.length - 1];
}

const KIND_WORDS: readonly [BoardKind, RegExp][] = [
  [
    'trip',
    /\b(trip|travel|tour|holiday|vacation|visit|getaway|honeymoon|road ?trip|hike|hiking|camping|beach|weekend in|ella|kandy|galle|nuwara|sigiriya|mirissa|jaffna|trinco|arugam|yala|maldives|thailand|japan|dubai|india|singapore|bali|europe)\b/i,
  ],
  ['wishlist', /\b(wish|wishlist|buy|shopping|gift|gifts|to get|want|cart|deals?)\b/i],
  ['food', /\b(food|recipe|recipes|cook|cooking|bake|baking|restaurant|restaurants|cafe|cafes|eat|eats|dinner|lunch|breakfast|dessert)\b/i],
  ['watch', /\b(watch|learn|learning|course|courses|tutorial|tutorials|study|read later|articles?|videos?|podcasts?|movies?)\b/i],
  ['ideas', /\b(ideas?|inspo|inspiration|diy|home|decor|garden|design|room)\b/i],
];

/** The kind a board's name suggests; null when it suggests none. */
export function suggestKind(name: string): BoardKind | null {
  for (const [kind, pattern] of KIND_WORDS) if (pattern.test(name)) return kind;
  return null;
}

export interface BoardLike {
  id: string;
  pinned: boolean;
  updatedAt: Date;
}

/** Home order: pinned first, then the most recently touched. */
export function sortBoards<T extends BoardLike>(boards: readonly T[]): T[] {
  return [...boards].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.getTime() - a.updatedAt.getTime();
  });
}
