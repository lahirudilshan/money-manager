import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';
describe.skipIf(!process.env.MM_TEST_DB)('detection agreement probe', () => {
  it('replays confirmed payments', async () => {
    (await import('~/db/client')).initialiseDatabase();
    const m = await import('~/store/useAppStore');
    const S = () => m.useAppStore.getState();
    S().refresh();
    const { parseSms } = await import('~/features/sms/logic/smsParser');
    const { reconcileSms } = await import('~/features/sms/logic/smsReconcile');
    const { merchantRuleRepo } = await import('~/db/repositories');
    const st = S();
    const board = { subcategories: st.subcategories, categories: st.categories, cards: st.cards } as never;
    const rules = merchantRuleRepo.all();
    const { smsInboxRepo } = await import('~/db/repositories');
    const { buildCategoryHistory } = await import('~/features/sms/logic/categoryHistory');
    const history = buildCategoryHistory(smsInboxRepo.confirmedWithLine(), parseSms, new Set(st.subcategories.map((l) => l.id)));
    const names = new Map(st.subcategories.map((s) => [s.id, s.name]));
    let agree = 0, total = 0;
    const bad: string[] = [];
    for (const t of st.history.transactions) {
      if (!t.note || !names.has(t.subcategoryId)) continue;
      const p = parseSms(t.note);
      if (!p) continue;
      total++;
      const d = reconcileSms(p, board, 'x', rules, { currency: st.currency || 'LKR', usdRate: st.usdRate }, history);
      if (d.subcategoryId === t.subcategoryId) agree++;
      else bad.push(`${names.get(t.subcategoryId)} ← suggested ${names.get(d.subcategoryId) ?? '(none)'} [${d.confidence}] · ${p.kind} ${p.amountMinor / 100} ${p.merchant}`);
    }
    writeFileSync(process.env.MM_TEST_OUT!, `agree ${agree}/${total}\n` + bad.join('\n'));
  });
});
