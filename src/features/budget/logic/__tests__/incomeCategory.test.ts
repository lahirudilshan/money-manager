import { describe, expect, it } from 'vitest';
import { isIncomeCategory, isIncomeColor, planIncomeCategory } from '../incomeCategory';

const cat = (id: string, name: string, color = '#0E9F6E', sortOrder = 0) => ({ id, name, color, sortOrder });

describe('planIncomeCategory', () => {
  it('leaves an empty (pre-onboarding) board alone', () => {
    expect(planIncomeCategory([], [])).toEqual({ create: false, recolorId: null, reorder: null });
  });

  it('creates Income when the board has none', () => {
    const plan = planIncomeCategory([cat('h', 'Housing')], [{ categoryId: 'h', type: 'expense' }]);
    expect(plan.create).toBe(true);
  });

  it('moves Income to the top and recolours a red one', () => {
    const plan = planIncomeCategory(
      [cat('h', 'Housing'), cat('i', 'Income', '#DC2626', 1)],
      [{ categoryId: 'h', type: 'expense' }],
    );
    expect(plan).toEqual({ create: false, recolorId: 'i', reorder: ['i', 'h'] });
  });

  it('treats an all-income group as the Income category', () => {
    const lines = [{ categoryId: 'm', type: 'income' as const }];
    expect(isIncomeCategory(cat('m', 'My money'), lines)).toBe(true);
    expect(planIncomeCategory([cat('m', 'My money', '#0F6FDE')], lines)).toEqual({
      create: false,
      recolorId: null,
      reorder: null,
    });
  });
});

describe('isIncomeColor', () => {
  it('accepts greens and blues, rejects reds, oranges and greys', () => {
    expect(isIncomeColor('#0E9F6E')).toBe(true);
    expect(isIncomeColor('#0F6FDE')).toBe(true);
    expect(isIncomeColor('#DC2626')).toBe(false);
    expect(isIncomeColor('#F97316')).toBe(false);
    expect(isIncomeColor('#777777')).toBe(false);
  });
});
