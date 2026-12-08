/**
 * Which offers matter to this user, and when to remind them.
 *
 * "For you" is evidence, never a guess: the offer is for a bank the user has
 * an account with, or at a shop the user has actually paid. A promo for a card
 * they don't hold, at a shop they never visit, is kept in the list but never
 * notifies.
 *
 * Pure: no storage, no store.
 */

import { daysLeft } from './offerParser';

export interface OfferLike {
  id: string;
  merchant: string | null;
  headline: string;
  discount: string | null;
  validUntil: string | null;
  bankId: string | null;
  forYou: boolean;
  savedAt: Date | null;
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Whether an offer applies to this user: one of their banks, or a shop whose
 * name appears in what they have paid (merchant rules, transaction names).
 */
export function isForYou(
  offer: { bankId: string | null; merchant: string | null },
  mine: { bankIds: ReadonlySet<string>; merchants: readonly string[] },
): boolean {
  if (offer.bankId && mine.bankIds.has(offer.bankId)) return true;
  if (!offer.merchant) return false;
  // The shop's first word is its brand: "Keells Super" ↔ "KEELLS SUPER KIRULAPONE".
  const brand = norm(offer.merchant).split(' ')[0];
  if (brand.length < 3) return false;
  return mine.merchants.some((name) => ` ${norm(name)} `.includes(` ${brand} `));
}

/** Still running today (or undated). */
export function isLive(offer: { validUntil: string | null }, today: Date = new Date()): boolean {
  return offer.validUntil === null || daysLeft(offer.validUntil, today) >= 0;
}

/** For the list: for-you first, then soonest ending, undated last. */
export function sortOffers<T extends OfferLike>(list: readonly T[], today: Date = new Date()): T[] {
  const left = (o: T) => (o.validUntil ? daysLeft(o.validUntil, today) : Number.MAX_SAFE_INTEGER);
  return [...list].sort((a, b) => Number(b.forYou) - Number(a.forYou) || left(a) - left(b));
}

export interface OfferReminder {
  key: string;
  fireAt: Date;
  title: string;
  body: string;
  route: string;
}

/** Hour of the day a reminder rings — a morning, before the shops open. */
export const REMIND_HOUR = 9;

/**
 * "Ends tomorrow" reminders: for every saved or for-you offer with an end
 * date, at 9:00 the day before it ends — or 9:00 on the day, when the day
 * before has already passed. Nothing for an offer already over.
 */
export function offerReminders(list: readonly OfferLike[], now: Date = new Date()): OfferReminder[] {
  const out: OfferReminder[] = [];
  for (const offer of list) {
    if (!offer.validUntil || !(offer.savedAt || offer.forYou)) continue;
    const [y, m, d] = offer.validUntil.split('-').map(Number);
    const dayBefore = new Date(y, m - 1, d - 1, REMIND_HOUR);
    const onDay = new Date(y, m - 1, d, REMIND_HOUR);
    const fireAt = dayBefore > now ? dayBefore : onDay > now ? onDay : null;
    if (!fireAt) continue;
    const what = [offer.discount, offer.merchant ? `at ${offer.merchant}` : null].filter(Boolean).join(' ') || offer.headline;
    out.push({
      key: offer.id,
      fireAt,
      title: fireAt === dayBefore ? 'Offer ends tomorrow' : 'Offer ends today',
      body: what,
      route: '/offers',
    });
  }
  return out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
}
