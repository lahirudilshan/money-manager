import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: today's Smart Detect drafts of a COPIED device DB — amount, line, alternatives, month. */
describe.skipIf(!process.env.MM_TEST_DB)('today drafts probe', () => {
  it('dumps', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const { paymentMonth } = await import('~/features/budget/logic/paymentMonth');
    const { alertMoment } = await import('~/features/accounts/logic/balanceCheckpoints');
    const S = () => useAppStore.getState();
    S().refresh();
    S().pruneSmsQueue();
    S().loadSmsDrafts();
    const lines = new Map(S().subcategories.map((s) => [s.id, s]));
    const cats = new Map(S().categories.map((c) => [c.id, c.name]));
    const name = (id: string) => {
      const l = lines.get(id);
      return l ? `${cats.get(l.categoryId)} › ${l.name}` : null;
    };
    const out = S().smsDrafts.map((d) => {
      const line = lines.get(d.subcategoryId);
      let month: string | null = null;
      try {
        const at = alertMoment((d.parsed as any).date ?? null, (d.parsed as any).time ?? null) ?? new Date(d.createdAt);
        if (line) {
          const paid = new Set(S().history.transactions.filter((t) => t.subcategoryId === line.id && !t.deletedAt && t.amountMinor > 0).map((t) => t.period));
          month = paymentMonth({ occurredAt: at, frequency: line.frequency, dueDay: line.dueDay ?? null, paidPeriods: paid }).period;
        }
      } catch (e) { month = `err ${String(e)}`; }
      return {
        raw: d.parsed.raw.slice(0, 120),
        kind: d.parsed.kind,
        dir: d.parsed.direction,
        amount: d.amountMinor / 100,
        foreign: d.foreign ? `${d.foreign.currency} ${d.foreign.amountMinor / 100}` : null,
        suggested: name(d.subcategoryId),
        confidence: d.confidence,
        month,
        alts: d.matches.slice(0, 4).map((m) => `${name(m.subcategoryId)} ${m.score.toFixed(2)}`),
        hint: d.hint,
        guesses: d.guesses?.slice(0, 3),
      };
    });
    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify(out, null, 1));
  });
});
