import { describe, expect, it } from 'vitest';
import { isOneTimeCode } from '~/features/sms/logic/smsClassifier';

describe('isOneTimeCode', () => {
  it('catches code deliveries', () => {
    expect(isOneTimeCode('Your OTP is 482913. Valid for 5 minutes.')).toBe(true);
    expect(isOneTimeCode('482913 is your one time password for the transaction of LKR 5,000.00 at DARAZ')).toBe(true);
    expect(isOneTimeCode('Use OTP 5521 for your payment of Rs 1,250 at KEELLS. Do not share 5521 with anyone')).toBe(true);
  });

  it('leaves a real alert carrying the scam warning alone', () => {
    expect(
      isOneTimeCode(
        'SMS ALERT: PURCHASE, Account:0280***0471, Location:KEELLS SUPER, LK, Amount(Approx.):3450.00 LKR, Av_Bal: 58210.00 LKR. Protect from scams *DO NOT SHARE ACCOUNT DETAILS /OTP*',
      ),
    ).toBe(false);
  });
});

import { maskCode, readOneTimeCode } from '~/features/sms/logic/oneTimeCode';

describe('readOneTimeCode', () => {
  it('reads the code, the payment and the shop', () => {
    expect(readOneTimeCode('482913 is your one time password for the transaction of LKR 5,000.00 at DARAZ.')).toEqual({
      code: '482913',
      purpose: 'payment',
      amountMinor: 500000,
      merchant: 'DARAZ',
    });
  });

  it('reads a sign-in code', () => {
    expect(readOneTimeCode('Your OTP is 5521 for login to HNB Digital Banking')).toMatchObject({ code: '5521', purpose: 'login' });
  });

  it('is null for an ordinary alert', () => {
    expect(readOneTimeCode('LKR 1,250.00 debited at KEELLS SUPER. Protect from scams *DO NOT SHARE ACCOUNT DETAILS /OTP*')).toBeNull();
  });

  it('masks all but two digits', () => {
    expect(maskCode('482913')).toBe('••13');
  });
});
