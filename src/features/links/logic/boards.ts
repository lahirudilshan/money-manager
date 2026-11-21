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

/*
 * Sub-collections: ONE level. "Travel" can hold "Ella" and "Japan"; "Ella"
 * cannot hold anything. Two levels is enough to sort a few hundred links and
 * shallow enough that nothing is ever lost three taps deep.
 */

export interface NestLike {
  id: string;
  parentId?: string | null;
}

/**
 * The parent a board is SHOWN under: its parent_id, when that names a live,
 * top-level board other than itself. Anything else — a deleted parent, a
 * chain synced from an older phone — reads as top level, so a board is never
 * hidden.
 */
export function parentOf<T extends NestLike>(board: T, boards: readonly T[]): T | null {
  if (!board.parentId || board.parentId === board.id) return null;
  const parent = boards.find((b) => b.id === board.parentId);
  if (!parent || (parent.parentId && boards.some((b) => b.id === parent.parentId && b.id !== parent.id))) return null;
  return parent;
}

export function isTopLevel<T extends NestLike>(board: T, boards: readonly T[]): boolean {
  return parentOf(board, boards) === null;
}

/** The sub-collections shown inside `id`. Empty for a sub-collection itself. */
export function childrenOf<T extends NestLike>(boards: readonly T[], id: string): T[] {
  return boards.filter((b) => b.id !== id && parentOf(b, boards)?.id === id);
}

/** Ids of a board and its sub-collections — "everything in Travel". */
export function familyIds<T extends NestLike>(boards: readonly T[], id: string): string[] {
  return [id, ...childrenOf(boards, id).map((b) => b.id)];
}

/**
 * The boards `boardId` may be put inside: top level ones, other than itself,
 * and none at all when it already holds sub-collections (that would make a
 * third level). `boardId` null = a board not made yet.
 */
export function parentChoices<T extends NestLike>(boards: readonly T[], boardId: string | null): T[] {
  if (boardId && childrenOf(boards, boardId).length > 0) return [];
  return boards.filter((b) => b.id !== boardId && isTopLevel(b, boards));
}

/** "Travel › Ella", or just the name at top level. */
export function boardPath<T extends NestLike & { name: string }>(board: T, boards: readonly T[]): string {
  const parent = parentOf(board, boards);
  return parent ? `${parent.name} › ${board.name}` : board.name;
}
