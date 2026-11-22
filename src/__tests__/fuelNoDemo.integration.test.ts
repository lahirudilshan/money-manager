import './harness/nativeMocks';
import { describe, expect, it } from 'vitest';

describe('switching on Fuel & vehicles', () => {
  it('starts empty: no demo vehicle to pick for a real payment', async () => {
    (await import('~/db/client')).initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const { vehicleRepo, fuelEntryRepo } = await import('~/db/repositories');
    useAppStore.getState().refresh();
    useAppStore.getState().setMiniAppEnabled('fuel', true);
    expect(vehicleRepo.all()).toEqual([]);
    expect(fuelEntryRepo.all()).toEqual([]);
  });
});
