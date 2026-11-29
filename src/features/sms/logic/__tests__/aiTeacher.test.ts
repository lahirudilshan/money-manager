import { describe, expect, it } from 'vitest';
import {
  formatPrompt,
  merchantLessonCandidates,
  readFormatAnswer,
  readMerchantAnswer,
  rememberAsked,
  readAsked,
  ASKED_MEMORY,
  type DraftLike,
} from '../aiTeacher';
import type { MerchantRule } from '../merchantRules';

const draft = (merchant: string, kind: DraftLike['parsed']['kind'] = 'purchase', hint: DraftLike['hint'] = null): DraftLike => ({
  parsed: { merchant, kind, direction: 'debit' },
  hint,
});

const rule = (pattern: string, source: MerchantRule['source'] = 'seed'): MerchantRule => ({
  id: pattern,
  pattern,
  subcategoryId: null,
  hint: 'groceries',
  source,
  hitCount: 0,
  updatedAt: 0,
});

describe('merchantLessonCandidates', () => {
  it('asks only about shops nothing offline recognises', () => {
    const out = merchantLessonCandidates(
      [
        draft('GREEN LEAF CAFE'),
        draft('KEELLS SUPER KANDY'), // a rule already covers it
        draft('NAWALOKA', 'purchase', 'health'), // already hinted
        draft('KAMAL PERERA', 'transfer_out'), // a person, never sent
        draft('CEFTS Outward Transfer', 'other'), // a mechanism label
        draft('GREEN LEAF CAFE'), // duplicate
      ],
      [rule('keells')],
      new Set(),
    );
    expect(out.map((c) => c.name)).toEqual(['GREEN LEAF CAFE']);
  });

  it('never asks the same merchant twice', () => {
    expect(merchantLessonCandidates([draft('GREEN LEAF CAFE')], [], new Set(['green leaf cafe']))).toEqual([]);
  });

  it('strips terminal numbers before sending a name', () => {
    expect(merchantLessonCandidates([draft('ABC STORES 00231')], [], new Set())[0].name).toBe('ABC STORES');
  });
});

describe('readMerchantAnswer', () => {
  const asked = [{ key: 'green leaf cafe' }, { key: 'xyz holdings' }];

  it('keeps confident, valid hints only', () => {
    expect(
      readMerchantAnswer(
        {
          merchants: [
            { index: 0, hint: 'dining', confidence: 0.9 },
            { index: 1, hint: 'groceries', confidence: 0.4 },
          ],
        },
        asked,
      ),
    ).toEqual([{ pattern: 'green leaf cafe', hint: 'dining' }]);
  });

  it('ignores unknown hints, bad indexes and junk', () => {
    expect(readMerchantAnswer({ merchants: [{ index: 0, hint: 'unknown', confidence: 1 }] }, asked)).toEqual([]);
    expect(readMerchantAnswer({ merchants: [{ index: 7, hint: 'dining', confidence: 1 }] }, asked)).toEqual([]);
    expect(readMerchantAnswer({ merchants: [{ index: 0, hint: 'casino', confidence: 1 }] }, asked)).toEqual([]);
    expect(readMerchantAnswer('nonsense', asked)).toEqual([]);
  });
});

describe('formatPrompt', () => {
  it('sends no digit at all', () => {
    const prompt = formatPrompt(['Rs 1,250.00 debited from A/C XXXX4150 on 24/07/26. Bal 30,000.00']);
    expect(prompt.replace(/<n\d+>/g, '').replace(/^\[\d+\]/gm, '')).not.toMatch(/\d/);
  });
});

describe('readFormatAnswer', () => {
  it('reads transactions and drops non-transactions and invalid kinds', () => {
    const out = readFormatAnswer(
      {
        messages: [
          { index: 0, isTransaction: true, direction: 'debit', kind: 'purchase', currency: 'lkr', amount: '<n1>' },
          { index: 1, isTransaction: false },
          { index: 2, isTransaction: true, direction: 'sideways', kind: 'purchase', amount: '<n1>' },
        ],
      },
      3,
    );
    expect(out[0]).toMatchObject({ direction: 'debit', kind: 'purchase', currency: 'LKR', amount: '<n1>' });
    expect(out[1]).toBeNull();
    expect(out[2]).toBeNull();
  });
});

describe('asked memory', () => {
  it('is bounded and de-duplicated', () => {
    const many = Array.from({ length: ASKED_MEMORY + 50 }, (_, i) => `k${i}`);
    const stored = readAsked(rememberAsked(['k0'], many));
    expect(stored.length).toBe(ASKED_MEMORY);
    expect(stored.at(-1)).toBe(`k${ASKED_MEMORY + 49}`);
    expect(readAsked('not json')).toEqual([]);
  });
});
