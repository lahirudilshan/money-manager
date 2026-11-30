import { describe, expect, it } from 'vitest';
import { isSameBankEvent, pairCurrencyMoves } from '~/features/sms/logic/smsInbox';
import { sameEventDuplicatePayments } from '~/features/accounts/logic/attributeSmsPayments';
import { parseSms } from '~/features/sms/logic/smsParser';

const fee = (time: string, bal: string) =>
  parseSms(`LKR 25.00 debited from AC XXXXXXXX6796 on 03 Oct 2026 ${time} as CEFTS Transfer Charges. Avl Bal ${bal} Call 94112448888 for info`)!;

describe('one bank event sent twice', () => {
  it('same balance a minute apart is one event', () => {
    expect(isSameBankEvent(fee('12:28', '260,180.18'), fee('12:29', '260,180.18'))).toBe(true);
  });
  it('a different balance is a second, real fee', () => {
    expect(isSameBankEvent(fee('11:56', '79,421.43'), fee('11:57', '79,386.43'))).toBe(false);
  });
  it('far apart in time is not merged', () => {
    expect(isSameBankEvent(fee('09:00', '260,180.18'), fee('12:29', '260,180.18'))).toBe(false);
  });
  it('the saved duplicate is the later copy', () => {
    const a = fee('12:28', '260,180.18');
    const b = fee('12:29', '260,180.18');
    const ids = sameEventDuplicatePayments({
      payments: [
        { id: 'first', date: new Date(2026, 9, 3), note: a.raw, amountMinor: 2500, subcategoryId: 'fees' },
        { id: 'second', date: new Date(2026, 9, 3), note: b.raw, amountMinor: 2500, subcategoryId: 'fees' },
      ],
      parse: parseSms,
    });
    expect(ids).toEqual(['second']);
  });
});

describe('currency moves between own accounts', () => {
  const usd = { direction: 'debit', kind: 'transfer_out', amountMinor: 180_000, currency: 'USD', date: '2026-11-30', raw: 'usd', account: '7427' };
  const lkr = (raw: string, amount: number, account = '7068') => ({ direction: 'credit', kind: 'transfer_in', amountMinor: amount, currency: 'LKR', date: '2026-11-30', raw, account });
  const legOf = (e: { account: string }) =>
    e.account === '7427' ? { key: 'salary|foreign', currency: 'USD' } : e.account === '7068' ? { key: 'rupees|primary', currency: 'LKR' } : { key: 'other|primary', currency: 'LKR' };
  const toHome = (m: number, c: string) => (c === 'USD' ? Math.round(m * 328.15) : m);

  it('pairs a unique match within the spread', () => {
    expect(pairCurrencyMoves([usd, lkr('a', 59_400_000)], legOf, toHome)).toHaveLength(1);
  });
  it('refuses when two credits fit', () => {
    expect(pairCurrencyMoves([usd, lkr('a', 59_400_000), lkr('b', 59_300_000, '1111')], legOf, toHome)).toHaveLength(0);
  });
  it('refuses a credit too far from the converted figure', () => {
    expect(pairCurrencyMoves([usd, lkr('a', 50_000_000)], legOf, toHome)).toHaveLength(0);
  });
});
