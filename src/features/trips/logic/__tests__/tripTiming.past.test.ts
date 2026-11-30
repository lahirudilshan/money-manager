import { describe, expect, it } from 'vitest';
import { tripTiming } from '~/features/trips/logic/trips';

describe('a trip that has ended', () => {
  const today = new Date(2026, 10, 30);
  const ended = (end: string) => tripTiming('2026-11-01', end, today).label;
  it('says how long ago it ended, never "This week"', () => {
    expect(ended('2026-11-29')).toBe('Yesterday');
    expect(ended('2026-11-26')).toBe('4 days ago');
    expect(ended('2026-11-21')).toBe('Last week');
    expect(ended('2026-11-09')).toBe('3 weeks ago');
  });
});
