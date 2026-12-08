import { describe, expect, it } from 'vitest';
import { moneyInAccount } from '../moneyIn';

const raw =
  'LKR 240.00 credited to Ac No:13802XXXXX26 on 02/12/26 15:10:40 Reason:CEFT-KG BURGERS Bal:LKR 19,037.17';
const hnb = { id: 'hnb', accountNumber: '138020176626', last4: '6626', isCard: false, archivedAt: null };

const draft = (over: Partial<{ direction: string; hint: 'transfer' | 'groceries' | null }> = {}) => ({
  hint: over.hint === undefined ? ('transfer' as const) : over.hint,
  parsed: { direction: over.direction ?? 'credit', merchant: 'CEFT-KG BURGERS', account: '26', raw },
});

describe('moneyInAccount', () => {
  it('puts a CEFT credit into the account the message names', () => {
    expect(moneyInAccount(draft(), [hnb])?.account.id).toBe('hnb');
  });

  it('ignores debits, non-transfers, cards and archived accounts', () => {
    expect(moneyInAccount(draft({ direction: 'debit' }), [hnb])).toBeNull();
    expect(moneyInAccount(draft({ hint: 'groceries' }), [hnb])).toBeNull();
    expect(moneyInAccount(draft(), [{ ...hnb, isCard: true }])).toBeNull();
    expect(moneyInAccount(draft(), [{ ...hnb, archivedAt: new Date() }])).toBeNull();
  });
});
