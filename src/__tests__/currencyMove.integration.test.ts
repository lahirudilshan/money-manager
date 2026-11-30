import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * USD converted into rupees between two of the user's own accounts: one move,
 * both real figures, nothing offered as spending or income.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let INBOX: string;
const S = () => store.useAppStore.getState();
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const view = (nickname: string) => store.selectCardViews(S()).find((v) => v.card.nickname === nickname)!;

function deliver(...messages: string[]) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, messages.join('\n---\n') + '\n');
  S().drainSmsInbox();
  S().pruneSmsQueue();
  S().loadSmsDrafts();
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-11');
  S().setUsdRate(328.15);
  const createdAt = new Date('2026-11-01');
  S().addCard({ nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false, accountNumber: '102060635584', last4: '5584', foreignAccountNumber: '102007417427', foreignLast4: '7427', foreignCurrency: 'USD', sortOrder: 0, createdAt } as never);
  S().addCard({ nickname: 'Rupees', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false, accountNumber: '102001237068', last4: '7068', sortOrder: 1, createdAt } as never);
  S().setAccountBalance(card('Salary').id, rs(8_419.14), 'foreign');
  S().setAccountBalance(card('Rupees').id, rs(28_683.97));
});

describe('USD converted at the bank’s rate', () => {
  it('pairs the USD debit with the rupee credit as one move', () => {
    vi.setSystemTime(new Date('2026-11-30T20:00:00'));
    deliver(
      'Your A/C No: ********7427 is debited with USD1,800.00 on 30 NOV 2026 ref: Transfer Debit. Your bal is USD6,619.14. If unauthorized call 0112350035',
      'Your A/C No: ********7068 is credited with LKR594,000.00 on 30 NOV 2026 ref: Credit Transfer. Your bal is LKR622,683.97. If unauthorized call 0112350035.',
    );
    expect(S().smsDrafts).toHaveLength(0);
    expect(view('Salary').foreignLeg!.balanceMinor).toBe(rs(6_619.14));
    expect(view('Rupees').balanceMinor).toBe(rs(622_683.97));
  });
});
