import { describe, expect, it } from 'vitest';
import { needsYou, type LegInput } from '../needsYou';

const leg = (over: Partial<LegInput>): LegInput => ({
  cardId: 'c', leg: null, name: 'Online', currency: 'LKR', balanceSet: true, waiting: 0,
  check: { bankMinor: 0, appMinor: 0, gapMinor: 0, at: new Date() }, ...over,
});
const gap = (g: number) => ({ bankMinor: g, appMinor: 0, gapMinor: g, at: new Date() });

describe('needsYou', () => {
  it('nothing when every account matches the bank', () => {
    expect(needsYou([leg({}), leg({ check: gap(50) }), leg({ check: null })])).toEqual([]);
  });
  it('nothing when Smart Detect already holds the difference', () => {
    expect(needsYou([leg({ check: gap(-5000), waiting: 2, waitingMinor: -5000 })])).toEqual([]);
  });
  it('only the part no waiting message explains', () => {
    const [n] = needsYou([leg({ check: gap(-8000), waiting: 1, waitingMinor: -5000 })]);
    expect(n!.gapMinor).toBe(-3000);
    expect(n!.action).toBe('find');
  });
  it('a balance never set, then find', () => {
    expect(needsYou([leg({ check: gap(5000), balanceSet: false })])[0]!.action).toBe('set-balance');
    expect(needsYou([leg({ check: gap(-5000) })])[0]!.action).toBe('find');
  });
  it('biggest gap first', () => {
    const out = needsYou([leg({ cardId: 'a', check: gap(1000) }), leg({ cardId: 'b', check: gap(-90000) })]);
    expect(out.map((n) => n.cardId)).toEqual(['b', 'a']);
  });
});
