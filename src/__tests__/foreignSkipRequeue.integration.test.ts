import './harness/nativeMocks';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * A message hidden as "not one of your accounts" comes back once it is.
 *
 * Real device, Nov 2026: eight of the user's own ••5891 card payments were
 * skipped while "Ignore other people's accounts" was on and the account was
 * not added. Switching the toggle off — or adding the account — changed
 * nothing; the skip was permanent.
 */
let store: typeof import('~/store/useAppStore');
let repos: typeof import('~/db/repositories');
const S = () => store.useAppStore.getState();
const fs = () => (globalThis as unknown as { __mockFiles: Map<string, string> }).__mockFiles;
const QUEUE = 'file:///app/Documents/.sms-intake';

const FUEL =
  'Dear MR M N LAHIRU DILSHAN,LKR 12,250.00 Debited from your A/c XXXXXXXX5891 on 08/11/2026 at 11:46.AvlBal LKR 312,249.84. @ J M S FUEL MART MAKOLA. ATM POS Transaction.Thank you for banking with us.';
const SPAR =
  'Dear MR M N LAHIRU DILSHAN,LKR 3,760.00 Debited from your A/c XXXXXXXX5891 on 07/11/2026 at 21:32.AvlBal LKR 324,519.84. @ SPAR - -KELANIYA KELANIYA. ATM POS Transaction.Thank you for banking with us.';

let seq = 0;
function arrive(text: string) {
  fs().set(`${QUEUE}/${1762500000000 + seq++}-F.txt`, text);
  S().drainSmsInbox();
  S().loadSmsDrafts();
}
const queued = (text: string) => S().smsDrafts.some((d) => d.parsed.raw === text);

beforeAll(async () => {
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  repos = await import('~/db/repositories');
  S().refresh();
  S().addCard({ nickname: 'Online', bankId: 'ndb', isCard: false, sortOrder: 0, accountNumber: '106001916796' } as never);
  repos.settingsRepo.set(repos.SETTINGS_KEYS.hideForeignAccounts, 'true');
});

describe('skipped other-account messages', () => {
  it('are skipped while the account is unknown and hiding is on', () => {
    arrive(FUEL);
    arrive(SPAR);
    expect(queued(FUEL)).toBe(false);
    expect(queued(SPAR)).toBe(false);
  });

  it('come back when the account is added', () => {
    S().addCard({ nickname: 'Card', bankId: 'boc', isCard: false, sortOrder: 1, accountNumber: '000000005891' } as never);
    expect(queued(FUEL)).toBe(true);
    expect(queued(SPAR)).toBe(true);
    expect(S().smsDrafts.find((d) => d.parsed.raw === FUEL)?.amountMinor).toBe(1_225_000);
  });

  it('are not queued twice by a second recheck', () => {
    const before = S().smsDrafts.length;
    S().recheckQueueAfterAccountChange();
    expect(S().smsDrafts.length).toBe(before);
  });

  it('come back when hiding is switched off, for an account never added', () => {
    const OTHER = FUEL.replace('5891', '7777').replace('12,250.00', '1,111.00');
    arrive(OTHER);
    expect(queued(OTHER)).toBe(false);
    repos.settingsRepo.set(repos.SETTINGS_KEYS.hideForeignAccounts, 'false');
    S().recheckQueueAfterAccountChange();
    expect(queued(OTHER)).toBe(true);
  });
});
