import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: on a COPIED device DB, add DFCC ••7068 and see what the replay does. */
describe.skipIf(!process.env.MM_TEST_DB)('add hub account probe', () => {
  it('dumps', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const selectors = await import('~/store/selectors');
    const { bankCheck } = await import('~/features/accounts/logic/ledgerStatement');
    const S = () => useAppStore.getState();
    S().refresh();
    S().loadSmsDrafts();
    const out: string[] = [];
    const snap = (title: string) => {
      out.push(`--- ${title}: ${S().smsDrafts.length} drafts`);
      for (const d of S().smsDrafts) out.push(`   draft ${d.parsed.direction} ${(d.parsed.amountMinor / 100).toFixed(2)} ${d.parsed.kind} ${d.parsed.raw.slice(0, 60)}`);
      const ledgers = selectors.selectAccountLedgers(S());
      for (const [id, l] of ledgers) {
        const card = id.replace('::foreign', '');
        const leg = id.endsWith('::foreign') ? 'foreign' : null;
        const chk = bankCheck(l, (S().history.checkpoints ?? []).filter((c) => c.cardId === card && (c.leg ?? null) === leg));
        out.push(`   ${id.padEnd(28)} now ${(l.balanceMinor / 100).toFixed(2).padStart(13)} gap ${chk ? (chk.gapMinor / 100).toFixed(2) : '-'}`);
      }
    };
    snap('before');
    const card = S().addCard({ kind: 'account', bankId: 'dfcc', nickname: 'DFCC main', last4: '7068', accountNumber: null, isCard: false } as never);
    S().recheckQueueAfterAccountChange();
    S().loadSmsDrafts();
    snap(`after adding ${card.id}`);
    writeFileSync(process.env.MM_TEST_OUT!, out.join('\n'));
  });
});
