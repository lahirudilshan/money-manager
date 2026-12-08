import { describe, expect, it } from 'vitest';
import { reconcileSms } from '~/features/sms/logic/smsReconcile';
import { parseSms } from '~/features/sms/logic/smsParser';

describe('Smart Detect confirmation', () => {
  it('keeps a confidently matched recurring payment as a review draft', () => {
    const parsed = parseSms(
      'LKR 9,200.00 debited from AC XXXXXXXX4150 on 12 Nov 2026 10:00 for Dialog Mobile Bill. Avl Bal 80,000.00',
    );
    expect(parsed).not.toBeNull();
    const draft = reconcileSms(
      parsed!,
      {
        cards: [],
        categories: [{ id: 'bills', name: 'Bills', cardId: null }],
        subcategories: [
          {
            id: 'mobile',
            categoryId: 'bills',
            cardId: null,
            name: 'Mobile bill',
            type: 'expense',
            plannedMinor: 920_000,
            loanId: null,
          },
        ],
      },
      'draft',
      [],
    );

    expect(draft.subcategoryId).toBe('mobile');
    expect(draft.confidence).toBe('likely');
    expect('autoConfirm' in draft).toBe(false);
  });
});
