import './harness/nativeMocks';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * A bank transfer that PAYS BACK a buddy loan, end to end over the real store.
 *
 * The case that broke: a friend covered a shared dinner (5,400 recorded as
 * "I took it"), the user transferred it back, and the only way to record the
 * transfer as a loan created a NEW "I gave it" loan — the debt stayed open and a
 * phantom one appeared the other way.
 */
let store: typeof import('~/store/useAppStore');
let repos: typeof import('~/db/repositories');
const S = () => store.useAppStore.getState();
const fs = () => (globalThis as unknown as { __mockFiles: Map<string, string> }).__mockFiles;
const QUEUE = 'file:///app/Documents/.sms-intake';

let seq = 0;
function receive(text: string) {
  fs().set(`${QUEUE}/${1762000000000 + seq++}-X.txt`, text);
  S().drainSmsInbox();
  S().loadSmsDrafts();
  return S().smsDrafts.find((d) => d.parsed.raw === text)!;
}

beforeAll(async () => {
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  repos = await import('~/db/repositories');
  S().refresh();
  S().addCard({ nickname: 'Bank', bankId: 'ndb', isCard: false, sortOrder: 0, accountNumber: '106700016796' } as never);
});

describe('paying a buddy loan back from a bank message', () => {
  it('records a repayment, settles the loan, writes no transaction and no new loan', () => {
    S().addBuddyLoan({
      personName: 'Nuwan',
      amountMinor: 540_000,
      direction: 'borrowed',
      method: 'cash',
      lentOn: new Date('2026-11-10'),
    } as never);
    const loan = S().buddyLoans.find((l) => l.personName === 'Nuwan')!;
    const txBefore = repos.transactionRepo.all().length;

    const draft = receive(
      'LKR 5,400.00 debited from AC XXXXXXXX6796 on 12 Nov 2026 20:15 as CEFTS Outward Transfer. Avl Bal 80,000.00',
    );
    expect(draft.parsed.kind).toBe('transfer_out');

    const ok = S().logDraftAsBuddyRepayment(draft.id, {
      personName: 'nuwan',
      amountMinor: draft.amountMinor,
      paidOn: new Date('2026-11-12'),
    });
    expect(ok).toBe(true);

    expect(S().buddyLoans).toHaveLength(1);
    expect(S().buddyLoans[0].status).toBe('paid');
    expect(S().buddyRepayments.filter((r) => r.loanId === loan.id)).toHaveLength(1);
    expect(S().smsDrafts.some((d) => d.id === draft.id)).toBe(false);
    expect(repos.transactionRepo.all().length).toBe(txBefore);
  });

  it('refuses a payment larger than what is open, writing nothing', () => {
    S().addBuddyLoan({
      personName: 'Kasun',
      amountMinor: 100_000,
      direction: 'borrowed',
      method: 'cash',
      lentOn: new Date('2026-11-10'),
    } as never);
    const draft = receive(
      'LKR 2,000.00 debited from AC XXXXXXXX6796 on 13 Nov 2026 09:00 as CEFTS Outward Transfer. Avl Bal 78,000.00',
    );
    const before = S().buddyRepayments.length;
    expect(
      S().logDraftAsBuddyRepayment(draft.id, { personName: 'Kasun', amountMinor: draft.amountMinor, paidOn: new Date() }),
    ).toBe(false);
    expect(S().buddyRepayments.length).toBe(before);
    expect(S().smsDrafts.some((d) => d.id === draft.id)).toBe(true);
  });
});
