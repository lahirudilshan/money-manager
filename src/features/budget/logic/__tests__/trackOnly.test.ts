import { describe, expect, it } from 'vitest';
import { budgetAttention } from '~/features/budget/logic/budgetAttention';
import { categoryHint, trackOnlySuggestion, trackOnlyVotes } from '~/features/budget/logic/trackOnly';

const crowd = new Set(['bank_charge']);
const clock = { running: true, daysLeft: 20, elapsedPct: 35 };

describe('track only', () => {
  it('reads the kind of spending from the name or most lines', () => {
    expect(categoryHint('Bank & fees', ['Bank charges'])).toBe('bank_charge');
    expect(categoryHint('Misc', ['Bank charges', 'Stamp duty'])).toBe('bank_charge');
    expect(categoryHint('Lifestyle', ['Gifts', 'Hobbies'])).toBeNull();
  });

  it('asks only once, and only with spending to show', () => {
    const base = { hint: 'bank_charge' as const, budgetMinor: 0, spentMinor: 500, crowdHints: crowd };
    expect(trackOnlySuggestion({ ...base, trackOnly: null })).toBe('crowd');
    expect(trackOnlySuggestion({ ...base, trackOnly: false })).toBeNull();
    expect(trackOnlySuggestion({ ...base, trackOnly: null, spentMinor: 0 })).toBeNull();
    expect(trackOnlySuggestion({ ...base, hint: null, trackOnly: null })).toBe('unbudgeted');
    expect(trackOnlySuggestion({ ...base, hint: null, trackOnly: null, budgetMinor: 1000 })).toBeNull();
  });

  it('votes by kind only; "budget it" wins a disagreement', () => {
    expect(
      trackOnlyVotes([
        { trackOnly: true, hint: 'bank_charge' },
        { trackOnly: false, hint: 'bank_charge' },
        { trackOnly: true, hint: 'atm' },
        { trackOnly: null, hint: 'fuel' },
      ]),
    ).toEqual([
      { hint: 'bank_charge', trackOnly: false },
      { hint: 'atm', trackOnly: true },
    ]);
  });

  it('Needs you asks instead of shouting "over", and ignores track-only', () => {
    const fees = { id: 'fees', name: 'Bank & fees', icon: 'x', budgetMinor: 0, spentMinor: 900, lines: [], hint: 'bank_charge' as const };
    const asked = budgetAttention({ dueLines: [], clock, crowdHints: crowd, categories: [{ ...fees, trackOnly: null }] });
    expect(asked.map((a) => a.kind)).toEqual(['track']);
    const tracked = budgetAttention({ dueLines: [], clock, crowdHints: crowd, categories: [{ ...fees, trackOnly: true }] });
    expect(tracked).toEqual([]);
    const budgeted = budgetAttention({ dueLines: [], clock, crowdHints: crowd, categories: [{ ...fees, trackOnly: false }] });
    expect(budgeted.map((a) => a.kind)).toEqual(['over']);
  });
});
