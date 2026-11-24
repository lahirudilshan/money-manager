/**
 * Real fuel consumption, from a log of fill-ups.
 *
 * The whole feature rests on one idea: you can only know how much fuel a
 * journey burned if you know the tank was BRIM FULL at both ends of it. Fill to
 * full, drive, fill to full again — the litres that went in the second time are
 * exactly what the distance between them cost. That is a tank-to-tank window,
 * and it is the only honest per-fill figure there is.
 *
 * Everything awkward about these apps follows from that:
 *
 *   - a PARTIAL fill ("some fuel") has no anchor, so it cannot end a window. Its litres are
 *     not discarded though — they went into the same tank — so they are carried
 *     into the next full-tank window instead. An app that ignores them
 *     understates consumption; one that treats each partial as its own window
 *     reports nonsense like 4 km/l.
 *   - the FIRST fill of a vehicle's life closes no window. There is nothing
 *     before it to measure from, and reporting the tank size as "consumption"
 *     is the classic bug here.
 *   - a MISSED fill-up breaks the chain. The driver knows they forgot; the odo
 *     gap is real but the litres are not, so the window must be dropped rather
 *     than reported as a suspiciously good tank.
 *
 *   - "full" has two levels: where the pump stops by itself, and as much as can
 *     be squeezed in after. The auto-stop is the mark every tank is measured
 *     to, so fuel above it is moved to the tank that burns it:
 *
 *       used = added + extra above the stop at the start - extra at the end
 *
 *   - a REPLACED odometer starts a new stretch. Readings are only ordered and
 *     subtracted within one, and no window crosses from one to the next.
 *
 * Pure functions over plain arrays — no database, no store — so every rule
 * above is unit tested without a device.
 */

import type { Minor } from '~/shared/lib/money';

/** The minimum a fill-up needs for the maths. Matches the `fuel_entries` row. */
export interface FuelFill {
  id: string;
  /** Odometer at the pump, in the vehicle's unit. */
  odometer: number;
  litres: number;
  /** Filled to the brim — the flag that lets a window close here. */
  isFullTank: boolean;
  /** The driver knows a previous fill-up went unrecorded; breaks the chain. */
  missedPrevious?: boolean;
  filledAt: Date;
  /** What it cost, from the linked transaction or typed in for a cash fill. */
  totalMinor?: Minor | null;
  /** Two fills paid by two different payments are never one fill typed twice. */
  transactionId?: string | null;
  /** Full, then more squeezed in after the pump's automatic stop. */
  toppedUp?: boolean | null;
  /** How much of `litres` went in after that stop, when known. */
  topUpLitres?: number | null;
  /** The odometer was replaced or reset before this reading. */
  odometerReset?: boolean | null;
}

/** One measured stretch between two full tanks. */
export interface TankWindow {
  /** The fill that CLOSED the window — the one the figure is reported against. */
  id: string;
  /** The fill that OPENED it. */
  fromId: string;
  /** Fills poured in along the way, counted in this window beside the closing one. */
  includedIds: string[];
  fromOdometer: number;
  from: Date;
  to: Date;
  /** Distance covered, in the vehicle's odometer unit. */
  distance: number;
  /** What was burned: `addedLitres` corrected for fuel above the auto-stop. */
  litres: number;
  /** Every litre that went in across the window, partials included. */
  addedLitres: number;
  /** Above the auto-stop when it opened, burned in this window. */
  startExtra: number;
  /** Above the auto-stop when it closed, burned in the next one. */
  endExtra: number;
  /** Topped up by an amount nobody noted, so the figure is close but not exact. */
  approximate: boolean;
  /** Distance per litre — the headline number. */
  efficiency: number;
  /** What the fuel for this stretch cost, when known. */
  costMinor: Minor | null;
}

/**
 * Which odometer a date was read on: 0 until the first replacement. By date,
 * because after a reset the readings themselves can no longer say.
 */
export function odometerStretch(
  fills: readonly { filledAt: Date; odometerReset?: boolean | null }[],
): (at: Date) => number {
  const resets = fills.filter((f) => f.odometerReset).map((f) => f.filledAt.getTime());
  return (at) => resets.filter((time) => time <= at.getTime()).length;
}

/** At one reading: some fuel, then the auto-stop, then what was squeezed in. */
function fillRank(fill: FuelFill): number {
  return !fill.isFullTank ? 0 : fill.toppedUp ? 2 : 1;
}

