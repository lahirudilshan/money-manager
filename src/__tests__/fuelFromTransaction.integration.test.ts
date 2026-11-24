import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A fuel payment from Smart Detect or manual entry into Fuel & vehicles, on
 * the real store and a real SQLite database.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let repos: typeof import('~/db/repositories');
let charges: typeof import('~/features/fuel/services/fuelCharges');
let INBOX: string;
const S = () => store.useAppStore.getState();
let car = '';
let bike = '';
let fuel = '';
let groceries = '';
let monthlyFuel = '';

function deliver(amount: string, day: string, at = '10:15') {
  const raw = `LKR ${amount} debited from AC XXXXXXXX4321 as POS TXN on ${day} Nov 2026 ${at} at TEST FUEL MART COLOMBO. Avl Bal 90,000.00 Call 94112448888 for info`;
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, `${raw}\n`);
  S().drainSmsInbox();
  S().loadSmsDrafts();
  const draft = S().smsDrafts.find((d) => d.parsed.raw.includes(amount));
  expect(draft, amount).toBeDefined();
  return { id: draft!.id, raw: draft!.parsed.raw };
}
const paid = (rupees: number) => repos.transactionRepo.all().find((t) => t.amountMinor === rs(rupees))!;
const waiting = (rupees: number) => charges.pendingFuelCharges().find((c) => c.transaction.amountMinor === rs(rupees));

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-22T12:00:00'));
  const client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  repos = await import('~/db/repositories');
  charges = await import('~/features/fuel/services/fuelCharges');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-11');
  const account = S().addCard({ nickname: 'Everyday', bankId: 'ndb', bankName: 'NDB', isCard: false, accountNumber: '100000004321', last4: '4321', sortOrder: 0 } as never);
  const category = S().addCategory({ name: 'Getting about', cardId: account.id, icon: 'car-outline' } as never).id;
  const add = (name: string, frequency: string) =>
    S().addSubcategory({ name, categoryId: category, plannedMinor: rs(20_000), frequency } as never).id;
  fuel = add('Fuel', 'ongoing');
  groceries = add('Groceries', 'ongoing');
  monthlyFuel = add('Generator diesel', 'monthly');
  car = S().addVehicle({ name: 'Family car', kind: 'car', fuelType: 'petrol' } as never).id;
  bike = S().addVehicle({ name: 'Scooter', kind: 'bike', fuelType: 'petrol' } as never).id;
});

describe('with Fuel & vehicles off', () => {
  it('a fuel message is just a transaction, with its note untouched', () => {
    const d = deliver('3,111.00', '02');
    S().confirmDraft(d.id, { subcategoryId: fuel, fuel: { vehicleId: car } });
    expect(paid(3111)).toMatchObject({ vehicleId: null, note: d.raw });
    expect(repos.fuelEntryRepo.all()).toEqual([]);
  });
});

