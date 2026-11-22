import { describe, expect, it } from 'vitest';
import { inferCategoryHint } from '../smsCategoryHints';

describe('a fuel station named "mart"', () => {
  it('is fuel, not groceries', () => {
    expect(inferCategoryHint('J M S FUEL MART MAKOLA')).toBe('fuel');
    expect(inferCategoryHint('TEST FUEL STATION')).toBe('fuel');
  });

  it('a plain mart is still groceries', () => {
    expect(inferCategoryHint('CITY MART KANDY')).toBe('groceries');
  });
});
