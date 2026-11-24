/**
 * A fuel payment on the board, and the fill-up it becomes in Fuel & vehicles.
 *
 * The money is logged first, usually from a bank message at the pump, and the
 * odometer and litres often come later. A payment therefore waits "to
 * complete" until a fill-up points at it, the user links the fill-up they had
 * already typed, or they say it was not a fill-up.
 *
 * Pure: no database, no store.
 */

import { inferCategoryHints } from '~/features/sms/logic/smsCategoryHints';

const DAY_MS = 86_400_000;

/** "Fuel", "Petrol / diesel". Not "gas": that is the cooking cylinder here. */
const FUEL_LINE = /\b(fuel|petrol|diesel)\b/i;

export function isFuelLine(line: { name: string; type?: string | null } | null | undefined): boolean {
  return Boolean(line && line.type !== 'income' && FUEL_LINE.test(line.name));
}

/** A payment whose own words say fuel: "L.I.O.C. FILLING STATION". */
export function namesFuel(text: string | null | undefined): boolean {
  return Boolean(text) && inferCategoryHints(text as string).includes('fuel');
}

/** The part of a payment that bought fuel: the fuel parts of a split, else all of it. */
export function fuelShare(
  amountMinor: number,
  parts: readonly { subcategoryId: string | null; amountMinor: number | null }[],
  fuelLineIds: ReadonlySet<string>,
): number {
  const fuel = parts.filter((p) => p.subcategoryId !== null && fuelLineIds.has(p.subcategoryId));
  return fuel.length ? fuel.reduce((sum, p) => sum + (p.amountMinor ?? 0), 0) : amountMinor;
}

// ─── The vehicle in the note ──────────────────────────────────────────────────

const NOTE_PREFIX = 'Vehicle: ';

const KIND_WORD: Record<string, string> = { car: 'Car', bike: 'Bike', van: 'Van', three_wheeler: 'Three-wheeler', other: 'Vehicle' };

export function vehicleSummary(vehicle: { name: string; kind: string; fuelType: string }): string {
  const fuel = vehicle.fuelType.charAt(0).toUpperCase() + vehicle.fuelType.slice(1).replace(/_/g, ' ');
  return [vehicle.name, KIND_WORD[vehicle.kind] ?? 'Vehicle', fuel].join(' · ');
}

/**
 * The note with the vehicle as its first line, where lists show it. Whatever
 * was under it (the bank's message, the user's words) is kept as it was.
 */
export function withVehicleNote(
  note: string | null,
  vehicle: { name: string; kind: string; fuelType: string; odometerUnit: string } | null,
  fill?: { odometer: number; litres: number } | null,
): string | null {
  let rest = note ?? '';
  if (rest.startsWith(NOTE_PREFIX)) {
    const end = rest.indexOf('\n');
    rest = end < 0 ? '' : rest.slice(end + 1);
  }
  if (!vehicle) return rest || null;
  const reading = fill ? ` · ${fill.odometer.toLocaleString('en-US')} ${vehicle.odometerUnit} · ${fill.litres} L` : '';
  const first = `${NOTE_PREFIX}${vehicleSummary(vehicle)}${reading}`;
  return rest ? `${first}\n${rest}` : first;
}

// ─── Readings typed at log time ───────────────────────────────────────────────

export interface Reading {
  odometer: number;
  litres: number;
}

/** "47,310" and "47 310" are 47310; anything that is not a reading is null. */
export function parseOdometer(text: string): number | null {
  const clean = text.replace(/[,\s]/g, '');
  const value = Number(clean);
  return clean && Number.isFinite(value) && value >= 0 ? value : null;
}

