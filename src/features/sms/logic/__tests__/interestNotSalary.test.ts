import { describe, expect, it } from 'vitest';
import { parseSms } from '../smsParser';
import { reconcileSms } from '../smsReconcile';
import { proposalKeyFor } from '../hintCatalog';

const USD = 'Your A/C No: ********7427 is credited with USD6.47 on 27 NOV 2026 ref: Interest Capitalise. Your bal is USD8,419.14. If unauthorized call 0112350035.';
const line = (id: string, name: string, plannedMinor = 0) =>
  ({ id, name, type: 'income', categoryId: 'inc', plannedMinor, frequency: 'monthly' }) as never;
const board = (lines: unknown[]) =>
  ({ categories: [{ id: 'inc', name: 'Income', cardId: null }], subcategories: lines, cards: [] }) as never;
const parsed = () => parseSms(USD)!;

describe('bank interest is never filed as salary', () => {
  it('with only a Salary line, the draft asks and proposes Interest / dividends', () => {
    const draft = reconcileSms(parsed(), board([line('sal', 'Salary', 75_000_000)]), 'd1');
    expect(draft.subcategoryId).toBe('');
    expect(draft.confidence).toBe('unknown');
    expect(proposalKeyFor(draft)).toBe('interest');
  });

  it('a learned rule pointing interest at Salary is ignored', () => {
    const rules = [{ pattern: 'interest capitalise', subcategoryId: 'sal', hint: 'income', source: 'learned' }] as never;
    const draft = reconcileSms(parsed(), board([line('sal', 'Salary'), line('int', 'Interest / dividends')]), 'd1', rules);
    expect(draft.subcategoryId).toBe('int');
  });

  it('goes to the interest line when there is one', () => {
    const draft = reconcileSms(parsed(), board([line('sal', 'Salary'), line('int', 'FD interest')]), 'd1');
    expect([draft.subcategoryId, draft.confidence]).toEqual(['int', 'likely']);
  });
});
