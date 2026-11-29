import { describe, expect, it } from 'vitest';
import { open, seal } from '~/shared/lib/crypto/aead';
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode } from '~/shared/lib/crypto/bytes';
import { isSealed, openCardField, openRow, sealCardFields, sealValue } from '~/shared/lib/crypto/secretField';

describe('bytes', () => {
  it('round-trips base64 and utf8 at every padding length', () => {
    for (let n = 0; n < 40; n++) {
      const bytes = randomBytes(n);
      expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
    }
    const text = 'Rs. 1,000 — සිංහල தமிழ் 🙂';
    expect(utf8Decode(utf8Encode(text))).toBe(text);
  });
});

describe('aead', () => {
  it('opens only with the same key and aad', () => {
    const key = randomBytes(32);
    const sealed = seal(key, utf8Encode('secret'), utf8Encode('a'));
    expect(utf8Decode(open(key, sealed, utf8Encode('a'))!)).toBe('secret');
    expect(open(key, sealed, utf8Encode('b'))).toBeNull();
    expect(open(randomBytes(32), sealed, utf8Encode('a'))).toBeNull();
  });

  it('uses a fresh nonce every time', () => {
    const key = randomBytes(32);
    expect(toBase64(seal(key, utf8Encode('x')))).not.toBe(toBase64(seal(key, utf8Encode('x'))));
  });
});

describe('secret fields', () => {
  it('seals card secrets and opens them back', () => {
    const sealed = sealCardFields({ cardNumber: '4242424242424242', cvv: '123', expiry: '12/28', nickname: 'Visa' });
    expect(isSealed(sealed.cardNumber)).toBe(true);
    expect(sealed.cvv).not.toContain('123');
    expect(sealed.nickname).toBe('Visa');
    expect(openCardField('cardNumber', sealed.cardNumber)).toBe('4242424242424242');
    expect(openCardField('expiry', sealed.expiry)).toBe('12/28');
  });

  it('cannot open a value moved to another column', () => {
    const cvv = sealValue('cvv', '123');
    expect(openCardField('cardNumber', cvv)).toBeNull();
  });

  it('is idempotent and leaves nulls alone', () => {
    const once = sealValue('cvv', '999');
    expect(sealValue('cvv', once)).toBe(once);
    expect(sealCardFields({ cvv: null }).cvv).toBeNull();
  });

  it('opens a raw snake_case row for export, and passes legacy plaintext through', () => {
    const row = { id: 'c1', card_number: sealValue('card_number', '5555'), cvv: '321', expiry: null };
    expect(openRow('cards', row)).toEqual({ id: 'c1', card_number: '5555', cvv: '321', expiry: null });
    expect(openRow('houses', { id: 'h' })).toEqual({ id: 'h' });
  });
});
