import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: Money-to-move per account and line, over a COPIED device DB. */
describe.skipIf(!process.env.MM_TEST_DB)('money to move probe', () => {
  it('dumps', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const sel = await import('~/store/selectors');
    const { resolveCardId, appliesToPeriod } = await import('~/features/budget/logic/planning') as any;
    const { monthlyPlanOf } = await import('~/features/accounts/logic/accountLedger') as any;
    const S = () => useAppStore.getState();
    S().refresh();
    const st = S();
    const accounts = sel.selectAccountTransfers(st);
    const views = sel.selectCategoryViews(st);
    const out: any = { period: st.period, accounts: [], totals: (sel as any).selectTotals ? (sel as any).selectTotals(st) : null };
    for (const a of accounts) {
      const lines: any[] = [];
      for (const v of views) for (const sub of v.rawSubcategories) {
        if (resolveCardId(sub.cardId, v.category.cardId) !== a.card.id || sub.type === 'income') continue;
        const line = v.subcategories.find((p: any) => p.id === sub.id);
        if (!line) continue;
        lines.push({ cat: v.category.name, line: sub.name, type: sub.type, freq: sub.frequency, paysCard: sub.paysCardId, loan: sub.loanId, plan: sub.plannedMinor / 100, applies: appliesToPeriod(line, st.period), month: monthlyPlanOf(sub, st.period) / 100 });
      }
      out.accounts.push({ acct: a.card.nickname, planned: a.plannedHomeMinor / 100, toMove: a.toTransferHomeMinor / 100, lines });
    }
    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify(out, null, 1));
  });
});
