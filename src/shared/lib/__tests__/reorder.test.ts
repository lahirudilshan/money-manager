import { describe, expect, it } from 'vitest';
import { mergeSubsetOrder, moveItem, moveSlot, orderFromSlots } from '~/shared/lib/reorder';

const IDS = ['a', 'b', 'c', 'd'];

describe('moveItem', () => {
  it('moves an item down', () => {
    expect(moveItem(IDS, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('moves an item up', () => {
    expect(moveItem(IDS, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('is a no-op when the indexes match', () => {
    expect(moveItem(IDS, 2, 2)).toEqual(IDS);
  });

  // The input is a render array; mutating it desynchronises state from what
  // was drawn.
  it('does not mutate the input', () => {
    const input = [...IDS];
    moveItem(input, 0, 3);
    expect(input).toEqual(IDS);
  });

  it('ignores an out-of-range index', () => {
    expect(moveItem(IDS, 0, 99)).toEqual(IDS);
    expect(moveItem(IDS, -1, 0)).toEqual(IDS);
  });
});

describe('moveSlot', () => {
  const slots = { a: 0, b: 1, c: 2, d: 3 };
  it('moves down, pulling the passed ones up', () => {
    expect(orderFromSlots(moveSlot(slots, 'a', 2))).toEqual(['b', 'c', 'a', 'd']);
  });
  it('moves up, pushing the passed ones down', () => {
    expect(orderFromSlots(moveSlot(slots, 'd', 1))).toEqual(['a', 'd', 'b', 'c']);
  });
  it('is a no-op for the same slot or an unknown id', () => {
    expect(moveSlot(slots, 'b', 1)).toBe(slots);
    expect(moveSlot(slots, 'zz', 1)).toBe(slots);
  });
  it('drifts nowhere after a drag out and back', () => {
    let s: Record<string, number> = slots;
    for (const t of [1, 2, 3, 2, 1, 0]) s = moveSlot(s, 'a', t);
    expect(s).toEqual(slots);
  });
});

describe('mergeSubsetOrder', () => {
  it('reorders the visible items around hidden ones that stay put', () => {
    expect(mergeSubsetOrder(['a', 'x', 'b', 'c', 'y'], ['c', 'a', 'b'])).toEqual(['c', 'x', 'a', 'b', 'y']);
  });
  it('ignores ids the full list does not know', () => {
    expect(mergeSubsetOrder(['a', 'b'], ['b', 'zz', 'a'])).toEqual(['b', 'a']);
  });
});
