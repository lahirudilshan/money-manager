import { describe, expect, it } from 'vitest';
import { parseSms, type ParsedSms } from '../smsParser';
import { notAMovementReason } from '../smsInbox';
import { declaredIncomeFor } from '../smsReconcile';
import { inferCategoryHint } from '../smsCategoryHints';

const p = (text: string) => parseSms(text) as ParsedSms;

/** Verbatim from the user's phone, 2026-11. */
const CEB_BILL = `A/C No: 4818257605 (D1)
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
const CEB_RECEIPT = `Payment of Rs. 5,941.00 received to EDL A/C No. 4818257605 on 2026-11-14 via ceb.lk.

Card No - xxxxxxxxxxxx3824
(Payment is subject to confirmation)`;
const BANK_DEBIT = 'LKR 5,941.00 debited from AC XXXXXXXX6796 as POS TXN on 14 Nov 2026 19:44 at CEYLON ELECTRICITY BOARD 1987. Avl Bal 154,442.50 Call 94112448888 for info';

describe('Smart Detect leaves out what is not money moving', () => {
  it('a CEB e-bill is a bill notice, not a payment', () => {
    expect(notAMovementReason(p(CEB_BILL), [])).toMatch(/Bill notice/);
  });

  it('CEB’s "payment received" is dropped when the bank already reported it', () => {
    const receipt = p(CEB_RECEIPT);
    expect(notAMovementReason(receipt, [receipt, p(BANK_DEBIT)])).toMatch(/already reported/);
  });

  it('…but kept when it is the only record of the payment', () => {
    const receipt = p(CEB_RECEIPT);
    expect(notAMovementReason(receipt, [receipt])).toBeNull();
  });

  it('a card issuer’s receipt is left to the card-payment rule', () => {
    const card = p('Thank you for your payment of LKR 5,941.00 made to Card # 376657*****3055 on 14-11-2026.');
    expect(notAMovementReason(card, [card, p(BANK_DEBIT)])).toBeNull();
  });

  it('ordinary payments are movements', () => {
    expect(notAMovementReason(p(BANK_DEBIT), [])).toBeNull();
  });
});

describe('better suggestions', () => {
  const incomes = [{ name: 'Salary', amountMinor: 75_000_000, foreignAmount: 2500, isActive: true }];

  it('a USD SWIFT credit of exactly the declared USD salary is that salary', () => {
    const swift = p('Your A/C No: ********7427 is credited with USD2,500.00 on 26 NOV 2026 ref: Inward SWIFT Payment. Your bal is USD8,412.67. If unauthorized call 0112350035.');
    expect(declaredIncomeFor(swift, incomes, 'LKR')?.name).toBe('Salary');
  });

  it('a different amount, or interest, is not the salary', () => {
    const other = p('Your A/C No: ********7427 is credited with USD2,400.00 on 26 NOV 2026 ref: Inward SWIFT Payment. Your bal is USD8,412.67.');
    const interest = p('Your A/C No: ********7427 is credited with USD6.47 on 27 NOV 2026 ref: Interest Capitalise. Your bal is USD8,419.14.');
    expect(declaredIncomeFor(other, incomes, 'LKR')).toBeNull();
    expect(declaredIncomeFor(interest, incomes, 'LKR')).toBeNull();
  });

  it('"CFC HEALTH CARE" is health', () => {
    expect(
      inferCategoryHint('Dear MR X,LKR 20.00 Debited from your A/c XXXXXXXX5891 on 07/11/2026 at 21:57.AvlBal LKR 324,499.84. @ CFC HEALTH CARE - MAKOLA MAKOLA. ATM POS Transaction.'),
    ).toBe('health');
  });
});
