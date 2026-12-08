import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';
describe.skipIf(!process.env.MM_TEST_DB)('invariants probe', () => {
  it('checks every month', async () => {
    (await import('~/db/client')).initialiseDatabase();
    const m = await import('~/store/useAppStore');
    const { computePlanInsights } = await import('~/features/budget/logic/planInsights');
    const { monthStatement } = await import('~/features/accounts/logic/ledgerStatement');
    const S = () => m.useAppStore.getState();
    S().refresh();
    const out: string[] = [];
    const periods = [...new Set(S().history.transactions.map((t) => t.period))].sort();
    for (const period of periods) {
      S().setPeriod(period);
      const views = m.selectCategoryViews(S());
      const totals = m.selectBoardTotals(S());
      const ins = computePlanInsights(views, period);
      // Still to pay includes unpaid card payments, so it pairs with paidOut/plannedOut.
      if (Math.abs(ins.unpaid.amountMinor + totals.paidOutMinor - totals.plannedOutMinor) > 1)
        out.push(`${period}: still-to-pay ${ins.unpaid.amountMinor / 100} + paid ${totals.paidOutMinor / 100} ≠ planned ${totals.plannedOutMinor / 100}`);
      const r = m.selectRatios(S());
      if (m.selectTotalIncome(S()) > 0 && Math.abs(r.loanPct + r.livingPct + r.freePct - 100) > 0.1)
        out.push(`${period}: ratios sum ${r.loanPct + r.livingPct + r.freePct}`);
      for (const v of views) {
        if (v.summary.paidMinor > v.summary.totalMinor + 1) out.push(`${period}: ${v.category.name} paid ${v.summary.paidMinor} > total ${v.summary.totalMinor}`);
        if (v.summary.outstandingMinor < -1) out.push(`${period}: ${v.category.name} outstanding negative`);
      }
    }
    // Statement continuity per account leg.
    for (const [leg, ledger] of m.selectAccountLedgers(S())) {
      const months = [...new Set(ledger.movements.map((mv) => mv.period))].sort();
      let prevClose: number | null = null;
      for (const p of months) {
        const st = monthStatement(ledger, p) as any;
        const open = st.openingMinor, close = st.closingMinor;
        const sum = (st.lines ?? []).reduce((a: number, l: any) => a + l.movement.amountMinor, 0);
        if (Math.abs(open + sum - close) > 1) out.push(`${leg} ${p}: open ${open} + moves ${sum} ≠ close ${close}`);
        if (prevClose !== null && Math.abs(prevClose - open) > 1) out.push(`${leg} ${p}: opening ${open} ≠ previous closing ${prevClose}`);
        prevClose = close;
      }
      if (prevClose !== null && Math.abs(prevClose - ledger.balanceMinor) > 1) out.push(`${leg}: last closing ${prevClose} ≠ balance ${ledger.balanceMinor}`);
    }
    writeFileSync(process.env.MM_TEST_OUT!, out.length ? out.join('\n') : `OK — ${periods.length} months, all invariants hold`);
  });
});
