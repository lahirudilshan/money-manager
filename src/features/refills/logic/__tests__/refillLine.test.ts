import { describe, expect, it } from 'vitest';
import { rankLinesFor } from '~/features/refills/logic/refillLine';

const categories = [
  { id: 'living', name: 'Living' },
  { id: 'vehicle', name: 'Vehicle' },
];

describe('rankLinesFor', () => {
  it('falls back to Living › Other and offers a new line', () => {
    const lines = [
      { id: 'groc', name: 'Groceries (home food)', categoryId: 'living' },
      { id: 'other', name: 'Other', categoryId: 'living' },
      { id: 'fuel', name: 'Fuel', categoryId: 'vehicle' },
    ];
    const r = rankLinesFor('Gas cylinder', lines, categories);
    expect(r.best?.id).toBe('other');
    expect(r.exact).toBe(false);
    expect(r.homeCategory?.id).toBe('living');
    expect(r.all[0].id).toBe('other');
  });

  it('picks a line named for the item and does not offer a duplicate', () => {
    const lines = [
      { id: 'other', name: 'Other', categoryId: 'living' },
      { id: 'gas', name: 'Gas cylinder', categoryId: 'living' },
    ];
    const r = rankLinesFor('Gas cylinder', lines, categories);
    expect(r.best?.id).toBe('gas');
    expect(r.exact).toBe(true);
  });

  it('a partial name match still leads', () => {
    const r = rankLinesFor('Gas cylinder', [
      { id: 'other', name: 'Other', categoryId: 'living' },
      { id: 'gas', name: 'Cooking gas', categoryId: 'living' },
    ], categories);
    expect(r.best?.id).toBe('gas');
    expect(r.exact).toBe(false);
  });
});
