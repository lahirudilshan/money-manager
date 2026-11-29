import { describe, expect, it } from 'vitest';
import catalog from '~/shared/data/learnedCatalog.json';
import {
  SHIPPED_MERCHANTS,
  SHIPPED_TEMPLATES,
  readShippedMerchants,
  readShippedTemplates,
} from '../learnedCatalog';

const KANDY = 'Kandy Rural Bank: Purchase of LKR {amount} at {merchant} on {date|#/#/#} from A/C {account|A#}. Thank you.';

describe('learned catalog shipped in the app', () => {
  it('ships every committed entry — none was dropped as invalid', () => {
    expect(SHIPPED_TEMPLATES.length).toBe(catalog.templates.length);
    expect(SHIPPED_MERCHANTS.length).toBe(catalog.merchants.length);
  });

  it('never ships a digit', () => {
    for (const t of SHIPPED_TEMPLATES) expect(t.skeleton).not.toMatch(/\d/);
  });

  it('drops templates that hold digits, do not compile, or have a bad direction', () => {
    const out = readShippedTemplates([
      { skeleton: KANDY, direction: 'debit', kind: 'purchase', currency: 'LKR' },
      { skeleton: KANDY.replace('Kandy', 'Kandy 2'), direction: 'debit', kind: 'purchase', currency: null },
      { skeleton: 'no slots here at all', direction: 'debit', kind: 'purchase', currency: null },
      { skeleton: KANDY, direction: 'sideways', kind: 'purchase', currency: null },
      'junk',
    ]);
    expect(out.map((t) => t.skeleton)).toEqual([KANDY]);
  });

  it('normalises merchants and drops unknown hints', () => {
    expect(
      readShippedMerchants([
        ['Green Leaf Café', 'groceries'],
        ['ABC', 'casino'],
        ['x'],
      ]),
    ).toEqual([['groceries', 'green leaf caf']]);
  });
});
