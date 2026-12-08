import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: Needs-you residual for each account over a COPIED device DB. */
describe.skipIf(!process.env.MM_TEST_DB)('needs you probe', () => {
  it('runs', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const sel = await import('~/store/selectors');
    const { bankCheck } = await import('~/features/accounts/logic/ledgerStatement');
    const { waitingFor } = await import('~/features/accounts/logic/waitingDrafts');
    const S = () => useAppStore.getState();
    S().refresh();
    S().loadSmsDrafts();
    const ledgers = sel.selectAccountLedgers(S());
    const out: any[] = [];
    for (const card of S().cards.filter((c) => !c.isCard)) {
      const ledger = ledgers.get(card.id);
      if (!ledger) continue;
      const check = bankCheck(ledger, S().history.checkpoints.filter((cp) => cp.cardId === card.id && !cp.leg));
      if (!check) continue;
      const old = waitingFor(S().smsDrafts, S().cards, card.id, null, 'LKR', check.at);
      const now = waitingFor(S().smsDrafts, S().cards, card.id, null, 'LKR', check.at, check.previousAt ?? null);
      out.push({ acct: card.nickname, gap: check.gapMinor / 100, oldResidual: (check.gapMinor - old.minor) / 100, newResidual: (check.gapMinor - now.minor) / 100, waiting: now.names });
    }
    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify(out, null, 1));
  });
});
