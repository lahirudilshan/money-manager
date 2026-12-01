import { describe, expect, it } from 'vitest';
import { balanceSetEarlier, justBefore } from '~/features/accounts/logic/balanceSetEarlier';

const hh = 'plan_card_hnb';
const set = (at: Date, extra: Partial<{ source: string; leg: string | null; cardId: string }> = {}) => ({
  cardId: hh,
  at,
  source: 'manual',
  leg: null,
  ...extra,
});

describe('balanceSetEarlier', () => {
  const at = new Date(2026, 11, 1, 15, 33, 45);

  it('finds a balance typed earlier the same day (the Household case)', () => {
    const cp = set(at);
    expect(balanceSetEarlier([cp], hh, new Date(2026, 11, 1, 19, 25))).toBe(cp);
    expect(justBefore(cp).getTime()).toBe(at.getTime() - 1000);
  });

  it('ignores other days, later balances, bank alerts, foreign legs and other accounts', () => {
    const later = new Date(2026, 11, 1, 19, 25);
    expect(balanceSetEarlier([set(at)], hh, new Date(2026, 11, 2, 9, 0))).toBeNull();
    expect(balanceSetEarlier([set(new Date(2026, 11, 1, 20, 0))], hh, later)).toBeNull();
    expect(balanceSetEarlier([set(at, { source: 'sms' })], hh, later)).toBeNull();
    expect(balanceSetEarlier([set(at, { leg: 'foreign' })], hh, later)).toBeNull();
    expect(balanceSetEarlier([set(at, { cardId: 'other' })], hh, later)).toBeNull();
    expect(balanceSetEarlier([set(at)], null, later)).toBeNull();
  });

  it('picks the latest of several', () => {
    const a = set(new Date(2026, 11, 1, 9, 0));
    const b = set(at);
    expect(balanceSetEarlier([b, a], hh, new Date(2026, 11, 1, 19, 25))).toBe(b);
  });
});
