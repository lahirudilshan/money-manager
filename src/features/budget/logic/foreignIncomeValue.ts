/**
 * What a foreign-currency income is worth in the home currency.
 *
 * A USD 2,500 salary lands on the USD leg. The user then converts PART of it —
 * USD 1,800 at a special rate of 330 — and keeps the rest in dollars. Valuing
 * the whole salary at the rate on the day it landed is wrong twice over: the
 * converted part earned 330 (594,000, a real rupee figure the bank paid), and
 * the part still held in dollars is worth what the bank would pay for it TODAY.
 *
 * So the salary is valued in two parts:
 *   - converted: every conversion out of the leg it landed on, after it landed
 *     and before the line's next arrival, at the rate actually received
 *     (rupees received ÷ dollars sent), first come first served, capped at the
 *     salary — dollars converted beyond it were older savings, not this income;
 *   - held: the rest, at today's rate for that bank (`foreignLineRate`).
 *
 * Works for any currency. A home-currency income has nothing to convert and
 * is never valued here: its arrival IS its value.
 */

import type { IncomeRate } from '~/features/rates/logic/incomeRate';
import type { Minor } from '~/shared/lib/money';

export interface IncomeArrival {
  id: string;
  subcategoryId: string | null;
  period: string;
  date: Date;
  amountMinor: Minor;
  foreignAmountMinor: Minor | null;
  foreignCurrency: string | null;
  cardId: string | null;
  cardLeg: 'foreign' | null;
  deletedAt?: Date | null;
}

export interface ConversionMove {
  id: string;
  fromCardId: string | null;
  fromLeg: string | null;
  toCardId: string;
  toLeg: string | null;
  /** What arrived, in the receiving account's currency. */
  amountMinor: Minor;
  /** What left, in the sending account's currency. */
  sentMinor: Minor | null;
  standardRate: number | null;
  date: Date;
}

export interface ConvertedPart {
  moveId: string;
  date: Date;
  /** The part of this conversion that came out of THIS income. */
  foreignMinor: Minor;
  homeMinor: Minor;
  /** Home per one foreign unit the user actually got. */
  rate: number;
  /** The bank's published rate when it was converted, if recorded. */
  standardRate: number | null;
}

export interface ForeignIncomeValue {
  currency: string;
  /** Everything that arrived on the line this month, in its own currency. */
  receivedForeign: Minor;
  /** What the arrivals were booked at when they landed (home). */
  bookedHome: Minor;
  converted: ConvertedPart[];
  convertedForeign: Minor;
  convertedHome: Minor;
  /** Still held in the foreign currency. */
  heldForeign: Minor;
  /** Today's rate for the held part; null when no rate is known. */
  heldRate: IncomeRate | null;
  heldHome: Minor;
  /** converted + held — the income's home-currency value. */
  totalHome: Minor;
}

const legKey = (cardId: string | null, leg: string | null) => `${cardId ?? ''}|${leg ?? ''}`;

export function valueForeignIncome(input: {
  line: { id: string; cardId: string | null; foreignCurrency: string };
  period: string;
  /** Every transaction (any month) — the next arrival bounds the window. */
  transactions: readonly IncomeArrival[];
  moves: readonly ConversionMove[];
  /** The line's account when a payment names none (line, else category). */
  lineCardId: string | null;
  /** Whether a move's receiving end holds the HOME currency. */
  receivesHome: (cardId: string, leg: string | null) => boolean;
  /** Today's rate for the held part. */
  todayRate: IncomeRate | null;
}): ForeignIncomeValue | null {
  const currency = input.line.foreignCurrency.toUpperCase();
  const isArrival = (t: IncomeArrival) =>
    t.subcategoryId === input.line.id &&
    !t.deletedAt &&
    t.amountMinor > 0 &&
    (t.foreignAmountMinor ?? 0) > 0 &&
    (t.foreignCurrency ?? '').toUpperCase() === currency;

  const arrivals = input.transactions.filter((t) => isArrival(t) && t.period === input.period);
  if (arrivals.length === 0) return null;

  const receivedForeign = arrivals.reduce((n, t) => n + (t.foreignAmountMinor ?? 0), 0);
  const bookedHome = arrivals.reduce((n, t) => n + t.amountMinor, 0);
  const from = Math.min(...arrivals.map((t) => t.date.getTime()));
  const last = Math.max(...arrivals.map((t) => t.date.getTime()));
  // The next month's salary starts its own window.
  const later = input.transactions
    .filter((t) => isArrival(t) && t.period !== input.period && t.date.getTime() > last)
    .map((t) => t.date.getTime());
  const until = later.length ? Math.min(...later) : Infinity;

  const legs = new Set(arrivals.map((t) => legKey(t.cardId ?? input.lineCardId, t.cardLeg)));

  const converted: ConvertedPart[] = [];
  let left = receivedForeign;
  const candidates = input.moves
    .filter(
      (m) =>
        legs.has(legKey(m.fromCardId, m.fromLeg)) &&
        m.date.getTime() >= from &&
        m.date.getTime() < until &&
        m.amountMinor > 0 &&
        input.receivesHome(m.toCardId, m.toLeg),
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  for (const move of candidates) {
    if (left <= 0) break;
    const sent =
      move.sentMinor && move.sentMinor > 0
        ? move.sentMinor
        : move.standardRate && move.standardRate > 0
          ? Math.round(move.amountMinor / move.standardRate)
          : 0;
    if (sent <= 0) continue;
    const rate = move.amountMinor / sent;
    const take = Math.min(sent, left);
    converted.push({
      moveId: move.id,
      date: move.date,
      foreignMinor: take,
      homeMinor: take === sent ? move.amountMinor : Math.round(take * rate),
      rate,
      standardRate: move.standardRate,
    });
    left -= take;
  }

  const convertedForeign = receivedForeign - left;
  const convertedHome = converted.reduce((n, c) => n + c.homeMinor, 0);
  const heldForeign = left;
  // No rate today: the held part keeps the rate it was booked at.
  const heldHome =
    heldForeign === 0
      ? 0
      : input.todayRate && input.todayRate.rate > 0
        ? Math.round(heldForeign * input.todayRate.rate)
        : Math.round((heldForeign / receivedForeign) * bookedHome);

  return {
    currency,
    receivedForeign,
    bookedHome,
    converted,
    convertedForeign,
    convertedHome,
    heldForeign,
    heldRate: heldForeign > 0 ? input.todayRate : null,
    heldHome,
    totalHome: convertedHome + heldHome,
  };
}
