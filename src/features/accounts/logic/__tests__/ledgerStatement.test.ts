import { describe, expect, it } from 'vitest';
import type { AccountLedger, Movement } from '../accountLedger';
import { bankCheck, formatAccountNumber, ledgerStatement, monthStatement } from '../ledgerStatement';

const mv = (period: string, day: number, amountMinor: number, label: string): Movement => ({
  cardId: 'a',
  period,
  kind: amountMinor > 0 ? 'credit' : 'spend',
  amountMinor,
  label,
  date: new Date(`${period}-${String(day).padStart(2, '0')}T10:00:00`),
});

// Opening 10,000 (not a movement), then: Sep −1,900; Oct nothing; Nov +5.37, −500.
const ledger: AccountLedger = {
  cardId: 'a',
  balanceMinor: 1_000_000 - 190_000 + 537 - 50_000,
  movements: [
    mv('2026-11', 29, 537, 'Interest'),
    mv('2026-11', 3, -50_000, 'Groceries'),
    mv('2026-09', 5, -190_000, 'ATM'),
  ],
};

describe('ledgerStatement', () => {
  const months = ledgerStatement(ledger, '2026-09', '2026-11');

  it('lists every month newest first, quiet months included', () => {
    expect(months.map((m) => m.period)).toEqual(['2026-11', '2026-10', '2026-09']);
    expect(months[1].lines).toEqual([]);
  });

  it("chains each month's closing into the next month's opening", () => {
    expect(months[2].openingMinor).toBe(1_000_000);
    expect(months[2].closingMinor).toBe(810_000);
    expect(months[1].openingMinor).toBe(810_000);
    expect(months[1].closingMinor).toBe(810_000);
    expect(months[0].openingMinor).toBe(810_000);
    expect(months[0].closingMinor).toBe(ledger.balanceMinor);
  });

  it('gives each movement the balance it left behind', () => {
    const nov = months[0].lines;
    expect(nov.map((l) => [l.movement.label, l.balanceAfterMinor])).toEqual([
      ['Interest', 760_537],
      ['Groceries', 760_000],
    ]);
    // The oldest line's balance minus itself is the month's opening.
    const oldest = nov[nov.length - 1];
    expect(oldest.balanceAfterMinor - oldest.movement.amountMinor).toBe(months[0].openingMinor);
  });

  it('is empty when tracking starts after now', () => {
    expect(ledgerStatement(ledger, '2026-12', '2026-11')).toEqual([]);
  });

  it('monthStatement matches the same month of the full statement', () => {
    expect(monthStatement(ledger, '2026-11')).toEqual(months[0]);
  });
});

describe('formatAccountNumber', () => {
  it('groups an all-digit number in fours', () => {
    expect(formatAccountNumber('138020174150')).toBe('1380 2017 4150');
    expect(formatAccountNumber('300059775891')).toBe('3000 5977 5891');
    expect(formatAccountNumber(' 1060 0191 6796 ')).toBe('1060 0191 6796');
    expect(formatAccountNumber('12345')).toBe('1234 5');
  });

  it('keeps a number typed with its own punctuation as typed', () => {
    expect(formatAccountNumber('0012-34-5678')).toBe('0012-34-5678');
  });

  it('is null when unset', () => {
    expect(formatAccountNumber(null)).toBeNull();
    expect(formatAccountNumber('  ')).toBeNull();
  });
});

describe('bankCheck', () => {
  const sms = (balanceMinor: number, iso: string) => ({ balanceMinor, at: new Date(iso), source: 'sms' });

  it('compares at the message time, ignoring entries recorded after it', () => {
    // The bank said 7,605.37 right after the interest; groceries came later.
    const check = bankCheck(ledger, [sms(760_537, '2026-11-29T10:00:00')])!;
    expect(check.appMinor).toBe(760_537);
    expect(check.gapMinor).toBe(0);
  });

  it('reports the gap when the records disagree with the bank', () => {
    const check = bankCheck(ledger, [sms(1_000_000, '2026-11-29T10:00:00')])!;
    expect(check.gapMinor).toBe(1_000_000 - 760_537);
  });

  it('uses the latest bank message, and ignores typed balances', () => {
    const check = bankCheck(ledger, [
      sms(1, '2026-09-06T10:00:00'),
      { balanceMinor: 5, at: new Date('2026-11-30T10:00:00'), source: 'manual' },
      sms(760_537, '2026-11-29T10:00:00'),
    ])!;
    expect(check.bankMinor).toBe(760_537);
  });

  it('is null when the bank never stated a balance', () => {
    expect(bankCheck(ledger, [])).toBeNull();
  });
});
