import { describe, expect, it } from 'vitest';
import { explainGaps, reconcileWithBank } from '~/features/accounts/logic/bankReconcile';
import { repairSmsPaymentTimes } from '~/features/accounts/logic/attributeSmsPayments';
import { alertMoment } from '~/features/accounts/logic/balanceCheckpoints';
import { parseSms } from '~/features/sms/logic/smsParser';

const at = (s: string) => new Date(s);
const spend = (amount: number, when: string, label = 'x') => ({ amountMinor: -amount, date: at(when), label, kind: 'spend' });

describe('books against the bank, window by window', () => {
  const balances = [
    { balanceMinor: 100_000, at: at('2026-09-25T12:00:59') },
    { balanceMinor: 94_000, at: at('2026-09-25T14:28:59'), note: 'KUKI' },
    { balanceMinor: 87_000, at: at('2026-09-25T18:45:59'), note: 'ATM Withdrawal Fee' },
  ];

  it('finds nothing when every movement is recorded', () => {
    const r = reconcileWithBank([spend(6_000, '2026-09-25T14:28:59'), spend(7_000, '2026-09-25T18:45:00')], balances);
    expect(r.gaps).toEqual([]);
  });

  it('places a missing payment between the two alerts around it', () => {
    const r = reconcileWithBank([spend(6_000, '2026-09-25T14:28:59'), spend(3_000, '2026-09-25T18:45:00')], balances);
    expect(r.gaps).toHaveLength(1);
    expect(r.gaps[0]).toMatchObject({ gapMinor: -4_000, note: 'ATM Withdrawal Fee' });
    expect(r.totalGapMinor).toBe(-4_000);
  });

  it('reads alerts sharing one moment as a single checkpoint', () => {
    const shared = [
      balances[0],
      { balanceMinor: 90_000, at: at('2026-09-25T17:19:59') },
      { balanceMinor: 89_975, at: at('2026-09-25T17:19:59') },
    ];
    const r = reconcileWithBank([spend(10_000, '2026-09-25T17:19:59'), spend(25, '2026-09-25T17:19:59')], shared);
    expect(r.gaps).toEqual([]);
  });

  it('explains a gap with a dismissed withdrawal and its fee', () => {
    const r = reconcileWithBank([], balances.slice(1));
    const [explained] = explainGaps(r.gaps, [
      { fingerprint: 'a', raw: '', status: 'dismissed', at: at('2026-09-25T18:40:59'), amountMinor: -6_970, label: 'ATM' },
      { fingerprint: 'b', raw: '', status: 'confirmed', at: at('2026-09-25T18:45:59'), amountMinor: -30, label: 'Fee' },
      { fingerprint: 'c', raw: '', status: 'dismissed', at: at('2026-09-26T10:00:59'), amountMinor: -7_000, label: 'outside window' },
    ]);
    expect(explained.messages.map((m) => m.fingerprint)).toEqual(['a', 'b']);
  });
});

describe('SMS payments saved without their time', () => {
  const raw =
    'LKR 9,705.76 debited from AC XXXXXXXX6796 as POS TXN on 15 Sep 2026 11:47 at KEELLS SUPER . SINHARAMULKELANIYA. Avl Bal 118,428.46 Call 94112448888 for info';

  it('moves a UTC-midnight payment to its message’s moment', () => {
    const patches = repairSmsPaymentTimes({
      payments: [{ id: 'k', date: new Date(Date.UTC(2026, 8, 15)), note: raw }],
      parse: parseSms,
      moment: alertMoment,
    });
    expect(patches).toEqual([{ id: 'k', date: new Date(2026, 8, 15, 11, 47, 59) }]);
  });

  it('never touches a time the user typed, or another day', () => {
    const patches = repairSmsPaymentTimes({
      payments: [
        { id: 'typed', date: new Date(2026, 8, 15, 9, 10), note: raw },
        { id: 'other-day', date: new Date(Date.UTC(2026, 8, 18)), note: raw },
        { id: 'manual', date: new Date(Date.UTC(2026, 8, 15)), note: 'groceries' },
      ],
      parse: parseSms,
      moment: alertMoment,
    });
    expect(patches).toEqual([]);
  });
});
