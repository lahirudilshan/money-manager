import { describe, expect, it } from 'vitest';
import type { GapExplanation } from '../bankReconcile';
import { repeatingGaps } from '../repeatingGaps';

const gap = (gapMinor: number, to: Date, messages = 0): GapExplanation =>
  ({
    gap: { from: new Date(to.getTime() - 86_400_000), to, gapMinor, bankFromMinor: 0, bankToMinor: 0, bankDeltaMinor: 0, recordedDeltaMinor: 0, note: null, recorded: [] },
    messages: Array.from({ length: messages }, () => ({}) as never),
  }) as GapExplanation;

describe('repeatingGaps', () => {
  it('the same unexplained charge in different months is a pattern', () => {
    const out = repeatingGaps([gap(-2500, new Date(2026, 9, 24)), gap(-2500, new Date(2026, 10, 29)), gap(-1220400, new Date(2026, 10, 29))]);
    expect(out).toHaveLength(1);
    expect(out[0]!.amountMinor).toBe(-2500);
    expect(out[0]!.gaps).toHaveLength(2);
  });
  it('twice in one month, or explained by a message, is not', () => {
    expect(repeatingGaps([gap(-2500, new Date(2026, 10, 2)), gap(-2500, new Date(2026, 10, 20))])).toEqual([]);
    expect(repeatingGaps([gap(-2500, new Date(2026, 9, 2), 1), gap(-2500, new Date(2026, 10, 2), 1)])).toEqual([]);
  });
});
