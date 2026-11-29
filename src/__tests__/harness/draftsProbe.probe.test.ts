import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/** Not in the suite: every pending Smart Detect draft of a COPIED device DB, with what it suggests. */
describe.skipIf(!process.env.MM_TEST_DB)('drafts probe', () => {
  it('dumps drafts', async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const { useAppStore } = await import('~/store/useAppStore');
    const S = () => useAppStore.getState();
    S().refresh();
    S().pruneSmsQueue();
    S().loadSmsDrafts();
    const lines = new Map(S().subcategories.map((s) => [s.id, s]));
    const cats = new Map(S().categories.map((c) => [c.id, c.name]));
    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify({
      lines: S().subcategories.map((s) => `${cats.get(s.categoryId)} › ${s.name} (${s.type}, ${s.frequency})`),
      drafts: S().smsDrafts.map((d) => {
        const line = lines.get(d.subcategoryId);
        return {
          raw: d.parsed.raw.slice(0, 160),
          kind: d.parsed.kind,
          dir: d.parsed.direction,
          merchant: d.parsed.merchant,
          suggested: line ? `${cats.get(line.categoryId)} › ${line.name}` : null,
          hint: d.hint,
          confidence: (d as { confidence?: unknown }).confidence ?? null,
        };
      }),
    }, null, 1));
  });
});
