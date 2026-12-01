import { describe, expect, it } from 'vitest';
import { buildDetectFeed, FEED_CARDS, symbolFor, toDetectCard, type DetectCardContext } from '~/features/widgets/logic/detectCards';
import type { SmsDraft } from '~/features/sms/logic/smsReconcile';

function draft(over: Partial<SmsDraft> & { id: string }, parsed: Partial<SmsDraft['parsed']> = {}): SmsDraft {
  return {
    hint: null,
    subcategoryId: '',
    amountMinor: 235000,
    foreign: null,
    matches: [],
    confidence: 'unknown',
    suggestions: [],
    guesses: [],
    createdAt: 1_000,
    ...over,
    parsed: {
      direction: 'debit',
      kind: 'purchase',
      amountMinor: 235000,
      currency: 'LKR',
      merchant: 'KEELLS SUPER',
      account: '',
      date: '2026-12-01',
      time: '20:54',
      raw: 'Purchase at KEELLS SUPER LKR 2,350.00',
      ...parsed,
    } as SmsDraft['parsed'],
  };
}

const ctx: DetectCardContext = {
  cards: [],
  lineName: (id) => (id === 'groceries' ? 'Groceries' : undefined),
  homeCurrency: 'LKR',
  smartDetect: true,
  today: new Date(2026, 11, 1, 21, 0),
};

describe('toDetectCard', () => {
  it('reads like the dashboard card: merchant, amount, matched bill', () => {
    const card = toDetectCard(draft({ id: 'a', subcategoryId: 'groceries', confidence: 'exact' }), ctx);
    expect(card.title).toBe('KEELLS SUPER');
    expect(card.amount).toContain('2,350.00');
    expect(card.amount.startsWith('+')).toBe(false);
    expect(card.credit).toBe(false);
    expect(card.target).toBe('Groceries');
    expect(card.exact).toBe(true);
    expect(card.canLog).toBe(true);
    expect(card.detail).toContain('Today');
  });

  it('a hint alone can still be logged, and names the category', () => {
    const card = toDetectCard(draft({ id: 'b', hint: 'groceries' }), ctx);
    expect(card.target).toBe('Groceries');
    expect(card.canLog).toBe(true);
    expect(card.symbol).toBe('cart');
  });

  it('nothing matched: no target, no Log it', () => {
    const card = toDetectCard(draft({ id: 'c' }), ctx);
    expect(card.target).toBe('');
    expect(card.canLog).toBe(false);
  });

  it('a plan without Smart Detect never offers Log it', () => {
    const card = toDetectCard(draft({ id: 'd', subcategoryId: 'groceries' }), { ...ctx, smartDetect: false });
    expect(card.canLog).toBe(false);
  });

  it('money in gets a plus; no merchant falls back to the kind', () => {
    const card = toDetectCard(draft({ id: 'e' }, { direction: 'credit', kind: 'transfer_in', merchant: '' }), ctx);
    expect(card.amount.startsWith('+')).toBe(true);
    expect(card.credit).toBe(true);
    expect(card.title).toBe('Transfer in');
  });
});

describe('buildDetectFeed', () => {
  it('newest first, skips Later and auto-confirmable drafts, caps the cards', () => {
    const drafts = [
      draft({ id: 'old', createdAt: 1 }),
      draft({ id: 'later', createdAt: 5 }),
      draft({ id: 'auto', createdAt: 6, autoConfirm: true }),
      ...Array.from({ length: FEED_CARDS + 2 }, (_, i) => draft({ id: `n${i}`, createdAt: 10 + i })),
    ];
    const feed = buildDetectFeed(drafts, { ...ctx, later: new Set(['later']), lockScreen: true, now: 99 });
    expect(feed.cards).toHaveLength(FEED_CARDS);
    expect(feed.cards[0].id).toBe(`n${FEED_CARDS + 1}`);
    expect(feed.cards.map((c) => c.id)).not.toContain('later');
    expect(feed.cards.map((c) => c.id)).not.toContain('auto');
    expect(feed.total).toBe(FEED_CARDS + 3);
    expect(feed.updatedAt).toBe(99);
  });
});

describe('symbolFor', () => {
  it('falls back by direction', () => {
    expect(symbolFor(undefined, true)).toBe('arrow.down.left');
    expect(symbolFor('nope', false)).toBe('text.bubble');
  });
});
