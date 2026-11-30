import { describe, expect, it } from 'vitest';
import { parseSms } from '~/features/sms/logic/smsParser';
import { bankGapsFor } from '../bankGaps';

const card = { id: 'dfcc', accountNumber: '100100005584', last4: '5584', foreignAccountNumber: '100100007427', foreignLast4: '7427' };
const usd = (day: number) =>
  `Your A/C No: ********7427 is debited with USD1,800.00 on ${day} NOV 2026 ref: Transfer Debit. Your bal is USD6,619.14. If unauthorized call 0112350035`;

describe('bank gaps: rupees from an unrecorded conversion', () => {
  const run = (messages: { fingerprint: string; raw: string; status: string }[]) =>
    bankGapsFor({
      legId: 'dfcc',
      // Nothing recorded on the rupee side.
      ledger: { cardId: 'dfcc', balanceMinor: 0, movements: [] },
      checkpoints: [
        { cardId: 'dfcc', source: 'sms', balanceMinor: 0, at: new Date(2026, 10, 1, 23, 59, 59) },
        { cardId: 'dfcc', source: 'sms', balanceMinor: 59_000_000, at: new Date(2026, 10, 30, 23, 59, 59) },
      ],
      accounts: [card],
      messages,
      parse: parseSms,
    });

  it('links the waiting USD debit to the rupees that arrived', () => {
    const out = run([{ fingerprint: 'a', raw: usd(30), status: 'pending' }]);
    expect(out.explained).toHaveLength(1);
    expect(out.explained[0]!.conversion?.label).toBe('USD 1,800.00 converted');
  });
  it('a conversion already recorded is not offered', () => {
    expect(run([{ fingerprint: 'a', raw: usd(30), status: 'confirmed' }]).explained[0]!.conversion).toBeUndefined();
  });
  it('a conversion outside the window is not offered', () => {
    expect(run([{ fingerprint: 'a', raw: usd(1), status: 'dismissed' }]).explained[0]!.conversion).toBeUndefined();
  });
});