/**
 * Litres above the auto-stop after this fill; null when topped up by an amount
 * nobody noted.
 */
function aboveStop(fill: FuelFill): number | null {
  if (!fill.isFullTank || !fill.toppedUp) return 0;
  const extra = fill.topUpLitres;
  return extra != null && extra > 0 && extra <= fill.litres ? extra : null;
}

/** Fills in the order they were driven, for a list to show. */
export function travelOrder<F extends FuelFill>(fills: readonly F[]): F[] {
  return inTravelOrder(fills) as F[];
}

/**
 * Sort fills into the order consumption is measured in.
 *
 * By ODOMETER, not by date. The two normally agree, but a fill-up entered late
 * — a receipt found in a pocket a week on — has a truthful odometer and a
 * misleading position in date order. Distance is what the maths needs, so the
 * odometer decides. Date breaks a tie, for two fills at the same reading.
 */
function inTravelOrder(fills: readonly FuelFill[]): FuelFill[] {
  const stretch = odometerStretch(fills);
  return [...fills].sort(
    (a, b) =>
      stretch(a.filledAt) - stretch(b.filledAt) ||
      a.odometer - b.odometer ||
      // Nothing can be added to a brimmed tank that has not moved, so at one
      // reading "some fuel" always came before the fill that brimmed it. The
      // date cannot say: the picker gives both midnight.
      fillRank(a) - fillRank(b) ||
      a.filledAt.getTime() - b.filledAt.getTime() ||
      // The same answer whatever order the rows were read in.
      a.id.localeCompare(b.id),
  );
}

/**
 * The same fill typed twice, or typed once and again from its bank payment:
 * same reading, litres and kind, with nothing to say they were two purchases.
 * Returns the copy to leave out → the one that counts (the linked, else priced).
 */
export function duplicateFills(fills: readonly FuelFill[]): Map<string, string> {
  const standing = (f: FuelFill) => (f.transactionId ? 2 : 0) + (f.totalMinor ? 1 : 0);
  const ranked = [...fills].sort((a, b) => standing(b) - standing(a) || a.id.localeCompare(b.id));
  const kept: FuelFill[] = [];
  const copies = new Map<string, string>();
  for (const f of ranked) {
    const original = kept.find(
      (k) =>
        k.odometer === f.odometer &&
        Math.abs(k.litres - f.litres) < 0.005 &&
        k.isFullTank === f.isFullTank &&
        Boolean(k.toppedUp) === Boolean(f.toppedUp) &&
        Boolean(k.odometerReset) === Boolean(f.odometerReset) &&
        !(k.transactionId && f.transactionId && k.transactionId !== f.transactionId) &&
        !(k.totalMinor && f.totalMinor && Math.abs(k.totalMinor - f.totalMinor) > k.totalMinor * 0.01),
    );
    if (original) copies.set(f.id, original.id);
    else kept.push(f);
  }
  return copies;
}

/** The log as the maths reads it: each real fill once, in travel order. */
function countedFills<F extends FuelFill>(fills: readonly F[]): F[] {
  const copies = duplicateFills(fills);
  // "I missed one" said on either copy holds for the fill.
  const missed = new Set(fills.filter((f) => f.missedPrevious && copies.has(f.id)).map((f) => copies.get(f.id)));
  const kept = fills
    .filter((f) => !copies.has(f.id))
    .map((f) => (missed.has(f.id) ? { ...f, missedPrevious: true } : f));
  return inTravelOrder(kept) as F[];
}

/**
 * No road vehicle does this on a litre: it is a typed odometer with a digit too
 * many. Unlike a doubtful tank it is left out of every total, where one such
 * window would outweigh the whole log.
 */
const IMPOSSIBLE_EFFICIENCY = 150;

export function isImpossible(window: TankWindow): boolean {
  return window.efficiency > IMPOSSIBLE_EFFICIENCY;
}

/**
 * Every complete tank-to-tank window in the log, oldest first.
 *
 * A window opens at a full tank and closes at the NEXT full tank, absorbing any
 * partial fills between them. Windows that cannot be trusted are skipped
 * rather than reported: see the guards inline.
 */
export function tankWindows(fills: readonly FuelFill[]): TankWindow[] {
  return measure(fills).windows;
}

/** Fuel added since the last full tank, waiting for the next one to be measured. */
export interface OpenTank {
  fromOdometer: number;
  /** As far as the latest fill. */
  distance: number;
  litres: number;
  fillIds: string[];
}

