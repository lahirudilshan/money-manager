import { describe, expect, it } from 'vitest';
import { parseSms, type ParsedSms } from '../smsParser';
import { reconcileSms, type BoardSlice } from '../smsReconcile';
import { inferCategoryHint, hintFitsDirection } from '../smsCategoryHints';
import { guessCategories } from '../merchantSignals';
import { amountFit, buildCategoryHistory, historyVotes } from '../categoryHistory';
import { proposalKeyFor, proposalForHint } from '../hintCatalog';

const p = (text: string) => parseSms(text) as ParsedSms;

/** Money moved in from the user's own other account — read as "ATM cash" before. */
const OWN_TOPUP_ATM =
  'LKR 15,000.00 credited to AC XXXXXXXX6796 on 20 Nov 2026 10:12 as ATM Cash Deposit. Avl Bal 25,000.00 Call 94112448888 for info';
const OWN_TOPUP_CEFTS =
  'LKR 15,000.00 credited to AC XXXXXXXX6796 on 21 Nov 2026 09:00 as CEFTS Inward Transfer. Avl Bal 40,000.00 Call 94112448888 for info';
const WITHDRAWAL =
  'LKR 5,000.00 debited from AC XXXXXXXX6796 on 21 Nov 2026 09:00 as ATM Withdrawal. Avl Bal 35,000.00 Call 94112448888 for info';
const KEELLS =
  'LKR 4,250.00 debited from AC XXXXXXXX6796 as POS TXN on 22 Nov 2026 18:01 at KEELLS SUPER NUGEGODA. Avl Bal 30,000.00 Call 94112448888 for info';

const board: BoardSlice = {
  categories: [
    { id: 'g-income', name: 'Income', cardId: null },
    { id: 'g-living', name: 'Living', cardId: null },
  ],
  subcategories: [
    { id: 'salary', name: 'Salary', type: 'income', plannedMinor: 30_000_000, categoryId: 'g-income', cardId: null, loanId: null },
    { id: 'xfer-in', name: 'Bank transfers in', type: 'income', plannedMinor: 0, categoryId: 'g-income', cardId: null, loanId: null },
    { id: 'cash', name: 'Cash / pocket money', type: 'expense', plannedMinor: 2_000_000, categoryId: 'g-living', cardId: null, loanId: null },
    { id: 'groceries', name: 'Groceries (home food)', type: 'expense', plannedMinor: 4_000_000, categoryId: 'g-living', cardId: null, loanId: null },
    { id: 'household', name: 'Household items', type: 'expense', plannedMinor: 1_000_000, categoryId: 'g-living', cardId: null, loanId: null },
  ],
  cards: [],
};

describe('direction gate: money that arrived is never a spend', () => {
  it('spend tags cannot label a credit; income cannot label a debit', () => {
    expect(hintFitsDirection('atm', 'credit')).toBe(false);
    expect(hintFitsDirection('groceries', 'credit')).toBe(false);
    expect(hintFitsDirection('transfer', 'credit')).toBe(true);
    expect(hintFitsDirection('income', 'debit')).toBe(false);
    expect(inferCategoryHint('ATM Cash Deposit', 'credit')).toBeNull();
    expect(inferCategoryHint('ATM Withdrawal', 'debit')).toBe('atm');
  });

  it('the scorer drops spend guesses for a credit', () => {
    const guesses = guessCategories({ merchant: 'ATM', raw: OWN_TOPUP_ATM, direction: 'credit' });
    expect(guesses.map((g) => g.category)).not.toContain('atm');
  });

  it('a +15,000 ATM cash deposit is a bank transfer, not ATM cash', () => {
    const draft = reconcileSms(p(OWN_TOPUP_ATM), board, 'd1');
    expect(draft.hint).toBe('transfer');
    expect(draft.subcategoryId).not.toBe('cash');
    expect(proposalKeyFor(draft)).toBe('transfer_in');
    expect(proposalForHint('transfer_in')?.type).toBe('income');
  });

  it('a bare CEFTS inward credit is a bank transfer and finds the transfers line', () => {
    const draft = reconcileSms(p(OWN_TOPUP_CEFTS), board, 'd2');
    expect(draft.hint).toBe('transfer');
    expect(draft.matches[0]?.subcategoryId).toBe('xfer-in');
  });

  it('a withdrawal is still ATM cash', () => {
    expect(reconcileSms(p(WITHDRAWAL), board, 'd3').hint).toBe('atm');
  });
});

describe('history: it learns from what the user filed', () => {
  it('a repeat payee-less credit lands where the last ones went', () => {
    const history = buildCategoryHistory(
      [
        { raw: OWN_TOPUP_CEFTS.replace('21 Nov', '01 Nov'), subcategoryId: 'xfer-in' },
        { raw: OWN_TOPUP_CEFTS.replace('21 Nov', '11 Nov'), subcategoryId: 'xfer-in' },
      ],
      parseSms,
    );
    const draft = reconcileSms(p(OWN_TOPUP_CEFTS), board, 'd4', [], undefined, history);
    expect(draft.subcategoryId).toBe('xfer-in');
  });

  it('a merchant the user re-filed wins over the keyword reading', () => {
    // The user files KEELLS under Household (they buy cleaning stuff there).
    const history = buildCategoryHistory(
      [1, 2, 3].map((n) => ({ raw: KEELLS.replace('22 Nov', `0${n} Nov`), subcategoryId: 'household' })),
      parseSms,
    );
    const draft = reconcileSms(p(KEELLS), board, 'd5', [], undefined, history);
    expect(draft.matches[0]?.subcategoryId).toBe('household');
  });

  it('a credit example is never evidence for a debit', () => {
    const history = buildCategoryHistory([{ raw: OWN_TOPUP_CEFTS, subcategoryId: 'xfer-in' }], parseSms);
    expect(historyVotes(p(WITHDRAWAL), history).map((v) => v.subcategoryId)).not.toContain('xfer-in');
  });

  it('amount fit rewards the usual amount, not a stranger', () => {
    expect(amountFit(1_500_000, [1_500_000])).toBe(1);
    expect(amountFit(1_500_000, [30_000])).toBe(0);
    expect(amountFit(400_000, [300_000, 500_000, 450_000])).toBeGreaterThan(0);
  });
});
