import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/**
 * Not part of the suite (skipped unless MM_TEST_DB is set): for every bank SMS
 * balance, the app's own balance at that moment and the gap. With complete
 * records the gap is constant (the unset opening balance); every CHANGE in the
 * gap is a missing, doubled or misplaced entry between two messages.
 */
describe.skipIf(!process.env.MM_TEST_DB)('drift probe', () => {
  it('dumps the gap at each bank balance', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const selectors = await import('~/store/selectors');
    const S = () => useAppStore.getState();
    S().refresh();
    const ledgers = selectors.selectAccountLedgers(S());
    const rows = client.expoDb.getAllSync<{ card_id: string; balance_minor: number; at: number; leg: string | null; note: string | null }>(
      "SELECT card_id, balance_minor, at, leg, note FROM balance_checkpoints WHERE deleted_at IS NULL AND source='sms' ORDER BY at",
    );
    const out: string[] = [];
    for (const card of S().cards) {
      const ledger = ledgers.get(card.id);
      if (!ledger) continue;
      out.push(`\n=== ${card.nickname}`);
      let lastGap: number | null = null;
      for (const cp of rows.filter((r) => r.card_id === card.id && !r.leg)) {
        // App balance at cp.at = now − everything after it.
        const after = ledger.movements
          .filter((m) => (m.date ? new Date(m.date).getTime() : 0) > cp.at)
          .reduce((n, m) => n + m.amountMinor, 0);
        const app = ledger.balanceMinor - after;
        const gap = cp.balance_minor - app;
        const flag = lastGap != null && gap !== lastGap ? `  <-- gap changed by ${(gap - lastGap) / 100}` : '';
        out.push(`${new Date(cp.at).toISOString().slice(0, 16)} bank ${cp.balance_minor / 100} app ${app / 100} gap ${gap / 100}${flag}  (${cp.note ?? ''})`);
        lastGap = gap;
      }
    }
    writeFileSync(process.env.MM_TEST_OUT!, out.join('\n'));
  });
});