/** Null when nothing is waiting. No km/L here: what is left in the tank is unknown. */
export function openTank(fills: readonly FuelFill[]): OpenTank | null {
  return measure(fills).open;
}

function measure(fills: readonly FuelFill[]): { windows: TankWindow[]; open: OpenTank | null } {
  const ordered = countedFills(fills);
  const windows: TankWindow[] = [];

  /** The last full tank, which is where the current window started. */
  let anchor: FuelFill | null = null;
  /** Fuel above the auto-stop at the anchor; null when unknown. */
  let anchorExtra: number | null = 0;
  /** What a litre of it cost. */
  let anchorPrice: number | null = null;
  const stretch = odometerStretch(fills);
  let currentStretch = 0;
  /** The part-fills since then. */
  let sinceAnchor: FuelFill[] = [];
  /** Litres burned since the anchor — partials plus the closing fill. */
  let litresSinceAnchor = 0;
  /** Cost of those same litres, or null once any of them is unpriced. */
  let costSinceAnchor: Minor | null = 0;

  for (const fill of ordered) {
    const price = fill.totalMinor && fill.litres > 0 ? fill.totalMinor / fill.litres : null;

    // A new odometer cannot be subtracted from the old one.
    if (stretch(fill.filledAt) !== currentStretch) {
      currentStretch = stretch(fill.filledAt);
      anchor = null;
      sinceAnchor = [];
    }

    /*
     * A known-missed fill-up invalidates the window in progress.
     *
     * The distance is real but the litres are not — fuel went in that was never
     * logged — so the ratio would flatter the vehicle. Re-anchor here and start
     * again rather than publish a figure that is quietly wrong.
     */
    if (fill.missedPrevious) {
      anchor = fill.isFullTank ? fill : null;
      anchorExtra = aboveStop(fill);
      anchorPrice = price;
      sinceAnchor = [];
      litresSinceAnchor = 0;
      costSinceAnchor = 0;
      continue;
    }

    if (anchor) {
      litresSinceAnchor += fill.litres;
      costSinceAnchor =
        // Zero is a cost nobody typed, not free fuel.
        costSinceAnchor === null || !fill.totalMinor
          ? null
          : costSinceAnchor + fill.totalMinor;
    }

    if (!fill.isFullTank) {
      if (anchor) sinceAnchor.push(fill);
      continue;
    }

    if (anchor) {
      const distance = fill.odometer - anchor.odometer;

      const last = windows[windows.length - 1];

      // Squeezed in after the stop, logged by itself: all of it sits above the mark.
      if (distance === 0 && fill.toppedUp && anchorExtra !== null) {
        if (last?.id === anchor.id) {
          last.includedIds.push(last.id);
          last.id = fill.id;
          last.addedLitres += fill.litres;
          last.endExtra += fill.litres;
        }
        // One average price for everything above the mark.
        const total: number = anchorExtra + fill.litres;
        anchorPrice =
          anchorExtra === 0
            ? price
            : price === null || anchorPrice === null
              ? null
              : (anchorExtra * anchorPrice + fill.litres * price) / total;
        anchorExtra = total;
        anchor = fill;
        sinceAnchor = [];
        litresSinceAnchor = 0;
        costSinceAnchor = 0;
        continue;
      }

      // The pump stopped early and was restarted: that fuel finished the tank just measured.
      if (distance === 0 && last?.id === anchor.id) {
        last.addedLitres += litresSinceAnchor;
        last.includedIds.push(last.id, ...sinceAnchor.map((f) => f.id));
        last.id = fill.id;
        last.to = fill.filledAt;
        last.litres += litresSinceAnchor;
        last.efficiency = last.distance / last.litres;
        last.costMinor =
          last.costMinor === null || costSinceAnchor === null ? null : last.costMinor + costSinceAnchor;
      }

      /*
       * Only publish a window that could physically have happened.
       *
       * A non-positive distance means the odometer was mistyped or the vehicle
       * was reset; zero litres means a mis-entry. Either way the division is
       * either impossible or produces an absurd number, and showing "9,999
       * km/l" once is enough to make the user distrust every other figure on
       * the screen.
       */
      const endExtra = aboveStop(fill);
      const atStart: number = anchorExtra ?? 0;
      const atEnd = endExtra ?? 0;
      const burned: number = litresSinceAnchor + atStart - atEnd;

      if (distance > 0 && burned > 0) {
        // Cost follows the fuel, each part at the price it was bought for.
        const cost: Minor | null =
          costSinceAnchor === null || (atStart > 0 && anchorPrice === null) || (atEnd > 0 && price === null)
            ? null
            : Math.round(costSinceAnchor + atStart * (anchorPrice ?? 0) - atEnd * (price ?? 0));
        windows.push({
          id: fill.id,
          fromId: anchor.id,
          includedIds: sinceAnchor.map((f) => f.id),
          fromOdometer: anchor.odometer,
          from: anchor.filledAt,
          to: fill.filledAt,
          distance,
          litres: burned,
          addedLitres: litresSinceAnchor,
          startExtra: atStart,
          endExtra: atEnd,
          approximate: anchorExtra === null || endExtra === null,
          efficiency: distance / burned,
          costMinor: cost,
        });
      }
    }

    // This full tank anchors the next window.
    anchor = fill;
    anchorExtra = aboveStop(fill);
    anchorPrice = price;
    sinceAnchor = [];
    litresSinceAnchor = 0;
    costSinceAnchor = 0;
  }

  const open =
    anchor && sinceAnchor.length
      ? {
          fromOdometer: anchor.odometer,
          distance: sinceAnchor[sinceAnchor.length - 1].odometer - anchor.odometer,
          litres: litresSinceAnchor,
          fillIds: sinceAnchor.map((f) => f.id),
        }
      : null;
  return { windows, open };
}

