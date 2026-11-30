import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/**
 * Not part of the suite (skipped unless MM_TEST_DB is set): prints every
 * account's statement — the rows the Statement page shows — from a COPY of a
 * device database (scripts/dev-db.sh), to MM_TEST_OUT.
 */
describe.skipIf(!process.env.MM_TEST_DB)('statement probe', () => {
  it('dumps statements', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const selectors = await import('~/store/selectors');
    const { ledgerStatement } = await import('~/features/accounts/logic/ledgerStatement');
    const { periodKey } = await import('~/features/budget/logic/planning');
    const S = () => useAppStore.getState();
    S().refresh();
    const ledgers = selectors.selectAccountLedgers(S());
    const lines: string[] = [];
    for (const card of S().cards) {
      const ledger = ledgers.get(card.id);
      if (!ledger) continue;
      lines.push(`\n=== ${card.nickname ?? card.bankName} (${card.accountNumber}) balance ${ledger.balanceMinor / 100}`);
      for (const m of ledgerStatement(ledger, periodKey(new Date(card.createdAt)), periodKey(new Date()))) {
        lines.push(`-- ${m.period} open ${m.openingMinor / 100} in ${m.inMinor / 100} out ${m.outMinor / 100} close ${m.closingMinor / 100}`);
        for (const l of m.lines) {
          const d = l.movement.date ? new Date(l.movement.date).toISOString().slice(0, 16) : 'undated';
          lines.push(`   ${d}  ${l.movement.kind.padEnd(12)} ${String(l.movement.amountMinor / 100).padStart(12)}  bal ${String(l.balanceAfterMinor / 100).padStart(12)}  ${l.movement.label}`);
        }
      }
    }
    writeFileSync(process.env.MM_TEST_OUT!, lines.join('\n'));
  });
});
