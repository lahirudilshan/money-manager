import { describe, expect, it } from 'vitest';
import { isDistantMatch, isFuelLine, matchFills, namesFuel, readReading, stationIn, withVehicleNote } from '../fuelCharge';

const car = { name: 'Car', kind: 'car', fuelType: 'petrol', odometerUnit: 'km' };

describe('fuel charges', () => {
  it('knows fuel lines, and not cooking gas or income', () => {
    expect(['Fuel', 'Petrol / diesel'].every((name) => isFuelLine({ name }))).toBe(true);
    expect(isFuelLine({ name: 'Gas cylinder' })).toBe(false);
    expect(isFuelLine({ name: 'Fuel allowance', type: 'income' })).toBe(false);
    expect(namesFuel('L.I.O.C.FILLING STATION')).toBe(true);
  });

  it('replaces the vehicle line and keeps the rest', () => {
    const once = withVehicleNote('bank text\nline 2', car);
    expect(withVehicleNote(once, { ...car, name: 'Van', kind: 'van' })).toBe('Vehicle: Van · Van · Petrol\nbank text\nline 2');
    expect(withVehicleNote(once, null)).toBe('bank text\nline 2');
  });

  it('needs both readings or neither', () => {
    expect(readReading('', '')).toEqual({ reading: null, error: null });
    expect(readReading('12,345', '33,8').reading).toEqual({ odometer: 12345, litres: 33.8 });
    expect(readReading('12345', '').error).toBeTruthy();
    expect(readReading('12345', '0').error).toBeTruthy();
    expect(readReading('12x', '4').error).toBeTruthy();
  });

  it('offers each fill once, to the nearest payment', () => {
    const at = (d: number) => new Date(2026, 10, d);
    const out = matchFills(
      [{ id: 'a', amountMinor: 1000, date: at(1) }, { id: 'b', amountMinor: 1000, date: at(15) }, { id: 'c', amountMinor: 5000, date: at(15) }],
      [{ id: 'f', vehicleId: 'v', filledAt: at(14), totalMinor: 1000 }],
    );
    expect([...out.keys()]).toEqual(['b']);
  });

  it('flags a match on amount alone', () => {
    const fill = { filledAt: new Date(2026, 9, 28) };
    expect(isDistantMatch(new Date(2026, 9, 11), fill)).toBe(true);
    expect(isDistantMatch(new Date(2026, 9, 27), fill)).toBe(false);
  });

  it('reads the station', () => {
    expect(stationIn('L.I.O.C.FILLING STATION')).toBe('Lanka IOC');
    expect(stationIn('BIOCARE PHARMACY')).toBeNull();
  });
});
