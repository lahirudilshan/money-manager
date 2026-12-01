import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The user's case: a 9,200 WiFi bill is waiting in Smart Detect. Its SMS
 * already told the app the bank's new balance, so the account reads "Doesn't
 * match your bank — 9,200". If the user taps "Use bank's balance" BEFORE
 * confirming the bill, then confirms it, the bill must not come off twice.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let ledger: typeof import('~/features/accounts/logic/ledgerStatement');
let INBOX: string;
const S = () => store.useAppStore.getState();
const card = () => S().cards.find((c) => c.nickname === 'Online')!;
const balance = () => selectors.selectCardViews(S()).find((v) => v.card.nickname === 'Online')!.balanceMinor;
const check = () => {
  const l = selectors.selectAccountLedgers(S()).get(card().id)!;
  const own = S().history.checkpoints.filter((cp) => cp.cardId === card().id && cp.leg == null);
  return ledger.bankCheck(l, own);
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-20T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  ledger = await import('~/features/accounts/logic/ledgerStatement');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt: new Date('2026-11-01T08:00:00') } as never);
  const home = S().addCategory({ name: 'Home', cardId: card().id, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Internet', categoryId: home, plannedMinor: rs(9_200), frequency: 'monthly', dueDay: 1 } as never);
  S().setAccountBalance(card().id, rs(137_714.23));
});

describe('"Use bank\'s balance" while the bill is still in Smart Detect', () => {
  it('the waiting bill explains the whole gap', () => {
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    // An earlier alert, confirmed: the account is anchored to the bank.
    vi.setSystemTime(new Date('2026-11-30T21:30:00'));
    files.set(INBOX, 'LKR 25.00 debited from AC XXXXXXXX6796 on 30 Nov 2026 21:25 as CEFTS Transfer Charges. Avl Bal 137,714.23 Call 94112448888 for info\n');
    S().syncSmsNow();
    for (const d of S().smsDrafts) S().dismissDraft(d.id);
    S().setAccountBalance(card().id, rs(137_714.23));
    vi.setSystemTime(new Date('2026-12-01T17:00:00'));
    files.set(INBOX, 'LKR 9,200.00 debited from AC XXXXXXXX6796 as POS TXN on 01 Dec 2026 16:53 at STARLINK INTERNET.2DS 94. Avl Bal 128,514.23 Call 94112448888 for info\n');
    S().syncSmsNow();
    expect(S().smsDrafts).toHaveLength(1);
    expect(check()?.gapMinor).toBe(-rs(9_200));
  });

  it('tapping it, then confirming the bill, takes 9,200 off ONCE', () => {
    const c = check()!;
    S().setAccountBalance(card().id, c.bankMinor, undefined, { at: c.at, note: 'Unrecorded — matched to bank' });
    expect(balance()).toBe(rs(128_514.23));
    S().confirmDraft(S().smsDrafts[0].id, { subcategoryId: S().subcategories.find((s) => s.name === 'Internet')!.id });
    expect(balance()).toBe(rs(128_514.23));
  });
});
