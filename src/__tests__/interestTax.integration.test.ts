import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The user's NDB alerts of 30 Nov 21:25: LKR 258.29 interest credited and, in
 * the same minute, LKR 25.83 "Debit Arrangement" — 10% tax withheld on it.
 * The tax is logged by itself on the interest line (net 232.46), never asked
 * about and never counted as spending; the balance matches the bank.
 */
const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let INBOX: string;
const S = () => store.useAppStore.getState();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-01T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt: new Date('2026-10-01T08:00:00') } as never);
  const card = S().cards.find((c) => c.nickname === 'Online')!.id;
  const income = S().addCategory({ name: 'Income', cardId: card, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Interest / dividends', categoryId: income, plannedMinor: 0, frequency: 'ongoing', type: 'income' } as never);
  const fees = S().addCategory({ name: 'Bank & fees', cardId: card, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Bank charges', categoryId: fees, plannedMinor: 0, frequency: 'ongoing' } as never);
  S().setAccountBalance(card, rs(295_373.77));
}, 60_000);

describe('NDB "Debit Arrangement" — tax on interest', () => {
  it('interest and its tax stay in Smart Detect until confirmed', { timeout: 60_000 }, () => {
    vi.setSystemTime(new Date('2026-11-30T21:30:00'));
    S().setPeriod('2026-11');
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(
      INBOX,
      [
        'LKR 258.29 credited to AC XXXXXXXX6796 on 30 Nov 2026 21:25 as Interest - Capitalise. Avl Bal 295,606.23 Call 94112448888 for info',
        'LKR 25.83 debited from AC XXXXXXXX6796 on 30 Nov 2026 21:25 as Debit Arrangement. Avl Bal 295,606.23 Call 94112448888 for info',
      ].join('\n---\n') + '\n',
    );
    S().syncSmsNow();
    const line = S().subcategories.find((s) => s.name === 'Interest / dividends')!.id;
    const interest = S().smsDrafts.find((d) => d.parsed.raw.includes('258.29'));
    expect(interest).toBeDefined();
    S().confirmDraft(interest!.id, { subcategoryId: line });
    const tax = S().smsDrafts.find((d) => d.parsed.raw.includes('25.83'));
    expect(tax).toBeDefined();
    S().confirmDraft(tax!.id, { subcategoryId: line });
    expect(S().smsDrafts).toHaveLength(0);

    const net = S()
      .history.transactions.filter((t) => t.subcategoryId === line && t.period === '2026-11' && t.deletedAt == null)
      .reduce((sum, t) => sum + t.amountMinor, 0);
    expect(net).toBe(rs(232.46));
    expect(selectors.selectBoardTotals(S()).paidMinor).toBe(0);
    expect(selectors.selectCardViews(S()).find((v) => v.card.nickname === 'Online')!.balanceMinor).toBe(rs(295_606.23));
  });
});
