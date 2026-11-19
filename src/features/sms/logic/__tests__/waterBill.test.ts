import { describe, expect, it } from 'vitest';
import { classifySms } from '~/features/sms/logic/smsClassifier';
import { parseSms } from '~/features/sms/logic/smsParser';

/**
 * NWSDB's water e-bill, exactly as it reached the user's phone (Nov 2026).
 *
 * It was IGNORED as "not a transaction": the "Bill Ref … Total Due" pair sat
 * too far apart to count as a bill notice, and the pay link ("click
 * https://ebis.waterboard.lk/…") tripped the promo-link veto. Once let
 * through, the account number "10/50/716/088/11" was read as a date in 716.
 */
const WATER = "Bill Ref : 2026/11\nA/C No : 10/50/716/088/11 (10) \nMr M N L DILSHAN\n\nBalance B/F (Rs) : 885.00\nLast payment Date : None\nDues Previous (Rs) : 885.00\n\nStatus : Normal\nPeriod : 14-10-2026 to 12-11-2026\nConsumption : 1 - 1 = 0\nWater Charge (Before Taxes) (Rs) : 290.00\nMonthly Charges : Rs. 342.20\nTotal Due : Rs. 1227.20\n\npl. settle within 14 days to earn rebate,\nAny queries call 1939\nNWSDB\nTo pay instantly click https://ebis.waterboard.lk/ebill/?key=fu-S9KJA3w";

describe('NWSDB water e-bill', () => {
  it('is a bill, not noise', () => {
    expect(classifySms(WATER).isTransaction).toBe(true);
  });

  it('reads the total due, the biller and the period-end date', () => {
    const parsed = parseSms(WATER)!;
    expect(parsed.kind).toBe('utility');
    expect(parsed.amountMinor).toBe(122_720);
    expect(parsed.merchant).toBe('Water Board');
    expect(parsed.date).toBe('2026-11-12');
  });

  it('a slashed account number is never a date', () => {
    const parsed = parseSms(WATER.replace(/Period : .*\n/, ''))!;
    expect(parsed.date === null || parsed.date.startsWith('2026')).toBe(true);
  });

  it('a real promo with a link is still vetoed', () => {
    expect(
      classifySms('Bill payments made easy! Pay LKR 1,000 bill due and click https://promo.example.lk to win').isTransaction,
    ).toBe(false);
  });
});

describe('ATM cash deposit (real ••5891 alert, Nov 2026)', () => {
  const DEPOSIT =
    'Dear MR M N LAHIRU DILSHAN,LKR 15,000.00 Credited to your A/c XXXXXXXX5891 on 11/11/2026 at 11:00.AvlBal LKR 324,319.15.Transaction ATM Cash Deposit.Thank you for banking with us.';
  const WITHDRAWAL =
    'Dear MR M N LAHIRU DILSHAN,LKR 4,900.00 Debited from your A/c XXXXXXXX5891 on 06/11/2026 at 10:45.AvlBal LKR 342,109.84. @ HELA TEXTILE RM KELANIYA. ATM LankaPay Cash Withdrawal.Thank you for banking with us.';

  it('money in at a machine is not a withdrawal', () => {
    const parsed = parseSms(DEPOSIT)!;
    expect(parsed.direction).toBe('credit');
    expect(parsed.kind).not.toBe('atm');
    expect(parsed.amountMinor).toBe(1_500_000);
    expect(parsed.date).toBe('2026-11-11');
  });

  it('a real withdrawal still is', () => {
    const parsed = parseSms(WITHDRAWAL)!;
    expect(parsed.kind).toBe('atm');
    expect(parsed.amountMinor).toBe(490_000);
  });
});