/** A decimal comma ("33,8") is how many keyboards type litres. */
export function parseLitres(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** As pumped: pumps show three decimals, and 24.613 must not read 24.61. */
export function formatLitres(litres: number): string {
  return String(Math.round(litres * 1000) / 1000);
}

/** How full a fill-up was, as the form holds it. */
export interface FillAmount {
  /** null until chosen. */
  isFullTank: boolean | null;
  toppedUp: boolean;
  /** Typed litres after the auto-stop. */
  extra: string;
}

/** What to save for it, or what is still wrong. */
export function readFillAmount(
  amount: FillAmount,
  litres: number | null,
): { value: { isFullTank: boolean; toppedUp: boolean; topUpLitres: number | null } | null; error: string | null } {
  if (amount.isFullTank === null) return { value: null, error: 'Choose some fuel, auto-stop or topped up.' };
  const toppedUp = amount.isFullTank && amount.toppedUp;
  let topUpLitres: number | null = null;
  if (toppedUp && amount.extra.trim()) {
    topUpLitres = parseLitres(amount.extra);
    if (topUpLitres === null || (litres !== null && topUpLitres > litres)) {
      return { value: null, error: 'The extra is part of the litres, so it cannot be more than them.' };
    }
  }
  return { value: { isFullTank: amount.isFullTank, toppedUp, topUpLitres }, error: null };
}

/** Both or neither: a fill-up cannot be measured from half a reading. */
export function readReading(odometerText: string, litresText: string): { reading: Reading | null; error: string | null } {
  const odo = odometerText.trim();
  const litre = litresText.trim();
  if (!odo && !litre) return { reading: null, error: null };
  if (!odo || !litre) return { reading: null, error: 'Add both the meter and the litres, or leave both empty to finish later.' };
  const odometer = parseOdometer(odo);
  const litres = parseLitres(litre);
  if (odometer === null) return { reading: null, error: 'Check the meter reading.' };
  if (litres === null) return { reading: null, error: 'Check the litres.' };
  return { reading: { odometer, litres }, error: null };
}

/** The station in a merchant or message, spelled as the picker spells it. */
export function stationIn(text: string): string | null {
  if (/ceypetco/i.test(text)) return 'Ceypetco';
  if (/\bl\.?\s?i\.?o\.?c\b|\bioc\b/i.test(text)) return 'Lanka IOC';
  if (/sinopec/i.test(text)) return 'Sinopec';
  if (/\brm parks\b|\bshell\b/i.test(text)) return 'Shell';
  // Not LAUGFS Gas, which is the cooking cylinder.
  if (/laugfs\s+(petroleum|filling)/i.test(text)) return 'LAUGFS';
  return null;
}

// ─── A payment and a fill-up typed separately ─────────────────────────────────

export interface ChargeLike {
  id: string;
  amountMinor: number;
  date: Date;
  vehicleId?: string | null;
}

export interface FillLike {
  id: string;
  vehicleId: string;
  filledAt: Date;
  totalMinor?: number | null;
  transactionId?: string | null;
}

/**
 * How far apart they are, or null when they are not the same fill: within 1%
 * and 3 days, or the exact amount within 31 days (a slip typed weeks later).
 */
function distance(charge: ChargeLike, fill: FillLike): number | null {
  if (fill.transactionId || fill.totalMinor == null || charge.amountMinor <= 0) return null;
  if (charge.vehicleId && charge.vehicleId !== fill.vehicleId) return null;
  const off = Math.abs(fill.totalMinor - charge.amountMinor);
  const days = Math.abs(fill.filledAt.getTime() - charge.date.getTime()) / DAY_MS;
  if (off / charge.amountMinor <= 0.01 && days <= 3) return days + (off / charge.amountMinor) * 100;
  if (off === 0 && days <= 31) return 10 + days;
  return null;
}

/** Opening the form to saving it, at the very most. */
const TYPING_MS = 30 * 60_000;

/**
 * The date a fill-up takes when a payment is linked to it. One nobody dated
 * carries the moment it was typed, often days after the pump, so the payment
 * says when it was. A date the user chose stays, as does one the payment follows.
 */
export function dateWhenLinked(fill: { filledAt: Date; createdAt: Date }, paidAt: Date): Date {
  const untouched = Math.abs(fill.createdAt.getTime() - fill.filledAt.getTime()) <= TYPING_MS;
  return untouched && paidAt.getTime() < fill.filledAt.getTime() ? paidAt : fill.filledAt;
}

/**
 * A match on the amount alone, days apart. Two tanks often cost the same to
 * the rupee, so it is only ever offered with a warning.
 */
export function isDistantMatch(chargeDate: Date, fill: { filledAt: Date }): boolean {
  return Math.abs(fill.filledAt.getTime() - chargeDate.getTime()) / DAY_MS > 3;
}

/** The likely fill-up for each payment; each fill-up is offered once, to the closest. */
export function matchFills<F extends FillLike>(charges: readonly ChargeLike[], fills: readonly F[]): Map<string, F> {
  const pairs: { chargeId: string; fill: F; score: number }[] = [];
  for (const charge of charges) {
    for (const fill of fills) {
      const score = distance(charge, fill);
      if (score !== null) pairs.push({ chargeId: charge.id, fill, score });
    }
  }
  pairs.sort((a, b) => a.score - b.score);
  const out = new Map<string, F>();
  const taken = new Set<string>();
  for (const { chargeId, fill } of pairs) {
    if (out.has(chargeId) || taken.has(fill.id)) continue;
    out.set(chargeId, fill);
    taken.add(fill.id);
  }
  return out;
}