/** The fills whose litres make up a window, in the order they were poured in. */
export function tankFills<F extends FuelFill>(fills: readonly F[], window: TankWindow): F[] {
  const ids = new Set([...window.includedIds, window.id]);
  return inTravelOrder(fills).filter((f) => ids.has(f.id)) as F[];
}

/** One fill-up, with everything its own screen explains. */
export interface FillDetail<F extends FuelFill> {
  fill: F;
  previous: F | null;
  /** Null for the first fill on record. */
  sincePrevious: number | null;
  /** The tank its litres are counted in. */
  window: TankWindow | null;
  /** `closes` measured the tank, `counted` was poured in along the way. */
  role: 'closes' | 'counted' | 'waiting' | 'start' | 'unmeasured' | 'duplicate';
  /**
   * Roughly what was burned since the previous fill, at its tank's km/L. Only
   * for a part-fill, where it differs from what was poured in: the difference
   * came out of, or stayed in, the tank.
   */
  usedSincePrevious: number | null;
}

export function fillDetail<F extends FuelFill>(fills: readonly F[], id: string): FillDetail<F> | null {
  const ordered = countedFills(fills);
  const at = ordered.findIndex((f) => f.id === id);
  if (at < 0) {
    const copy = fills.find((f) => f.id === id);
    return copy
      ? { fill: copy, previous: null, sincePrevious: null, window: null, role: 'duplicate', usedSincePrevious: null }
      : null;
  }
  const fill = ordered[at];
  const previous = at > 0 ? ordered[at - 1] : null;
  const { windows, open } = measure(fills);
  const window = windows.find((w) => w.id === id || w.includedIds.includes(id)) ?? null;
  const stretch = odometerStretch(fills);
  const sincePrevious =
    previous && stretch(previous.filledAt) === stretch(fill.filledAt) ? fill.odometer - previous.odometer : null;
  const role = window
    ? window.id === id
      ? 'closes'
      : 'counted'
    : open?.fillIds.includes(id)
      ? 'waiting'
      : fill.isFullTank
        ? 'start'
        : 'unmeasured';
  const usedSincePrevious =
    role === 'counted' && window && sincePrevious ? sincePrevious / window.efficiency : null;
  return { fill, previous, sincePrevious, window, role, usedSincePrevious };
}

/** `low`: far too thirsty to be real. `high`: far too economical. */
export type TankDoubt = 'low' | 'high';

/** A median of one or two tanks says nothing about what is normal. */
const DOUBT_MIN_WINDOWS = 3;
const DOUBT_LOW = 0.6;
const DOUBT_HIGH = 1.6;

/**
 * Tanks too far from this vehicle's median to be real, keyed by closing fill.
 *
 * Low means the tank that OPENED the window was not full (its missing litres
 * were poured in at the close); high means the closing one was not full, or a
 * fill-up went unlogged. Against the median, so the bad tank cannot move its
 * own yardstick.
 */
