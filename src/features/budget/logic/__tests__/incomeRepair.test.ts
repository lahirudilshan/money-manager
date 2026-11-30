import { describe, expect, it } from 'vitest';
import { planIncomeRepair } from '~/features/budget/logic/incomeCategory';
import { summariseCategory } from '~/features/budget/logic/planning';

// The user's board on 2026-11-29: salary declared only in `incomes`, its USD
// arrival filed on Interest, and own-money transfers sitting in Income.
const salary = { id: 'inc', name: 'Salary', amountMinor: 75_000_000, cardId: 'ndb', foreignAmount: 2500, icon: 'wallet-outline' };
const lines = [
  { id: 'interest', name: 'Interest / dividends', type: 'income' as const, categoryId: 'g' },
  { id: 'xfer', name: 'Bank transfers in', type: 'income' as const, categoryId: 'g' },
  { id: 'food', name: 'Groceries', type: 'expense' as const, categoryId: 'living' },
];
const transactions = [
  { id: 'swift', subcategoryId: 'interest', amountMinor: 82_037_500, foreignAmountMinor: 250_000 },
  { id: 'int', subcategoryId: 'interest', amountMinor: 212_313, foreignAmountMinor: 647 },
  { id: 'cefts', subcategoryId: 'xfer', amountMinor: 29_500_000, foreignAmountMinor: null },
];
const rules = [
  { id: 'r-swift', pattern: 'xfer:7427:250000', subcategoryId: 'interest' },
  { id: 'r-int', pattern: 'interest capitalise', subcategoryId: 'interest' },
  { id: 'r-cefts', pattern: 'xfer:6796:29500000', subcategoryId: 'xfer' },
];

describe('planIncomeRepair', () => {
  it('gives the salary its line, moves its arrival and rule, and archives transfers in', () => {
    const plan = planIncomeRepair({ incomeCategoryId: 'g', incomes: [salary], lines, transactions, rules });
    expect(plan.createLines).toEqual([
      { incomeId: 'inc', name: 'Salary', plannedMinor: 75_000_000, cardId: 'ndb', icon: 'wallet-outline' },
    ]);
    expect(plan.moveTxns).toEqual([{ txnId: 'swift', incomeId: 'inc' }]);
    expect(plan.moveRules).toEqual([{ ruleId: 'r-swift', incomeId: 'inc' }]);
    expect(plan.archiveLines).toEqual(['xfer']);
    expect(plan.dropRules).toEqual(['r-cefts']);
  });

  it('creates nothing when the salary line already exists', () => {
    const withSalary = [...lines, { id: 'sal', name: 'salary', type: 'income' as const, categoryId: 'g' }];
    const plan = planIncomeRepair({ incomeCategoryId: 'g', incomes: [salary], lines: withSalary, transactions, rules });
    expect(plan.createLines).toEqual([]);
    expect(plan.moveTxns).toEqual([{ txnId: 'swift', incomeId: 'inc' }]);
  });
});

describe('summariseCategory on an income-only category', () => {
  it('reports expected and received from the income lines', () => {
    const summary = summariseCategory(
      [
        { id: 'a', type: 'income', plannedMinor: 75_000_000, actualMinor: 82_037_500, frequency: 'monthly', status: 'pending' },
        { id: 'b', type: 'income', plannedMinor: 0, actualMinor: 212_313, frequency: 'monthly', status: 'pending' },
        { id: 'c', type: 'income', plannedMinor: 5_000_000, actualMinor: null, frequency: 'monthly', status: 'pending' },
      ] as never,
      0,
    );
    expect(summary.plannedTotalMinor).toBe(0);
    expect(summary.income).toEqual({ expectedMinor: 80_000_000, receivedMinor: 82_249_813, received: 2, lineCount: 3 });
  });
});
