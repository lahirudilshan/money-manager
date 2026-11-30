import { describe, expect, it } from 'vitest';
import { bankInflowsFor } from '~/features/accounts/logic/bankInflow';
import { parseSms } from '~/features/sms/logic/smsParser';

const accounts = [{ id: 'online', accountNumber: '106001916796', last4: '6796' }];
const msg = (fingerprint: string, raw: string, status = 'dismissed') => ({ fingerprint, raw, status });

describe('money the bank says arrived', () => {
  const inward = 'LKR 452,000.00 credited to AC XXXXXXXX6796 on 30 Sep 2026 10:34 as CEFTS Inward Transfer. Avl Bal 500,000.00 Call 94112448888 for info';
  const base = { cardId: 'online', accounts, parse: parseSms, movedFingerprints: new Set<string>(), plannedMinor: 29_453_359 };

  it('offers an inward transfer sent in the last days of the month before', () => {
    const found = bankInflowsFor({ ...base, period: '2026-10', messages: [msg('a', inward)] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ amountMinor: 45_200_000, label: 'CEFTS Inward Transfer' });
  });

  it('skips credits already counted: confirmed, or recorded as a move', () => {
    expect(bankInflowsFor({ ...base, period: '2026-10', messages: [msg('a', inward, 'confirmed')] })).toEqual([]);
    expect(bankInflowsFor({ ...base, period: '2026-10', movedFingerprints: new Set(['a']), messages: [msg('a', inward)] })).toEqual([]);
  });

  it('skips interest and other accounts', () => {
    const interest = 'LKR 306.54 credited to AC XXXXXXXX6796 on 02 Oct 2026 13:51 as Interest - Capitalise. Avl Bal 1.00 Call 94112448888 for info';
    const elsewhere = inward.replace('6796', '1111');
    expect(bankInflowsFor({ ...base, period: '2026-10', messages: [msg('i', interest), msg('e', elsewhere)] })).toEqual([]);
  });
});
