import { describe, expect, it } from 'vitest';
import { parseSms } from '~/features/sms/logic/smsParser';
import { attributeSmsPayments, type AttributablePayment } from '../attributeSmsPayments';

/** The user's accounts (2026-11-29 device snapshot). */
const ACCOUNTS = [
  { id: 'online', accountNumber: '106001916796', last4: '6796', currency: null },
  { id: 'savings', accountNumber: null, last4: '5891', currency: null },
  {
    id: 'salary',
    accountNumber: '102060635584',
    last4: '5584',
    foreignAccountNumber: '102007417427',
    foreignLast4: '7427',
    foreignCurrency: 'USD',
    currency: null,
  },
];

const LINE_ACCOUNT: Record<string, string | null> = { clothing: 'salary', charges: null, groceries: 'online' };

function run(payments: AttributablePayment[]) {
  return attributeSmsPayments({
    payments,
    lineAccount: (id) => LINE_ACCOUNT[id] ?? null,
    accounts: ACCOUNTS,
    homeCurrency: 'LKR',
    parse: parseSms,
  });
}

const pay = (id: string, subcategoryId: string, note: string | null, cardId: string | null = null): AttributablePayment => ({
  id,
  subcategoryId,
  cardId,
  cardLeg: null,
  note,
});

describe('attributeSmsPayments', () => {
  it('moves a Savings purchase off the category’s Salary account', () => {
    const note =
      'Dear MR M N LAHIRU DILSHAN,LKR 2,570.00 Debited from your A/c XXXXXXXX5891 on 14/11/2026 at 21:26.AvlBal LKR 287,694.15. @ NOLIMIT KIRIBATHGODA. ATM POS Transaction.Thank you for banking with us.Call Centre 1972.';
    expect(run([pay('gift', 'clothing', note)])).toEqual([{ id: 'gift', cardId: 'savings', cardLeg: null }]);
  });

  it('puts a bank fee with no account on the account it was charged to', () => {
    const note = 'LKR 25.00 debited from AC XXXXXXXX6796 on 01 Nov 2026 13:44 as CEFTS Transfer Charges. Avl Bal 285,825.28 Call 94112448888 for info';
    expect(run([pay('fee', 'charges', note)])).toEqual([{ id: 'fee', cardId: 'online', cardLeg: null }]);
  });

  it('marks a USD message as the foreign leg', () => {
    const note = 'Your A/C No: ********7427 is debited with USD1.00 on 30 AUG 2026 ref: Transfer Debit. Your bal is USD7,016.3. If unauthorized call 0112350035.';
    expect(run([pay('usd', 'clothing', note)])).toEqual([{ id: 'usd', cardId: 'salary', cardLeg: 'foreign' }]);
  });

  it('reads past a "Vehicle: …" prefix on a fuel note', () => {
    const note =
      'Vehicle: Hyundai Venue N Line · Car · Petrol · 2,792 km · 25 L Dear MR M N LAHIRU DILSHAN,LKR 11,880.00 Debited from your A/c XXXXXXXX5891 on 12/09/2026 at 08:10.AvlBal LKR 300,000.00. @ FUEL. ATM POS Transaction.';
    expect(run([pay('fuel', 'groceries', note)])).toEqual([{ id: 'fuel', cardId: 'savings', cardLeg: null }]);
  });

  it('leaves alone an account the user chose, a matching fallback, and a typed note', () => {
    const online = 'LKR 7,587.82 debited from AC XXXXXXXX6796 as POS TXN on 31 Aug 2026 11:50 at KEELLS. Avl Bal 122,770.35';
    expect(
      run([
        pay('chosen', 'clothing', online, 'savings'),
        pay('same', 'groceries', online),
        pay('typed', 'clothing', 'Book fair with the kids'),
        pay('empty', 'clothing', null),
      ]),
    ).toEqual([]);
  });

  it('ignores a message naming an account the user does not have', () => {
    const note = 'LKR 500.00 debited from AC XXXXXXXX1111 as POS TXN on 01 Nov 2026 10:00 at SHOP. Avl Bal 1,000.00';
    expect(run([pay('other', 'clothing', note)])).toEqual([]);
  });
});
