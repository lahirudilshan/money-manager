import { describe, expect, it } from 'vitest';
import {
  bankIdFromSender,
  normalizeSender,
  PERSON_SENDER,
  parseQueueFile,
  shareableSender,
} from '~/features/sms/logic/smsSender';

describe('normalizeSender', () => {
  it('keeps a bank short code', () => {
    expect(normalizeSender('  COMBANK ')).toBe('COMBANK');
    expect(normalizeSender('HNB  ALERTS')).toBe('HNB ALERTS');
    expect(normalizeSender('8888')).toBe('8888');
  });
  it('never keeps a phone number or email', () => {
    expect(normalizeSender('+94 77 123 4567')).toBe(PERSON_SENDER);
    expect(normalizeSender('0771234567')).toBe(PERSON_SENDER);
    expect(normalizeSender('friend@icloud.com')).toBe(PERSON_SENDER);
  });
  it('is null when nothing was given', () => {
    expect(normalizeSender('')).toBeNull();
    expect(normalizeSender(null)).toBeNull();
  });
});

describe('bankIdFromSender', () => {
  it('reads the bank from its sender ID', () => {
    expect(bankIdFromSender('COMBANK')).toBe('commercial');
    expect(bankIdFromSender('HNB ALERTS')).toBe('hnb');
    expect(bankIdFromSender('SAMPATH')).toBe('sampath');
    expect(bankIdFromSender('NTB')).toBe('nations-trust');
    expect(bankIdFromSender('Seylan')).toBe('seylan');
  });
  it('is null for a person, a biller or nothing', () => {
    expect(bankIdFromSender(PERSON_SENDER)).toBeNull();
    expect(bankIdFromSender('CEB')).toBeNull();
    expect(bankIdFromSender(null)).toBeNull();
  });
});

describe('shareableSender', () => {
  it('shares only letter-led short codes', () => {
    expect(shareableSender('COMBANK')).toBe('COMBANK');
    expect(shareableSender('8888')).toBeNull();
    expect(shareableSender(PERSON_SENDER)).toBeNull();
  });
});

describe('parseQueueFile', () => {
  it('reads a plain .txt as message with no sender', () => {
    expect(parseQueueFile('1-a.txt', ' LKR 100 debited \n')).toEqual({ text: 'LKR 100 debited', sender: null });
  });
  it('reads a .json with its sender', () => {
    expect(parseQueueFile('1-a.json', JSON.stringify({ text: 'LKR 100', sender: 'COMBANK' }))).toEqual({
      text: 'LKR 100',
      sender: 'COMBANK',
    });
  });
  it('re-checks the sender so a number never gets through', () => {
    expect(parseQueueFile('1-a.json', JSON.stringify({ text: 'x 1', sender: '0771234567' }))?.sender).toBe(PERSON_SENDER);
  });
  it('drops an empty or broken file', () => {
    expect(parseQueueFile('1-a.json', '{')).toBeNull();
    expect(parseQueueFile('1-a.txt', '  ')).toBeNull();
  });
});
