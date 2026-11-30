import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: each account leg vs the bank's latest SMS balance, on a COPIED device DB. */
describe.skipIf(!process.env.MM_TEST_DB)('bank match probe', () => {
  it('dumps', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const selectors = await import('~/store/selectors');
    const { bankCheck } = await import('~/features/accounts/logic/ledgerStatement');
    const S = () => useAppStore.getState();
    S().refresh();
    const ledgers = selectors.selectAccountLedgers(S());
    const out: string[] = [];
    for (const [id, ledger] of ledgers) {
      const card = id.replace('::foreign', '');
      const leg = id.endsWith('::foreign') ? 'foreign' : null;
      const cps = (S().history.checkpoints ?? []).filter((c) => c.cardId === card && (c.leg ?? null) === leg);
      const chk = bankCheck(ledger, cps);
      out.push(`${id.padEnd(30)} now ${(ledger.balanceMinor / 100).toFixed(2).padStart(14)}  bank ${chk ? (chk.bankMinor / 100).toFixed(2).padStart(14) : '-'.padStart(14)}  gap ${chk ? (chk.gapMinor / 100).toFixed(2) : '-'}  start ${ledger.startedFromBank ? ledger.startedFromBank.at.toISOString().slice(0, 16) : '-'}`);
    }
    writeFileSync(process.env.MM_TEST_OUT!, out.join('\n'));
  });
});
