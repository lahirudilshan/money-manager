import { describe, expect, it } from 'vitest';
import {
  billAccountForSms,
  billAccountKey,
  billAccountLabel,
  findBillAccount,
  suggestNickname,
} from '~/features/bills/logic/billAccounts';

const weligama = {
  accountKey: billAccountKey('4818257605'),
  accountNumber: '4818257605',
  biller: 'CEB',
  nickname: 'Weligama · Electricity',
  houseId: 'h2',
};

describe('bill accounts', () => {
  it('finds the account a message names, whitespace and case aside', () => {
    expect(findBillAccount([weligama], ' 4818257605 ')?.houseId).toBe('h2');
    expect(findBillAccount([weligama], '1111')).toBeNull();
    expect(findBillAccount([weligama], '')).toBeNull();
  });

  it('reads the bill number from a utility message and a payee receipt', () => {
    expect(billAccountForSms([weligama], { kind: 'utility', account: '4818257605' })).not.toBeNull();
    expect(billAccountForSms([weligama], { kind: 'bill_payment', account: '', payeeAccount: '4818257605' })).not.toBeNull();
    expect(billAccountForSms([weligama], { kind: 'purchase', account: '4818257605' })).toBeNull();
  });

  it('labels by nickname, else biller and tail', () => {
    expect(billAccountLabel(weligama)).toBe('Weligama · Electricity');
    expect(billAccountLabel({ ...weligama, nickname: null })).toBe('CEB ••7605');
  });

  it('suggests a nickname only when a house is known', () => {
    expect(suggestNickname({ houseName: 'My home', lineName: 'Electricity', biller: 'CEB' })).toBe('My home · Electricity');
    expect(suggestNickname({ houseName: null, lineName: 'Electricity', biller: 'CEB' })).toBeNull();
  });
});
