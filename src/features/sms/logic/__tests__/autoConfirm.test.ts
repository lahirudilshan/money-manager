import { describe, expect, it } from 'vitest';
import { isAutoConfirmable } from '~/features/sms/logic/smsReconcile';

/** 95%+ sure → logged without asking; anything less stays in Smart Detect. */
const base = {
  target: { type: 'expense' as const, frequency: 'monthly', plannedMinor: 920_000, name: 'Wifi bill' },
  viaBillAccount: false,
  viaLearnedRule: true,
  interestOverride: false,
  amountMinor: 920_000,
  direction: 'debit',
};

describe('isAutoConfirmable', () => {
  it('a merchant filed to this bill twice, at its usual amount', () => expect(isAutoConfirmable(base)).toBe(true));
  it('not without a twice-confirmed rule or a linked bill account', () =>
    expect(isAutoConfirmable({ ...base, viaLearnedRule: false })).toBe(false));
  it('a linked bill account is enough', () =>
    expect(isAutoConfirmable({ ...base, viaLearnedRule: false, viaBillAccount: true })).toBe(true));
  it('an unusual amount on a dated bill still asks', () =>
    expect(isAutoConfirmable({ ...base, amountMinor: 2_000_000 })).toBe(false));
  it('income never (salary has its own gate)', () =>
    expect(isAutoConfirmable({ ...base, target: { ...base.target, type: 'income' }, direction: 'credit' })).toBe(false));
  it('a refund (money in on a spend line) asks', () => expect(isAutoConfirmable({ ...base, direction: 'credit' })).toBe(false));
  it('a transfer line never', () =>
    expect(isAutoConfirmable({ ...base, target: { ...base.target, name: 'Bank transfers' } })).toBe(false));
  it('a spending budget takes any amount', () =>
    expect(isAutoConfirmable({ ...base, target: { ...base.target, frequency: 'ongoing' }, amountMinor: 5_000_000 })).toBe(true));
});
