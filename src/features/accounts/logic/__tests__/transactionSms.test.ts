import { describe, expect, it } from 'vitest';
import { merchantToShow, smsFromNote } from '../transactionSms';

const POS =
  'LKR 7,400.00 debited from AC XXXXXXXX6796 as POS TXN on 07 Nov 2026 17:05 at NEW MARCO ELECTRONICS COLOMBO 11. Avl Bal 175,491.28 Call 94112448888 for info';

describe('smsFromNote', () => {
  it('reads the bank SMS and its merchant back out of a payment note', () => {
    const sms = smsFromNote(POS)!;
    expect(sms.raw).toBe(POS);
    expect(sms.merchant).toMatch(/NEW MARCO ELECTRONICS/);
  });

  it('finds the SMS under a "Vehicle: …" first line', () => {
    expect(smsFromNote(`Vehicle: Car\n${POS}`)?.raw).toBe(POS);
  });

  it('is null for a note typed by hand', () => {
    expect(smsFromNote('Paid in cash at the market')).toBeNull();
    expect(smsFromNote(null)).toBeNull();
  });
});

describe('merchantToShow', () => {
  const sms = { raw: POS, merchant: 'NEW MARCO ELECTRONICS COLOMBO 11' };

  it('shows the shop beside a renamed payment', () => {
    expect(merchantToShow('Jaudio speakers x 2', sms)).toBe('NEW MARCO ELECTRONICS COLOMBO 11');
  });

  it('stays quiet when the name already is the merchant', () => {
    expect(merchantToShow('NEW MARCO ELECTRONICS COLOMBO 11', sms)).toBeNull();
    expect(merchantToShow('Anything', null)).toBeNull();
  });
});