describe('with Fuel & vehicles on', () => {
  beforeAll(() => S().setMiniAppEnabled('fuel', true));

  it('offers what was logged while it was off', () => {
    expect(waiting(3111)).toBeDefined();
  });

  it('a chosen vehicle goes in the note and waits to be completed', () => {
    const d = deliver('4,222.00', '04');
    S().confirmDraft(d.id, { subcategoryId: fuel, fuel: { vehicleId: bike } });
    expect(paid(4222).vehicleId).toBe(bike);
    expect(paid(4222).note).toBe(`Vehicle: Scooter · Bike · Petrol\n${d.raw}`);
    expect(waiting(4222)?.transaction.vehicleId).toBe(bike);
    // Smart Detect still finds the message under the vehicle line.
    expect(repos.smsInboxRepo.confirmedWithLine().find((r) => r.raw === d.raw)?.subcategoryId).toBe(fuel);
  });

  it('meter and litres at log time make the fill-up there and then, once', () => {
    const d = deliver('5,333.00', '06');
    const choice = { vehicleId: car, fill: { odometer: 12000, litres: 12.5, isFullTank: true } };
    S().confirmDraft(d.id, { subcategoryId: fuel, fuel: choice });
    const row = paid(5333);
    S().setTransactionFuel(row.id, choice);
    const fills = repos.fuelEntryRepo.all().filter((f) => f.transactionId === row.id);
    expect(fills).toHaveLength(1);
    expect(fills[0]).toMatchObject({ vehicleId: car, odometer: 12000, litres: 12.5, totalMinor: rs(5333) });
    expect(fills[0].filledAt.getDate()).toBe(6);
    expect(paid(5333).note).toContain('12,000 km · 12.5 L');
    expect(waiting(5333)).toBeUndefined();
  });

  it('a fill-up typed first is linked, not logged twice', () => {
    const typed = repos.fuelEntryRepo.create({ vehicleId: bike, filledAt: new Date('2026-11-09T08:00:00'), odometer: 800, litres: 4, totalMinor: rs(6440) });
    const d = deliver('6,444.00', '09');
    S().confirmDraft(d.id, { subcategoryId: fuel });
    expect(waiting(6444)?.match?.id).toBe(typed.id);
    const before = repos.fuelEntryRepo.all().length;
    S().setTransactionFuel(paid(6444).id, { vehicleId: bike, linkFillId: typed.id });
    expect(repos.fuelEntryRepo.all()).toHaveLength(before);
    expect(repos.fuelEntryRepo.byId(typed.id)?.transactionId).toBe(paid(6444).id);
    // The slip's own figure is the user's, and stays.
    expect(repos.fuelEntryRepo.byId(typed.id)?.totalMinor).toBe(rs(6440));
    expect(waiting(6444)).toBeUndefined();
  });

  it('a split counts only its fuel part', () => {
    const d = deliver('7,555.00', '11');
    S().confirmDraft(d.id, {
      subcategoryId: fuel,
      splits: [{ subcategoryId: fuel, amountMinor: rs(7000) }, { subcategoryId: groceries, amountMinor: rs(555) }],
      fuel: { vehicleId: car, fill: { odometer: 12200, litres: 14, isFullTank: true } },
    });
    expect(repos.fuelEntryRepo.byTransaction(paid(7555).id)?.totalMinor).toBe(rs(7000));
  });

  it('correcting the amount carries into its fill-up', () => {
    const id = paid(5333).id;
    S().updateTransaction(id, { amountMinor: rs(5300) });
    expect(repos.fuelEntryRepo.byTransaction(id)?.totalMinor).toBe(rs(5300));
  });

  it('a corrected payment date carries into its fill-up and refreshes the fuel screens', () => {
    const id = paid(5300).id;
    const vehicles = S().vehicles;
    S().updateTransaction(id, { date: new Date('2026-11-05T18:30:00') });
    expect(repos.fuelEntryRepo.byTransaction(id)?.filledAt).toEqual(new Date('2026-11-05T18:30:00'));
    expect(S().vehicles).not.toBe(vehicles);
  });

  it('deleting the fill-up puts the payment back to complete', () => {
    const id = paid(5300).id;
    repos.fuelEntryRepo.remove(repos.fuelEntryRepo.byTransaction(id)!.id);
    charges.syncFuelNote(id);
    expect(waiting(5300)).toBeDefined();
    expect(paid(5300).note).not.toContain('12.5 L');
  });

  it('two tanks on a monthly line stay two payments', () => {
    S().logTransaction(monthlyFuel, { status: 'paid', actualMinor: rs(1000), date: new Date('2026-11-03T09:00:00') });
    S().addTransaction({ subcategoryId: monthlyFuel, name: 'Diesel', amountMinor: rs(2000), date: new Date('2026-11-12T09:00:00'), keepOthers: true });
    const month = repos.transactionRepo.bySubcategoryPeriod(monthlyFuel, '2026-11');
    expect(month.map((t) => t.amountMinor).sort((a, b) => a - b)).toEqual([rs(1000), rs(2000)]);
  });

  it('correcting the one tank on a monthly line edits it, keeping its fill-up', () => {
    const date = new Date('2026-10-08T09:00:00');
    const pay = (rupees: number, extra: object = {}) =>
      S().addTransaction({ subcategoryId: monthlyFuel, name: 'Diesel', amountMinor: rs(rupees), date, ...extra });
    pay(2500, { keepOthers: true, fuel: { vehicleId: car, fill: { odometer: 12400, litres: 9, isFullTank: true } } });
    const { id } = paid(2500);
    pay(2600, { keepOthers: false });
    expect(repos.transactionRepo.bySubcategoryPeriod(monthlyFuel, '2026-10')).toHaveLength(1);
    expect(paid(2600)).toMatchObject({ id, vehicleId: car });
    expect(repos.fuelEntryRepo.byTransaction(id)?.totalMinor).toBe(rs(2600));
  });

  it('manual entry takes a vehicle too', () => {
    S().addTransaction({ subcategoryId: fuel, name: 'Cash fuel', amountMinor: rs(900), date: new Date(), fuel: { vehicleId: bike } });
    expect(paid(900).note).toBe('Vehicle: Scooter · Bike · Petrol');
    expect(waiting(900)).toBeDefined();
  });

  it('"not a fill-up" leaves the list, and choosing a vehicle brings it back', () => {
    const id = paid(3111).id;
    charges.skipFuelCharge(id);
    expect(waiting(3111)).toBeUndefined();
    S().setTransactionFuel(id, { vehicleId: car });
    expect(waiting(3111)).toBeDefined();
  });

  it('groceries never wait for a meter reading', () => {
    S().addTransaction({ subcategoryId: groceries, name: 'Keells', amountMinor: rs(1234), date: new Date() });
    expect(waiting(1234)).toBeUndefined();
  });

  it('vehicle, skip and link survive a backup and a sync merge', async () => {
    S().addTransaction({ subcategoryId: fuel, name: 'Can', amountMinor: rs(456), date: new Date() });
    charges.skipFuelCharge(paid(456).id);
    const snapshot = () => ({
      payments: repos.transactionRepo.all().map((t) => `${t.id} ${t.vehicleId} ${t.fuelSkipped} ${t.note}`).sort(),
      fills: repos.fuelEntryRepo.all().map((f) => `${f.id} ${f.transactionId}`).sort(),
    });
    const before = snapshot();
    const backup = await import('~/features/backup/logic/backup');
    const repo = await import('~/features/backup/logic/backupRepo');
    const file = backup.parseSnapshot(backup.serialiseSnapshot(repo.exportSnapshot('test', { parts: backup.ALL_PARTS })))!;
    expect(repo.restoreSnapshot(file, backup.ALL_PARTS).ok).toBe(true);
    expect(snapshot()).toEqual(before);
    expect(repo.applyMerged(repo.exportForSync())).toMatchObject({ ok: true });
    expect(snapshot()).toEqual(before);
  });
});
