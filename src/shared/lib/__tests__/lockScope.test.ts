import { describe, expect, it } from 'vitest';
import {
  areaForRoute,
  isAreaLocked,
  lockedAreas,
  parseLockAreas,
  parseLockScope,
  serializeLockAreas,
  weakensLock,
} from '../lockPolicy';

describe('areaForRoute', () => {
  it('maps mini-app routes to their add-on', () => {
    expect(areaForRoute('mini/health/index')).toBe('health');
    expect(areaForRoute('mini/cycle/day')).toBe('cycle');
    expect(areaForRoute('/mini/documents/file')).toBe('documents');
  });
  it('maps settings tab and settings screens to settings', () => {
    expect(areaForRoute('settings')).toBe('settings');
    expect(areaForRoute('settings/backup')).toBe('settings');
  });
  it('treats money screens and tabs as money', () => {
    for (const r of ['index', 'cards', 'account/[id]', 'transaction/new', 'sms/index', 'ask']) {
      expect(areaForRoute(r)).toBe('money');
    }
  });
  it('never locks onboarding or the tabs wrapper', () => {
    expect(areaForRoute('onboarding')).toBeNull();
    expect(areaForRoute('onboarding/plan')).toBeNull();
    expect(areaForRoute('(tabs)')).toBeNull();
  });
  it('sends share-sheet intake to its add-on', () => {
    expect(areaForRoute('save-file')).toBe('documents');
    expect(areaForRoute('save-link')).toBe('links');
  });
});

describe('scope parsing', () => {
  it('defaults to the whole app', () => {
    expect(parseLockScope(null)).toBe('all');
    expect(parseLockScope('junk')).toBe('all');
    expect(parseLockScope('private')).toBe('private');
  });
  it('drops unknown areas and round-trips', () => {
    const areas = parseLockAreas('health,gone,money,health');
    expect(areas).toEqual(['health', 'money']);
    expect(parseLockAreas(serializeLockAreas(areas))).toEqual(['money', 'health']);
  });
});

describe('isAreaLocked', () => {
  it('whole app locks everything', () => {
    expect(isAreaLocked('all', [], 'money')).toBe(true);
  });
  it('private locks only the private areas', () => {
    expect(isAreaLocked('private', [], 'health')).toBe(true);
    expect(isAreaLocked('private', [], 'money')).toBe(false);
  });
  it('custom locks exactly the ticked areas', () => {
    expect(isAreaLocked('custom', ['fuel'], 'fuel')).toBe(true);
    expect(isAreaLocked('custom', ['fuel'], 'health')).toBe(false);
    expect(lockedAreas('custom', [])).toEqual([]);
  });
  it('never locks a route with no area', () => {
    expect(isAreaLocked('all', [], null)).toBe(false);
  });
});

describe('weakensLock', () => {
  it('leaving whole-app mode weakens even if every area is ticked', () => {
    expect(
      weakensLock({ scope: 'all', areas: [] }, { scope: 'custom', areas: lockedAreas('all', []) }),
    ).toBe(true);
  });
  it('dropping an area weakens; adding one does not', () => {
    expect(
      weakensLock({ scope: 'custom', areas: ['health', 'fuel'] }, { scope: 'custom', areas: ['health'] }),
    ).toBe(true);
    expect(
      weakensLock({ scope: 'private', areas: [] }, { scope: 'custom', areas: ['health', 'cycle', 'documents', 'fuel'] }),
    ).toBe(false);
    expect(weakensLock({ scope: 'private', areas: [] }, { scope: 'all', areas: [] })).toBe(false);
  });
});