export function doubtfulTanks(windows: readonly TankWindow[]): Map<string, TankDoubt> {
  const out = new Map<string, TankDoubt>();
  // Impossible needs no history to compare with, and must not set the median.
  const possible = windows.filter((w) => !isImpossible(w));
  for (const w of windows) if (isImpossible(w)) out.set(w.id, 'high');
  if (possible.length < DOUBT_MIN_WINDOWS) return out;
  const sorted = possible.map((w) => w.efficiency).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  for (const w of possible) {
    if (w.efficiency < median * DOUBT_LOW) out.set(w.id, 'low');
    else if (w.efficiency > median * DOUBT_HIGH) out.set(w.id, 'high');
  }
  return out;
}

/**
 * The latest tank against the average, from the rounded figures on screen:
 * 10.9 beside an average of 10.0 must read 0.9, not the unrounded 1.0.
 */
export function againstAverage(latest: number | null, average: number | null): number | null {
  if (latest === null || average === null) return null;
  return (Math.round(Number(latest.toFixed(1)) * 10) - Math.round(Number(average.toFixed(1)) * 10)) / 10;
}

export type EfficiencyBand = 'above' | 'around' | 'below';

/** Inside this is the same driving: the pump's click-off alone moves a tank by a few percent. */
const AROUND_AVERAGE = 0.05;

/** A tank against its vehicle's own average. */
export function efficiencyBand(value: number, average: number | null): EfficiencyBand {
  if (!average) return 'around';
  if (value > average * (1 + AROUND_AVERAGE)) return 'above';
  return value < average * (1 - AROUND_AVERAGE) ? 'below' : 'around';
}

/**
 * Where a km/L sits on the tank chart, as a percentage of its height.
 *
 * The average is part of the range: it covers every tank, so it can fall
 * outside the few being drawn. The lowest keeps 18%, so it is still a column.
 */
export function chartScale(values: readonly number[], average: number | null): (value: number) => number {
  const range = average === null ? values : [...values, average];
  const min = Math.min(...range);
  const max = Math.max(...range);
  // Equal within rounding is a flat history, drawn as a level mid-height row.
  return (value) => (max - min < 1e-9 ? 60 : 18 + ((value - min) / (max - min)) * 82);
}

const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

type DatedReading = { odometer: number; filledAt: Date; odometerReset?: boolean | null };

/** The highest reading up to the end of that day. */
export function lastReadingBy<F extends DatedReading>(fills: readonly F[], at: Date): F | null {
  const stretch = odometerStretch(fills);
  // By the end of that day: the picker hands over midnight.
  const now = stretch(new Date(dayOf(at) + 86_400_000 - 1));
  return fills.reduce<F | null>(
    (best, f) =>
      dayOf(f.filledAt) <= dayOf(at) && stretch(f.filledAt) === now && (!best || f.odometer > best.odometer) ? f : best,
    null,
  );
}

/**
 * The fill a reading contradicts. Whole days only: the date picker returns
 * midnight, so the time cannot order two fills on the same day.
 */
export function odometerConflict<F extends DatedReading>(
  fills: readonly F[],
  odometer: number,
  at: Date,
): { kind: 'below' | 'above'; fill: F } | null {
  const day = dayOf(at);
  let below: F | null = null;
  let above: F | null = null;
  const stretch = odometerStretch(fills);
  const now = stretch(at);
  for (const f of fills) {
    if (stretch(f.filledAt) !== now) continue;
    const other = dayOf(f.filledAt);
    if (other < day && f.odometer > odometer && (!below || f.odometer > below.odometer)) below = f;
    if (other > day && f.odometer < odometer && (!above || f.odometer < above.odometer)) above = f;
  }
  if (below) return { kind: 'below', fill: below };
  return above ? { kind: 'above', fill: above } : null;
}

/** Something wrong with one fill on its own, whatever its tank works out to. */
export type FillProblem = 'duplicate' | 'overCapacity' | 'price';

/** Filler neck included, and tanks are stated to within a few percent. */
const CAPACITY_SLACK = 1.15;
/** Grades differ by under a third; past this the litres or the amount is mistyped. */
const PRICE_SLACK = 0.45;
const PRICE_WINDOW_MS = 60 * 86_400_000;

