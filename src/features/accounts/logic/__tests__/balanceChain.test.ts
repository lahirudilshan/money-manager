import { describe, expect, it } from 'vitest';
import { chainOrder, sequenceCheckpoints } from '../balanceChain';
import { buildLedgers, type LedgerInput } from '../accountLedger';
import { bankCheck } from '../ledgerStatement';
import { checkpointFromSms } from '../balanceCheckpoints';
import { parseSms } from '~/features/sms/logic/smsParser';

const at = new Date(2026, 10, 8, 12, 12, 59);
// A transfer and its fee in the same minute, delivered fee-first.
const fee = { cardId: 'a', balanceMinor: 98_475, amountMinor: -25, at, source: 'sms' as const };
const transfer = { cardId: 'a', balanceMinor: 98_500, amountMinor: -1_500, at, source: 'sms' as const };

describe('chainOrder', () => {
  it('orders same-moment alerts by their balances, whatever order they arrived in', () => {
    expect(chainOrder([fee, transfer])).toEqual([transfer, fee]);
    expect(chainOrder([transfer, fee])).toEqual([transfer, fee]);
  });

  it('a credit and a debit in the same minute', () => {
    const credit = { balanceMinor: 150_000, amountMinor: 50_000 };
    const debit = { balanceMinor: 100_000, amountMinor: -20_000 }; // 120,000 before
    // 120,000 → debit → 100,000 → credit → 150,000
    expect(chainOrder([credit, debit])).toEqual([debit, credit]);
  });

  it('prefers the chain that starts where the previous balance ended', () => {
    // Two orders close arithmetically only from different starts.
    const x = { balanceMinor: 900, amountMinor: -100 };
    const y = { balanceMinor: 1_000, amountMinor: 100 };
    expect(chainOrder([x, y], 900)).toEqual([y, x]);
    expect(chainOrder([x, y], 1_000)).toEqual([x, y]);
  });

  it('gives up when an amount is unknown or nothing closes', () => {
    expect(chainOrder([fee, { ...transfer, amountMinor: null }])).toBeNull();
    expect(chainOrder([fee, { ...transfer, balanceMinor: 1 }])).toBeNull();
  });
});

describe('sequenceCheckpoints', () => {
  it('puts the closing alert of a moment last, never changing times', () => {
    const out = sequenceCheckpoints([fee, transfer]);
    expect(out.map((cp) => cp.balanceMinor)).toEqual([98_500, 98_475]);
    expect(out.every((cp) => cp.at === at)).toBe(true);
  });
});

describe('the ledger and the check use the closing balance', () => {
  const input = (checkpoints: LedgerInput['checkpoints']): LedgerInput => ({
    accounts: [{ id: 'a', openingBalanceMinor: 100_000, startPeriod: '2026-09' }],
    lines: [],
    states: [],
    transactions: [],
    transfers: [],
    incomes: [],
    sourceCardId: null,
    currentPeriod: '2026-11',
    toAccount: (m) => m,
    toHome: (m) => m,
    alwaysMatchBank: new Set(['a']),
    checkpoints,
  });

  it('matched to the fee alert even when it arrived first', () => {
    const ledger = buildLedgers(input([fee, transfer])).get('a')!;
    expect(ledger.balanceMinor).toBe(98_475);
    expect(bankCheck(ledger, [fee, transfer])!.bankMinor).toBe(98_475);
    expect(bankCheck(ledger, [transfer, fee])!.bankMinor).toBe(98_475);
  });
});

describe('an alert keeps its signed amount', () => {
  it('debit is negative, in the balance currency only', () => {
    const sms = parseSms('LKR 1,500.00 debited from AC XXXXXXXX6796 on 08 Nov 2026 12:12 as CEFTS Outward Transfer. Avl Bal 98,500.00')!;
    const card = { id: 'a', accountNumber: '106001916796', last4: '6796', currency: 'LKR' } as never;
    expect(checkpointFromSms(sms, [card], 'LKR')?.amountMinor).toBe(-150_000);
  });
});
