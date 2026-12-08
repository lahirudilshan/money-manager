import { describe, expect, it } from 'vitest';
import { extractBillReminder, parseSms } from '~/features/sms/logic/smsParser';

/** The message from the user's phone, 2026-12-06 — shown as "Couldn't read". */
const CEB =
  'PAYMENT REMINDER\r\n\r\nA/C No: 4818257605.\r\n\r\nDear Customer,\r\n\r\nOur records indicate an outstanding amount of Rs. 9,583.81 on your electricity account for the month of NOV 2026.\r\nPlease pay this amount before 2026-12-16 to avoid delay interest of Rs. 90.81.\r\n\r\nIf settled already, please ignore this message.';

describe('a payment reminder', () => {
  it('reads amount owed, pay-by date, month and account', () => {
    expect(extractBillReminder(CEB)).toEqual({
      amountMinor: 958_381,
      dueOn: '2026-12-16',
      period: '2026-11',
      accountNumber: '4818257605',
      biller: 'Electricity bill',
    });
  });

  it('never takes the delay interest as the bill', () => {
    expect(extractBillReminder(CEB)!.amountMinor).not.toBe(9_081);
  });

  it('is a bill notice to Smart Detect — owed, not moved', () => {
    expect(parseSms(CEB)).toMatchObject({
      direction: 'bill',
      kind: 'utility',
      amountMinor: 958_381,
      currency: 'LKR',
      merchant: 'Electricity bill',
      account: '4818257605',
      date: '2026-12-16',
    });
  });

  it('reads other wordings and date styles', () => {
    expect(
      extractBillReminder('Dear customer, amount due Rs 4,250.00 on your water account 10507160881. Please settle on or before 05/01/2027.'),
    ).toMatchObject({ amountMinor: 425_000, dueOn: '2027-01-05', biller: 'Water bill' });
    expect(
      extractBillReminder('LECO: Outstanding balance LKR 3,120.50 for A/C 0123456789. Due date: 16 Dec 2026.'),
    ).toMatchObject({ amountMinor: 312_050, dueOn: '2026-12-16', biller: 'LECO Electricity', accountNumber: '0123456789' });
  });

  it('a movement verb makes it a transaction, not a reminder', () => {
    expect(
      extractBillReminder('Rs. 9,583.81 debited from A/C 4818257605. Outstanding amount Rs. 0.00 before 2026-12-16'),
    ).toBeNull();
  });

  it('needs a pay-by date and a labelled amount — no guessing', () => {
    expect(extractBillReminder('PAYMENT REMINDER: an outstanding amount of Rs. 9,583.81 is on your account.')).toBeNull();
    expect(extractBillReminder('PAYMENT REMINDER: please pay Rs. 9,583.81 before 2026-12-16.')).toBeNull();
    expect(extractBillReminder('Get 20% off before 2026-12-16! Outstanding offers on all pizzas.')).toBeNull();
  });

  it('leaves labelled statements to the statement reader', () => {
    const statement =
      'CEB e-Bill A/C 4818257605\nB/F: Rs. 9,470.76\nPayments: Rs. 9,500.00\nOutstanding: Rs. 23.84 by 2026-08-11\nMonthly Bill: Rs. 9,071.79\nTotal Due: Rs. 9,095.63';
    expect(extractBillReminder(statement)).toBeNull();
    expect(parseSms(statement)).toMatchObject({ kind: 'utility', amountMinor: 909_563 });
  });
});