export function fillProblems(fills: readonly FuelFill[], tankLitres?: number | null): Map<string, FillProblem> {
  const out = new Map<string, FillProblem>();
  const copies = duplicateFills(fills);
  const priced = fills.filter((f) => !copies.has(f.id) && f.totalMinor && f.litres > 0);
  for (const f of fills) {
    if (copies.has(f.id)) out.set(f.id, 'duplicate');
    else if (tankLitres && f.litres > tankLitres * CAPACITY_SLACK) out.set(f.id, 'overCapacity');
    else if (f.totalMinor && f.litres > 0) {
      // Its own price is in the median, so one bad fill cannot make two good ones look wrong.
      const near = priced
        .filter((o) => Math.abs(o.filledAt.getTime() - f.filledAt.getTime()) <= PRICE_WINDOW_MS)
        .map((o) => (o.totalMinor as number) / o.litres)
        .sort((a, b) => a - b);
      if (near.length < 3) continue;
      const middle = Math.floor(near.length / 2);
      const usual = near.length % 2 ? near[middle] : (near[middle - 1] + near[middle]) / 2;
      if (Math.abs(f.totalMinor / f.litres - usual) > usual * PRICE_SLACK) out.set(f.id, 'price');
    }
  }
  return out;
}

/**
 * What one litre more or less at the click-off does to a tank. Pumps stop at
 * different points, which barely moves a 40 L tank and moves a 12 L one by a
 * tenth; null when it is too small to mention.
 */
export function clickOffSpread(window: TankWindow): { low: number; high: number } | null {
  if (window.litres <= 1 || window.litres >= 20) return null;
  return { low: window.distance / (window.litres + 1), high: window.distance / (window.litres - 1) };
}

/** Headline numbers for one vehicle. Every field is null when unknowable. */
export interface FuelStats {
  /** Complete tank-to-tank windows found. Zero until the second full tank. */
  windowCount: number;
  /** The most recent window's efficiency — "this tank". */
  latestEfficiency: number | null;
  /**
   * Distance ÷ litres across every window.
   *
   * Weighted by distance rather than an average of the per-window figures: a
   * 40 km window and a 600 km one are not equally informative, and averaging
   * the ratios lets a single short tank swing the lifetime number.
   */
  averageEfficiency: number | null;
  bestEfficiency: number | null;
  worstEfficiency: number | null;
  /**
   * When the best and worst tanks happened.
   *
   * Carried alongside the figures because a bare "best 23.0" invites the
   * question "when was that?" — and the answer is what makes the number
   * actionable: a best tank from eight months ago says something different
   * about the vehicle than one from last week.
   */
  bestAt: Date | null;
  worstAt: Date | null;
  /** The window the average covers, so the figure has a stated period. */
  firstAt: Date | null;
  latestAt: Date | null;
  /** Distance covered across measured windows. */
  totalDistance: number;
  /** Litres burned across measured windows. */
  totalLitres: number;
  /** Every litre ever logged, windows or not — what the driver has bought. */
  litresLogged: number;
  /** What every logged litre cost, when every fill was priced. */
  costLoggedMinor: Minor | null;
  /** Spend across measured windows, when every fill in them was priced. */
  totalCostMinor: Minor | null;
  /** Cost per unit distance, from every window that is fully priced. */
  costPerDistanceMinor: Minor | null;
  pricedWindowCount: number;
  /** Real fills, a copy typed twice counted once. */
  fillCount: number;
  /** Highest odometer seen — the vehicle's current reading. */
  latestOdometer: number | null;
  /** Most recent fill, by odometer. */
  latestFill: FuelFill | null;
}

