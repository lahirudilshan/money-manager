import { describe, expect, it } from 'vitest';
import { proposalForHint } from '../hintCatalog';
import { guessCategories } from '../merchantSignals';
import { inferCategoryHint } from '../smsCategoryHints';

/**
 * "AUTO CARE SUPER CENTER" was proposed as Groceries: the generic word
 * "super" is a supermarket signal, and nothing knew a car-care shop.
 */
const RAW =
  'Dear MR M N LAHIRU DILSHAN,LKR 5,500.00 Debited from your A/c XXXXXXXX5891 on 05/12/2026 at 17:02.AvlBal LKR 309,072.15. @ AUTO CARE SUPER CENTRE COLOMBO 10. ATM POS Transaction.Thank you for banking with us.Call Centre 1972.';

describe('a car-care shop', () => {
  it('is vehicle service, not groceries', () => {
    expect(inferCategoryHint(RAW)).toBe('vehicle');
    const [best] = guessCategories({ merchant: 'AUTO CARE SUPER CENTRE COLOMBO 10', raw: RAW, direction: 'debit' });
    expect(best.category).toBe('vehicle');
  });

  it('proposes the Service & repairs line', () => {
    expect(proposalForHint('vehicle')?.subcategory.name).toBe('Service & repairs');
  });

  it('recognises the usual car-care names', () => {
    for (const name of ['Lanka Auto Parts', 'Kelani Tyres', 'Ruwan Motors', 'Quick Service Centre', 'Spare Parts Hub']) {
      expect(inferCategoryHint(name), name).toBe('vehicle');
    }
  });

  it('leaves real supermarkets and AUTO DEBIT alone', () => {
    expect(inferCategoryHint('KEELLS SUPER - SINHARAMUL')).toBe('groceries');
    expect(inferCategoryHint('AUTO DEBIT Dialog postpaid bill')).not.toBe('vehicle');
  });
});
