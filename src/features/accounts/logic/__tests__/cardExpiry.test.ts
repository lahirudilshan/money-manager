import { describe, expect, it } from 'vitest';
import { formatExpiryInput } from '~/features/accounts/logic/cardExpiry';

describe('formatExpiryInput', () => {
  it('adds the slash once the month is typed', () => {
    expect(formatExpiryInput('1', '')).toBe('1');
    expect(formatExpiryInput('12', '1')).toBe('12/');
    expect(formatExpiryInput('12/2', '12/')).toBe('12/2');
    expect(formatExpiryInput('12/28', '12/2')).toBe('12/28');
  });

  it('pads a month that can only be one digit', () => {
    expect(formatExpiryInput('4', '')).toBe('04/');
  });

  it('lets backspace remove the slash', () => {
    expect(formatExpiryInput('12', '12/')).toBe('12');
    expect(formatExpiryInput('1', '12')).toBe('1');
  });

  it('cleans pasted or typed junk and caps at MM/YY', () => {
    expect(formatExpiryInput('1228', '')).toBe('12/28');
    expect(formatExpiryInput('12/289', '12/28')).toBe('12/28');
    expect(formatExpiryInput('12 - 28', '')).toBe('12/28');
  });
});
