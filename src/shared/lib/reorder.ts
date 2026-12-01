/**
 * The arithmetic behind drag-to-reorder, kept out of the gesture so it can be
 * tested without a touch. `DragGrid` is the only drag gesture in the app; this
 * is the only reorder maths.
 */

/**
 * Move one id from `from` to `to`, returning the new arrangement.
 *
 * Pure and non-mutating — the caller's array is a render input, and splicing it
 * in place is how a list ends up disagreeing with what was drawn.
 */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  'worklet';
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * Move `id` to `target` in a slot map (id → position), shifting everything
 * between its old and new slot by one — the way iPhone icons make room.
 *
 * This is the whole of drag-to-reorder for `DragGrid`, which every grid AND
 * list in the app uses: the map is updated live as the finger crosses slots,
 * and the final map is read back as the new order (`orderFromSlots`).
 */
export function moveSlot(
  slots: Readonly<Record<string, number>>,
  id: string,
  target: number,
): Record<string, number> {
  'worklet';
  const from = slots[id];
  if (from === undefined || from === target) return slots as Record<string, number>;
  const next: Record<string, number> = {};
  for (const key of Object.keys(slots)) {
    const p = slots[key];
    if (key === id) next[key] = target;
    else if (from < target && p > from && p <= target) next[key] = p - 1;
    else if (from > target && p >= target && p < from) next[key] = p + 1;
    else next[key] = p;
  }
  return next;
}

/** The ids of a slot map, in slot order. */
export function orderFromSlots(slots: Readonly<Record<string, number>>): string[] {
  'worklet';
  const ordered: string[] = [];
  for (const key of Object.keys(slots)) ordered[slots[key]] = key;
  return ordered.filter(Boolean);
}

/**
 * Apply a new order of a VISIBLE SUBSET back onto the full list.
 *
 * A picker that hides some items (a category with no lines, an income
 * category on a spend screen) can only rearrange what it shows. The hidden
 * items keep their exact positions; the slots the visible ones occupied are
 * refilled in the new order. Ids in `subsetOrdered` that the full list does
 * not know are ignored.
 */
export function mergeSubsetOrder(fullIds: readonly string[], subsetOrdered: readonly string[]): string[] {
  const known = new Set(fullIds);
  const queue = subsetOrdered.filter((id) => known.has(id));
  const moving = new Set(queue);
  let next = 0;
  return fullIds.map((id) => (moving.has(id) ? queue[next++] : id));
}
