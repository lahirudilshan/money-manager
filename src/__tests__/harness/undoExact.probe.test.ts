import './nativeMocks';
import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: every undoable action, then Undo, over a COPIED device DB — the DB must come back identical. */
describe.skipIf(!process.env.MM_TEST_DB)('undo exact probe', () => {
  it('round-trips', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { expoDb } = client as any;
    const { useAppStore } = await import('~/store/useAppStore');
    const { useUndo, allTables } = await import('~/shared/lib/undo');
    const S = () => useAppStore.getState();
    S().refresh();
    S().loadSmsDrafts();
    const dump = () => {
      const out: Record<string, string[]> = {};
      for (const t of allTables(expoDb)) {
        out[t] = expoDb
          .getAllSync(`SELECT * FROM ${t}`)
          .map((r: any) => {
            const { updated_at: _u, ...rest } = r;
            return JSON.stringify(rest);
          })
          .sort();
      }
      return out;
    };
    const diff = (a: Record<string, string[]>, b: Record<string, string[]>) => {
      const bad: string[] = [];
      for (const t of Object.keys(a)) if (JSON.stringify(a[t]) !== JSON.stringify(b[t])) bad.push(t);
      return bad;
    };
    const report: any[] = [];
    const run = (name: string, act: () => void) => {
      const before = dump();
      const drafts = S().smsDrafts.length;
      const txns = S().history.transactions.length;
      act();
      const offer = useUndo.getState().offer;
      const changed = diff(before, dump());
      useUndo.getState().undo();
      const after = dump();
      report.push({
        name,
        offered: offer?.message ?? null,
        changedTables: changed,
        notRestored: diff(before, after),
        draftsBack: S().smsDrafts.length === drafts,
        txnsBack: S().history.transactions.length === txns,
      });
    };
    const drafts = S().smsDrafts;
    const withLine = drafts.find((d) => d.subcategoryId);
    if (withLine) run('confirmDraft', () => S().confirmDraft(withLine.id));
    const atm = S().smsDrafts.find((d) => d.parsed.kind === 'atm');
    if (atm) run('moveDraftToWallet', () => S().moveDraftToWallet(atm.id));
    const any = S().smsDrafts[0];
    if (any) run('dismissDraft', () => S().dismissDraft(any.id));
    const txn = S().history.transactions[0];
    if (txn) run('deleteTransaction', () => S().deleteTransaction(txn.id));
    const move = S().history.moves[0];
    if (move) run('removeMove', () => S().removeMove(move.id));
    const rep = S().buddyRepayments[0];
    if (rep) run('deleteBuddyRepayment', () => S().deleteBuddyRepayment(rep.id));
    const loan = S().buddyLoans[0];
    if (loan) run('deleteBuddyLoan', () => S().deleteBuddyLoan(loan.id));
    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify(report, null, 1));
    for (const r of report) {
      expect(r.notRestored, r.name).toEqual([]);
      expect(r.draftsBack && r.txnsBack, r.name).toBe(true);
    }
  });
});
