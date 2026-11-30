import { describe, expect, it } from 'vitest';
import { paymentMonth } from '~/features/budget/logic/paymentMonth';

const salary = (occurredAt: Date, paid: string[] = []) =>
  paymentMonth({ occurredAt, frequency: 'monthly', dueDay: 25, paidPeriods: new Set(paid) });

describe('which month a salary is for', () => {
  it('on time: 26 Nov is November’s', () => {
    expect(salary(new Date(2026, 10, 26))).toEqual({ period: '2026-11', shifted: false, timing: 'on_time' });
  });

  it('late: 2 Nov is October’s while October is still open', () => {
    expect(salary(new Date(2026, 10, 2), ['2026-09'])).toMatchObject({ period: '2026-10', timing: 'late' });
  });

  it('2 Nov with October already received stays in November', () => {
    expect(salary(new Date(2026, 10, 2), ['2026-10'])).toMatchObject({ period: '2026-11', shifted: false });
  });

  it('early: 20 Dec is December’s, not a second November', () => {
    expect(salary(new Date(2026, 11, 20), ['2026-11'])).toMatchObject({ period: '2026-12', shifted: false });
  });

  it('a second arrival in a paid month is filed by its date', () => {
    expect(salary(new Date(2026, 10, 27), ['2026-11'])).toMatchObject({ period: '2026-11', shifted: false });
  });
});

describe('which month a bill is for', () => {
  const rent = (occurredAt: Date, paid: string[] = []) =>
    paymentMonth({ occurredAt, frequency: 'monthly', dueDay: 1, paidPeriods: new Set(paid) });

  it('rent due on the 1st paid on 28 Nov is December’s', () => {
    expect(rent(new Date(2026, 10, 28), ['2026-11'])).toMatchObject({ period: '2026-12', timing: 'early' });
  });

  it('a loan due on the 30th paid on 2 Dec is November’s', () => {
    const loan = paymentMonth({ occurredAt: new Date(2026, 11, 2), frequency: 'monthly', dueDay: 30, paidPeriods: new Set() });
    expect(loan).toMatchObject({ period: '2026-11', timing: 'late' });
  });

  it('a due day past the month end clamps (31st in February)', () => {
    const r = paymentMonth({ occurredAt: new Date(2027, 2, 2), frequency: 'monthly', dueDay: 31, paidPeriods: new Set(['2027-01']) });
    expect(r).toMatchObject({ period: '2027-02', timing: 'late' });
  });

  it('ongoing, one-time, flexible and undated lines are filed by date', () => {
    const at = new Date(2026, 10, 2);
    for (const input of [
      { frequency: 'ongoing' as const, dueDay: 25 },
      { frequency: 'one_time' as const, dueDay: 25 },
      { frequency: 'monthly' as const, dueDay: null },
      { frequency: 'monthly' as const, dueDay: 0 },
    ]) {
      expect(paymentMonth({ occurredAt: at, paidPeriods: new Set(), ...input }).period).toBe('2026-11');
    }
  });
});
