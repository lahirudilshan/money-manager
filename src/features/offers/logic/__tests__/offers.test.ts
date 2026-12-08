import { describe, expect, it } from 'vitest';
import { isForYou, isLive, offerReminders, sortOffers, type OfferLike } from '~/features/offers/logic/offers';

const base: OfferLike = {
  id: 'of1',
  merchant: 'Keells Super',
  headline: '20% off at Keells',
  discount: '20% off',
  validUntil: '2026-12-15',
  bankId: 'hnb',
  forYou: false,
  savedAt: null,
};

describe('isForYou', () => {
  const mine = { bankIds: new Set(['ndb']), merchants: ['KEELLS SUPER KIRULAPONE', 'Dialog'] };
  it('matches a bank the user banks with', () => {
    expect(isForYou({ bankId: 'ndb', merchant: null }, mine)).toBe(true);
  });
  it('matches a shop the user has paid', () => {
    expect(isForYou({ bankId: 'hnb', merchant: 'Keells Super' }, mine)).toBe(true);
  });
  it('does not match a stranger', () => {
    expect(isForYou({ bankId: 'hnb', merchant: 'Pizza Hut' }, mine)).toBe(false);
    expect(isForYou({ bankId: null, merchant: null }, mine)).toBe(false);
  });
});

describe('reminders', () => {
  const now = new Date(2026, 11, 8, 12);
  it('rings 9:00 the day before for a saved offer', () => {
    const [r] = offerReminders([{ ...base, savedAt: new Date() }], now);
    expect(r.fireAt).toEqual(new Date(2026, 11, 14, 9));
    expect(r.title).toBe('Offer ends tomorrow');
    expect(r.body).toBe('20% off at Keells Super');
  });
  it('rings on the day when the day before has passed', () => {
    const [r] = offerReminders([{ ...base, forYou: true, validUntil: '2026-12-09' }], now);
    expect(r.fireAt).toEqual(new Date(2026, 11, 9, 9));
    expect(r.title).toBe('Offer ends today');
  });
  it('stays quiet for offers that are not saved nor for you, or over', () => {
    expect(offerReminders([base], now)).toEqual([]);
    expect(offerReminders([{ ...base, savedAt: new Date(), validUntil: '2026-12-08' }], now)).toEqual([]);
  });
});

describe('list', () => {
  it('puts for-you first, then soonest ending; drops ended', () => {
    const today = new Date(2026, 11, 8);
    const list = sortOffers(
      [
        { ...base, id: 'a', validUntil: '2026-12-20' },
        { ...base, id: 'b', validUntil: '2026-12-10' },
        { ...base, id: 'c', forYou: true, validUntil: '2026-12-30' },
      ],
      today,
    );
    expect(list.map((o) => o.id)).toEqual(['c', 'b', 'a']);
    expect(isLive({ validUntil: '2026-12-07' }, today)).toBe(false);
  });
});
