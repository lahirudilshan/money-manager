import { describe, expect, it } from 'vitest';
import type { BillNotice } from '~/db/schema';
import type { MerchantRule } from '~/features/sms/logic/merchantRules';
import { dueLabel, lineForNotice, openBillNotices, type LineRef } from '~/features/bills/logic/billNotices';

const at = (iso: string) => new Date(`${iso}T09:00:00`);
const notice = (over: Partial<BillNotice>): BillNotice => ({
  id: 'n1',
  biller: 'Electricity bill',
  accountNumber: '4818257605',
  amountMinor: 958_381,
  currency: 'LKR',
  dueOn: '2026-12-16',
  period: '2026-11',
  subcategoryId: null,
  source: 'sms',
  noticedAt: at('2026-12-06'),
  dismissedAt: null,
  createdAt: at('2026-12-06'),
  updatedAt: at('2026-12-06'),
  deletedAt: null,
  ...over,
});
const LINES: LineRef[] = [
  { id: 'elec', name: 'Electricity bill', categoryName: 'Living' },
  { id: 'water', name: 'Water bill', categoryName: 'Living' },
  { id: 'rent', name: 'Rent / mortgage', categoryName: 'Living' },
  { id: 'salary', name: 'Salary', categoryName: 'Income', type: 'income' },
];
const rule = (pattern: string, subcategoryId: string): MerchantRule => ({
  id: pattern, pattern, subcategoryId, hint: null, source: 'learned', hitCount: 1, updatedAt: 0,
});
const ctx = (over: Partial<Parameters<typeof lineForNotice>[1]> = {}) => ({ lines: LINES, rules: [], notices: [], ...over });

describe('which bill a notice belongs to', () => {
  it('the only line named for it', () => {
    expect(lineForNotice(notice({}), ctx())).toBe('elec');
  });

  it('the user’s pick wins, and teaches later notices from the same account', () => {
    const picked = notice({ id: 'old', subcategoryId: 'rent' });
    expect(lineForNotice(picked, ctx())).toBe('rent');
    expect(lineForNotice(notice({ id: 'new' }), ctx({ notices: [picked] }))).toBe('rent');
  });

  it('a payee-account rule links it', () => {
    expect(lineForNotice(notice({ biller: 'Bill' }), ctx({ rules: [rule('acct:4818257605', 'water')] }))).toBe('water');
  });

  it('two candidates is a question, not a guess', () => {
    const two = [...LINES, { id: 'elec2', name: 'Electricity – Weligama', categoryName: 'Houses' }];
    expect(lineForNotice(notice({}), ctx({ lines: two }))).toBeNull();
  });

  it('a deleted line is not a link', () => {
    expect(lineForNotice(notice({ subcategoryId: 'gone' }), ctx())).toBe('elec');
  });
});

describe('what still needs paying', () => {
  const base = { lines: LINES, rules: [], payments: [], paidIn: () => false, today: at('2026-12-10') };

  it('shows an unpaid reminder with days left', () => {
    const [open] = openBillNotices({ ...base, notices: [notice({})] });
    expect(open).toMatchObject({ lineId: 'elec', daysLeft: 6 });
    expect(dueLabel(open)).toBe('Due in 6 days');
  });

  it('a payment on the line after it arrived settles it', () => {
    expect(openBillNotices({ ...base, notices: [notice({})], payments: [{ subcategoryId: 'elec', date: at('2026-12-08') }] })).toEqual([]);
  });

  it('…one a few days before still does; last month’s does not', () => {
    expect(openBillNotices({ ...base, notices: [notice({})], payments: [{ subcategoryId: 'elec', date: at('2026-12-04') }] })).toEqual([]);
    expect(openBillNotices({ ...base, notices: [notice({})], payments: [{ subcategoryId: 'elec', date: at('2026-11-20') }] })).toHaveLength(1);
  });

  it('ticked paid for the month it is due in settles it', () => {
    expect(openBillNotices({ ...base, notices: [notice({})], paidIn: (id, p) => id === 'elec' && p === '2026-12' })).toEqual([]);
  });

  it('hidden by the user, gone', () => {
    expect(openBillNotices({ ...base, notices: [notice({ dismissedAt: at('2026-12-07') })] })).toEqual([]);
  });

  it('a newer notice for the same account replaces the older one', () => {
    const statement = notice({ id: 'st', dueOn: null, amountMinor: 958_000, noticedAt: at('2026-12-01') });
    const reminder = notice({ id: 'rm' });
    expect(openBillNotices({ ...base, notices: [statement, reminder] }).map((o) => o.notice.id)).toEqual(['rm']);
  });

  it('long past due with nothing done stops showing', () => {
    expect(openBillNotices({ ...base, notices: [notice({})], today: at('2027-02-15') })).toEqual([]);
    expect(dueLabel(openBillNotices({ ...base, notices: [notice({})], today: at('2026-12-20') })[0])).toBe('4 days overdue');
  });

  it('soonest due first; no date last', () => {
    const list = openBillNotices({
      ...base,
      notices: [
        notice({ id: 'a', accountNumber: '1', dueOn: '2026-12-20' }),
        notice({ id: 'b', accountNumber: '2', dueOn: null }),
        notice({ id: 'c', accountNumber: '3', dueOn: '2026-12-12', biller: 'Water bill' }),
      ],
    });
    expect(list.map((o) => o.notice.id)).toEqual(['c', 'a', 'b']);
  });
});
