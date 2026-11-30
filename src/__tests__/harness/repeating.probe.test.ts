import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: bank gaps and repeating charges per account, on a COPIED device DB. */
describe.skipIf(!process.env.MM_TEST_DB)('repeating gaps probe', () => {
  it('dumps', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const selectors = await import('~/store/selectors');
    const { bankGapsFor } = await import('~/features/accounts/logic/bankGaps');
    const { repeatingGaps } = await import('~/features/accounts/logic/repeatingGaps');
    const { smsInboxRepo } = await import('~/db/repositories');
    const { parseSms } = await import('~/features/sms/logic/smsParser');
    const S = () => useAppStore.getState();
    S().refresh();
    const ledgers = selectors.selectAccountLedgers(S());
    const out: string[] = [];
    for (const [legId, ledger] of ledgers) {
      const r = bankGapsFor({ legId, ledger, checkpoints: S().history.checkpoints ?? [], accounts: S().cards, messages: smsInboxRepo.everyMessageWithStatus(), parse: parseSms });
      out.push(`== ${legId}: ${r.explained.length} gaps`);
      for (const e of r.explained) out.push(`   ${e.gap.to.toISOString().slice(0, 16)} ${(e.gap.gapMinor / 100).toFixed(2)} msgs=${e.messages.length}${e.conversion ? ` CONVERSION ${e.conversion.label} ${e.conversion.status}` : ""}`);
      for (const rep of repeatingGaps(r.explained)) out.push(`   REPEAT ${(rep.amountMinor / 100).toFixed(2)} x${rep.gaps.length}`);
    }
    writeFileSync(process.env.MM_TEST_OUT!, out.join('\n'));
  });
});