export function fuelStats(fills: readonly FuelFill[]): FuelStats {
  const ordered = countedFills(fills);
  const allWindows = tankWindows(fills);
  const doubts = doubtfulTanks(allWindows);
  const windows = allWindows.filter((w) => !isImpossible(w));

  const totalDistance = windows.reduce((sum, w) => sum + w.distance, 0);
  const totalLitres = windows.reduce((sum, w) => sum + w.litres, 0);
  const litresLogged = ordered.reduce((sum, f) => sum + f.litres, 0);

  // Null as soon as ONE window is unpriced: a partial total presented as the
  // whole would understate spend, which is worse than saying "not yet known".
  // No windows is "not known", not a spend of zero.
  const totalCostMinor = windows.length === 0 || windows.some((w) => w.costMinor === null)
    ? null
    : windows.reduce((sum, w) => sum + (w.costMinor ?? 0), 0);

  // A tank that cannot be real is not a record. Totals keep it: its litres were still burned.
  const believable = windows.filter((w) => !doubts.has(w.id));
  const best = believable.length > 0
    ? believable.reduce((a, b) => (b.efficiency > a.efficiency ? b : a))
    : null;
  const worst = believable.length > 0
    ? believable.reduce((a, b) => (b.efficiency < a.efficiency ? b : a))
    : null;

  const priced = windows.filter((w) => w.costMinor !== null);
  const pricedDistance = priced.reduce((sum, w) => sum + w.distance, 0);
  const pricedCost = priced.reduce((sum, w) => sum + (w.costMinor ?? 0), 0);

  return {
    windowCount: windows.length,
    latestEfficiency: windows.length > 0 ? windows[windows.length - 1].efficiency : null,
    averageEfficiency: totalLitres > 0 ? totalDistance / totalLitres : null,
    bestEfficiency: best?.efficiency ?? null,
    worstEfficiency: worst?.efficiency ?? null,
    bestAt: best?.to ?? null,
    worstAt: worst?.to ?? null,
    firstAt: windows.length > 0 ? windows[0].from : null,
    latestAt: windows.length > 0 ? windows[windows.length - 1].to : null,
    totalDistance,
    totalLitres,
    litresLogged,
    costLoggedMinor:
      ordered.length === 0 || ordered.some((f) => !f.totalMinor)
        ? null
        : ordered.reduce((sum, f) => sum + (f.totalMinor ?? 0), 0),
    totalCostMinor,
    // From the priced tanks alone: both halves of the ratio cover the same driving.
    costPerDistanceMinor:
      pricedDistance > 0 ? Math.round(pricedCost / pricedDistance) : null,
    pricedWindowCount: priced.length,
    fillCount: ordered.length,
    latestOdometer: ordered.length > 0 ? ordered[ordered.length - 1].odometer : null,
    latestFill: ordered.length > 0 ? ordered[ordered.length - 1] : null,
  };
}

/**
 * Litres per 100 distance-units, the other way people read economy.
 *
 * Europe quotes L/100km and inverts the "bigger is better" relationship, so
 * both are offered rather than assuming which one the user thinks in.
 */
export function litresPer100(efficiency: number | null): number | null {
  if (efficiency === null || efficiency <= 0) return null;
  return 100 / efficiency;
}

/** A service record, reduced to what the due-date maths needs. */
export interface ServiceRecord {
  id: string;
  servicedAt: Date;
  odometer?: number | null;
  nextDueOdometer?: number | null;
  nextDueDate?: Date | null;
}

/** How close a service is to being due, for the reminder row. */
export interface ServiceDue {
  id: string;
  /** Distance still to run before it is due; null when not distance-based. */
  distanceRemaining: number | null;
  /** Days until due; null when not date-based. Negative once overdue. */
  daysRemaining: number | null;
  /** True when either measure has passed. */
  overdue: boolean;
}

/**
 * Work out what is due, from whichever measure the record carries.
 *
 * Both may be set — "every 5,000 km or 6 months, whichever comes first" is how
 * every service book words it — so whichever arrives sooner wins, and either
 * alone is enough to raise the warning.
 */
export function serviceDue(
  record: ServiceRecord,
  currentOdometer: number | null,
  today = new Date(),
): ServiceDue {
  const distanceRemaining =
    record.nextDueOdometer != null && currentOdometer != null
      ? record.nextDueOdometer - currentOdometer
      : null;

  const daysRemaining =
    record.nextDueDate != null
      ? Math.ceil((record.nextDueDate.getTime() - today.getTime()) / 86_400_000)
      : null;

  return {
    id: record.id,
    distanceRemaining,
    daysRemaining,
    overdue: (distanceRemaining !== null && distanceRemaining <= 0) ||
      (daysRemaining !== null && daysRemaining <= 0),
  };
}

/**
 * Distance driven since the last service that recorded an odometer.
 *
 * Null when no service has one, which is the common case early on — a reminder
 * that cannot be computed should read as absent rather than as zero.
 */
export function distanceSinceService(
  services: readonly ServiceRecord[],
  currentOdometer: number | null,
): number | null {
  if (currentOdometer == null) return null;

  const withOdometer = services
    .filter((s): s is ServiceRecord & { odometer: number } => s.odometer != null)
    .sort((a, b) => b.odometer - a.odometer);

  if (withOdometer.length === 0) return null;

  const distance = currentOdometer - withOdometer[0].odometer;
  return distance >= 0 ? distance : null;
}
