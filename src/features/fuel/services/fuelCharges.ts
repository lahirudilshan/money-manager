/**
 * Fuel payments joined to vehicles and fill-ups. Kept out of `logic/` because
 * it reads and writes the database.
 */

import { fuelEntryRepo, subcategoryRepo, transactionRepo, transactionSplitRepo, vehicleRepo } from '~/db/repositories';
import type { FuelEntry, Transaction } from '~/db/schema';
import {
  fuelShare,
  isFuelLine,
  matchFills,
  namesFuel,
  stationIn,
  withVehicleNote,
  type Reading,
} from '~/features/fuel/logic/fuelCharge';
import { withMaintenanceCheck } from '~/features/fuel/services/maintenanceReminders';

/** What was chosen when the payment was logged or edited. */
export interface FuelChoice {
  /** null clears the vehicle. */
  vehicleId: string | null;
  /** Set when the meter and litres were typed there and then. */
  fill?: (Reading & { isFullTank: boolean }) | null;
  /** An existing fill-up this payment paid for. */
  linkFillId?: string | null;
}

export interface FuelCharge {
  transaction: Transaction;
  /** The fuel part of it, when the payment was split. */
  amountMinor: number;
  /** A fill-up already typed that looks like this payment. */
  match: FuelEntry | null;
}

const fuelLineIds = () => new Set(subcategoryRepo.all().filter(isFuelLine).map((line) => line.id));

/** What this payment spent on fuel. */
export function fuelAmountOf(transaction: Transaction): number {
  return fuelShare(transaction.amountMinor, transactionSplitRepo.byTransaction(transaction.id), fuelLineIds());
}

/** Fuel payments with no fill-up yet, newest first. */
export function pendingFuelCharges(): FuelCharge[] {
  const fills = fuelEntryRepo.all();
  const linked = new Set(fills.map((f) => f.transactionId).filter(Boolean));
  const lines = fuelLineIds();
  const open = transactionRepo.all().filter((t) => t.amountMinor > 0 && !t.fuelSkipped && !linked.has(t.id));
  const splits = transactionSplitRepo.byTransactions(open.map((t) => t.id));

  const charges = open
    .filter((t) => {
      if (t.vehicleId) return true;
      const parts = splits.get(t.id) ?? [];
      // A split says itself which lines it paid for.
      if (parts.length) return parts.some((p) => lines.has(p.subcategoryId));
      return lines.has(t.subcategoryId) || namesFuel(t.name);
    })
    .map((t) => ({ transaction: t, amountMinor: fuelShare(t.amountMinor, splits.get(t.id) ?? [], lines) }))
    .sort((a, b) => b.transaction.date.getTime() - a.transaction.date.getTime());

  const matches = matchFills(
    charges.map(({ transaction, amountMinor }) => ({
      id: transaction.id,
      amountMinor,
      date: transaction.date,
      vehicleId: transaction.vehicleId,
    })),
    fills,
  );
  return charges.map((c) => ({ ...c, match: matches.get(c.transaction.id) ?? null }));
}

/** Write the vehicle and reading into the payment's note, from what is saved now. */
export function syncFuelNote(transactionId: string): void {
  const transaction = transactionRepo.byId(transactionId);
  if (!transaction) return;
  const fill = fuelEntryRepo.byTransaction(transactionId);
  const vehicleId = fill?.vehicleId ?? transaction.vehicleId;
  const vehicle = vehicleId ? vehicleRepo.all().find((v) => v.id === vehicleId) : undefined;
  const note = withVehicleNote(transaction.note, vehicle ?? null, fill);
  if (note !== transaction.note) transactionRepo.update(transactionId, { note });
}

/** Attach the choice to a payment. Writing it twice never makes a second fill-up. */
export function applyFuelChoice(transactionId: string, choice: FuelChoice): void {
  const transaction = transactionRepo.byId(transactionId);
  if (!transaction) return;

  let vehicleId = choice.vehicleId;
  const existing = fuelEntryRepo.byTransaction(transactionId);
  const linking = !existing && choice.linkFillId ? fuelEntryRepo.byId(choice.linkFillId) : null;

  if (existing) {
    // Once there is a fill-up, it decides the vehicle.
    vehicleId = existing.vehicleId;
  } else if (linking && !linking.transactionId) {
    fuelEntryRepo.update(linking.id, { transactionId });
    vehicleId = linking.vehicleId;
  } else if (vehicleId && choice.fill) {
    const vehicle = vehicleRepo.all().find((v) => v.id === vehicleId);
    if (vehicle) {
      const total = fuelAmountOf(transaction);
      const { odometer, litres, isFullTank } = choice.fill;
      withMaintenanceCheck(vehicle, () => {
        fuelEntryRepo.create({
          vehicleId: vehicle.id,
          transactionId,
          filledAt: transaction.date,
          odometer,
          litres,
          isFullTank,
          totalMinor: total,
          pricePerLitreMinor: Math.round(total / litres),
          station: stationIn(`${transaction.name} ${transaction.note ?? ''}`),
        });
      });
    }
  }

  transactionRepo.update(transactionId, {
    vehicleId,
    // Picking a vehicle takes back an earlier "not a fill-up".
    ...(vehicleId ? { fuelSkipped: null } : {}),
  });
  syncFuelNote(transactionId);
}

/** "Not a fill-up": stays a plain transaction. */
export function skipFuelCharge(transactionId: string): void {
  transactionRepo.update(transactionId, { fuelSkipped: true, vehicleId: null });
  syncFuelNote(transactionId);
}

/**
 * Run an edit to a payment and carry a changed amount to its fill-up. A fill-up
 * whose total was typed differently (a slip rounded by a few rupees) is left.
 */
export function keepFillTotal(transactionId: string, write: () => void): void {
  const fill = fuelEntryRepo.byTransaction(transactionId);
  const before = fill ? transactionRepo.byId(transactionId) : null;
  const follows = Boolean(fill && before && fill.totalMinor === fuelAmountOf(before));
  write();
  if (!fill || !follows) return;
  const after = transactionRepo.byId(transactionId);
  if (!after) return;
  const total = fuelAmountOf(after);
  if (total <= 0 || total === fill.totalMinor) return;
  fuelEntryRepo.update(fill.id, { totalMinor: total, pricePerLitreMinor: Math.round(total / fill.litres) });
}
