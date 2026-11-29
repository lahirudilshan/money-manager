import { describe, expect, it } from 'vitest';
import { billPaymentReceipt, parseSms } from '~/features/sms/logic/smsParser';
import { rankBillLines } from '~/features/sms/logic/billLineSuggest';
import { maskNumbers } from '~/features/sms/logic/maskNumbers';

// Real messages from the user's phone, 2026-11-27.
const CARD = 'Thank you for your payment of LKR 36,666.00 made to Card # 376657*****3055 on 24-11-2026.';
const EDL = `Payment of Rs. 5,941.00 received to EDL A/C No. 4818257605 on 2026-11-14 via ceb.lk.

Card No - xxxxxxxxxxxx3824
(Payment is subject to confirmation)

Details: https://ebill.edl.lk/r1/62xY0QDY7MwBjy`;
const STATEMENT = `A/C No: 4818257605 (D1)
B M R PERERA

B/F: Rs. 5,940.19
Payments: Rs. 0.00
Outstanding: Rs. 5,940.19 by 2026-11-10

Reading Date: 2026-11-16 (459)
Reading: 13306 - 13112 = 194 Units
Charge: Rs. 9,345.00
SSC Levy: Rs. 239.62
Monthly Bill: Rs. 9,584.62

Total Due: Rs. 15,524.81

View e-Bill here:
https://ebill.edl.lk/v1/K69SVT12NsnWoI`;

describe('bill payment receipts', () => {
  it('reads a card receipt as a payment to that card', () => {
    const sms = parseSms(CARD)!;
    expect(sms).toMatchObject({ direction: 'debit', kind: 'bill_payment', amountMinor: 3666600, account: '' });
    expect(sms.payeeAccount).toBe('376657*****3055');
  });

  it('reads an EDL receipt as money OUT to the electricity account, not income', () => {
    const sms = parseSms(EDL)!;
    expect(sms).toMatchObject({
      direction: 'debit',
      kind: 'bill_payment',
      amountMinor: 594100,
      merchant: 'CEB Electricity',
      account: '',
      payeeAccount: '4818257605',
    });
  });

  it('names an ebill.edl.lk statement as CEB Electricity', () => {
    expect(parseSms(STATEMENT)).toMatchObject({ kind: 'utility', merchant: 'CEB Electricity', account: '4818257605' });
  });

  it('leaves an ordinary bank credit alone', () => {
    expect(billPaymentReceipt('LKR 5,000.00 received to A/C No. 1380XXXX4150 from J PERERA')).toBeNull();
  });
});

describe('rankBillLines', () => {
  const categories = [
    { id: 'debt', name: 'Debt' },
    { id: 'living', name: 'Living' },
  ];
  const lines = [
    { id: 'elec', name: 'Electricity bill', type: 'expense' as const, plannedMinor: 800000, categoryId: 'living' },
    { id: 'ntb', name: 'NTB Credit card', type: 'expense' as const, plannedMinor: 3666700, categoryId: 'debt' },
    { id: 'rent', name: 'Rent', type: 'expense' as const, plannedMinor: 5000000, categoryId: 'living' },
  ];

  it('puts the card line first for card receipts', () => {
    const ranked = rankBillLines({ bill: { card: true, biller: null }, messages: [parseSms(CARD)!] }, lines, categories);
    expect(ranked[0]).toMatchObject({ id: 'ntb' });
  });

  it('puts the electricity line first for a CEB account', () => {
    const ranked = rankBillLines(
      { bill: { card: false, biller: 'CEB Electricity' }, messages: [parseSms(EDL)!] },
      lines,
      categories,
    );
    expect(ranked[0]).toMatchObject({ id: 'elec' });
  });
});

describe('maskNumbers', () => {
  it('keeps only the last four of long numbers', () => {
    expect(maskNumbers('EDL A/C No. 4818257605 Card # 376657*****3055 Rs. 5,941.00')).toBe(
      'EDL A/C No. ••••••7605 Card # •••••••••••3055 Rs. 5,941.00',
    );
  });
});
