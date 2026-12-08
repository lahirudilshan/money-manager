import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Every user has a Cash wallet, and ATM cash goes INTO it — never "Cash /
 * pocket money" spending.
 */
const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let INBOX: string;
const S = () => store.useAppStore.getState();
const balanceOf = (id: string) => selectors.selectCardViews(S()).find((v) => v.card.id === id)!.balanceMinor;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-01T08:00:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
}, 60_000);

describe('Cash wallet', () => {
  it('exists for every user, with no setup', () => {
    const wallets = S().cards.filter((c) => c.kind === 'wallet');
    expect(wallets).toHaveLength(1);
    expect(wallets[0].nickname).toBe('Cash wallet');
  });

  it('the last wallet cannot be deleted', () => {
    S().deleteCard('cash-wallet');
    expect(S().cards.some((c) => c.id === 'cash-wallet')).toBe(true);
  });

  it('ATM cash moves bank → wallet, no spending', { timeout: 60_000 }, () => {
    S().addCard({ nickname: 'Main', bankId: 'hnb', bankName: 'HNB', isCard: false, sortOrder: 1, createdAt: new Date('2026-10-01T08:00:00') } as never);
    const bank = S().cards.find((c) => c.nickname === 'Main')!.id;
    S().setAccountBalance(bank, rs(50_000));

    vi.setSystemTime(new Date('2026-11-03T10:00:00'));
    S().setPeriod('2026-11');
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(INBOX, 'HNB ATM Withdrawal e-Receipt\nAmt(Approx.): 7000.00 LKR\nAvl Bal: 43000.00 LKR\n');
    S().syncSmsNow();
    const atm = S().smsDrafts.find((d) => d.parsed.kind === 'atm');
    expect(atm).toBeDefined();

    const spentBefore = S().history.transactions.length;
    S().moveDraftToWallet(atm!.id);
    expect(S().smsDrafts.some((d) => d.id === atm!.id)).toBe(false);
    expect(S().history.transactions.length).toBe(spentBefore);
    expect(balanceOf('cash-wallet')).toBe(rs(7_000));
    // HNB's e-receipt names no account — the user's one HNB account paid it.
    expect(balanceOf(bank)).toBe(rs(43_000));
  });
});
