import { describe, expect, it } from 'vitest';
import { boardPath, childrenOf, familyIds, parentChoices, parentOf } from '../boards';

const b = (id: string, parentId: string | null = null) => ({ id, name: id.toUpperCase(), parentId });

describe('sub-collections', () => {
  const boards = [b('travel'), b('ella', 'travel'), b('japan', 'travel'), b('food'), b('orphan', 'gone')];

  it('finds children and parents', () => {
    expect(childrenOf(boards, 'travel').map((x) => x.id)).toEqual(['ella', 'japan']);
    expect(parentOf(boards[1], boards)?.id).toBe('travel');
    expect(familyIds(boards, 'travel')).toEqual(['travel', 'ella', 'japan']);
  });

  it('reads a missing parent as top level', () => {
    expect(parentOf(boards[4], boards)).toBeNull();
    expect(childrenOf(boards, 'gone')).toEqual([]);
  });

  it('never goes deeper than two levels', () => {
    const deep = [...boards, b('kandy', 'ella')];
    // 'ella' is a child, so 'kandy' under it reads as top level.
    expect(parentOf(deep[5], deep)).toBeNull();
    // A parent with children cannot be nested; children are not offered as parents.
    expect(parentChoices(boards, 'travel')).toEqual([]);
    expect(parentChoices(boards, 'food').map((x) => x.id)).toEqual(['travel', 'orphan']);
    expect(parentChoices(boards, null).map((x) => x.id)).toEqual(['travel', 'food', 'orphan']);
  });

  it('names the path', () => {
    expect(boardPath(boards[1], boards)).toBe('TRAVEL › ELLA');
    expect(boardPath(boards[3], boards)).toBe('FOOD');
  });
});
