import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/**
 * Not part of the suite (skipped unless MM_TEST_DB is set): a QA sweep over a
 * COPY of a real device database, through the real migrations and store.
 * Writes every invariant that does not hold to MM_TEST_OUT. Each section is a
 * question a user would ask of their own numbers ("is my balance right?",
 * "why is this income?"), answered from the data rather than a screenshot.
 *
 *   scripts/pull-device-db.sh            # keeps a readable copy under e2e/artifacts/phone-backups
 *   cp <that dayly.db> /tmp/copy.db
 *   MM_TEST_DB=/tmp/copy.db MM_TEST_OUT=/tmp/qa.json node_modules/.bin/vitest run qaAudit
 */
describe.skipIf(!process.env.MM_TEST_DB)('QA audit on a device snapshot', () => {
  it('reports broken invariants', { timeout: 120_000 }, async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const store = await import('~/store/useAppStore');
    const selectors = await import('~/store/selectors');
    const { parseSms } = await import('~/features/sms/logic/smsParser');
    const S = () => store.useAppStore.getState();
    store.repairAccountTails();
    store.repairSmsPaymentAccounts();
    store.learnTransferAmountsFromHistory();
    S().refresh();
    store.learnBalancesFromHistory(S);
    S().refresh();
    S().loadSmsDrafts();
    const db = client.expoDb;
    const out: Record<string, unknown> = {};

    const lines = new Map(S().history.lines.map((l) => [l.id, l]));
    const cats = new Map(S().history.categories.map((c) => [c.id, c]));
    const cards = new Map(S().cards.map((c) => [c.id, c]));
    const lineName = (id: string) => {
      const l = lines.get(id);
      return l ? `${cats.get(l.categoryId)?.name ?? '?'} › ${l.name}${l.archivedAt ? ' (archived)' : ''}` : `(missing ${id})`;
    };
    const txns = S().history.transactions;

    // 1. Every SMS through today's parser: what it would say now vs what was stored.
    const inbox = db.getAllSync(
      `SELECT id, raw, status, kind, direction, amount_minor AS amount, account, occurred_on AS onDay, occurred_at AS atTime, received_at AS received FROM sms_inbox WHERE deleted_at IS NULL`,
    ) as { id: string; raw: string; status: string; kind: string; direction: string; amount: number; account: string; onDay: string | null; atTime: string | null; received: number }[];
    out.parserDrift = inbox
      .map((m) => {
        const p = parseSms(m.raw);
        if (!p) return { raw: m.raw.slice(0, 100), stored: `${m.kind}/${m.direction}`, now: 'REJECTED' };
        const drift = p.kind !== m.kind || p.direction !== m.direction || (m.amount != null && p.amountMinor !== m.amount);
        return drift ? { raw: m.raw.slice(0, 100), stored: `${m.kind}/${m.direction}/${m.amount}`, now: `${p.kind}/${p.direction}/${p.amountMinor}` } : null;
      })
      .filter(Boolean);

    // 2. Direction: a credit filed on a spending line, a debit on an income line.
    out.directionMismatch = txns
      .filter((t) => t.note && /credited|debited/i.test(t.note))
      .map((t) => {
        const credit = /credited/i.test(t.note!) && !/debited/i.test(t.note!);
        const type = lines.get(t.subcategoryId)?.type;
        // A refund (reversal) on a spending line is stored negative — correct.
        const refund = /reversal|refund/i.test(t.note!) && t.amountMinor < 0;
        const bad = !refund && ((credit && type !== 'income') || (!credit && type === 'income'));
        return bad ? { name: t.name, amount: t.amountMinor / 100, period: t.period, line: lineName(t.subcategoryId), note: t.note!.slice(0, 90) } : null;
      })
      .filter(Boolean);

    // 3. The same payment recorded twice.
    const seen = new Map<string, typeof txns>();
    for (const t of txns) {
      const key = `${t.amountMinor}|${new Date(t.date).toISOString().slice(0, 10)}|${t.cardId ?? lines.get(t.subcategoryId)?.cardId}|${t.name.toLowerCase()}`;
      seen.set(key, [...(seen.get(key) ?? []), t]);
    }
    // Only when the bank's own balance says it is ONE event (see isSameBankEvent):
    // two fees the same day with different balances are two real fees.
    const { isSameBankEvent } = await import('~/features/sms/logic/smsInbox');
    const sameEvent = (g: typeof txns) => {
      const parsed = g.map((t) => (t.note ? parseSms(t.note) : null));
      return parsed.some((a, i) => a && parsed.some((b, j) => j > i && b && isSameBankEvent(a, b)));
    };
    out.duplicates = [...seen.values()]
      .filter((g) => g.length > 1 && sameEvent(g))
      .map((g) => ({ name: g[0].name, amount: g[0].amountMinor / 100, date: new Date(g[0].date).toISOString().slice(0, 10), lines: g.map((t) => lineName(t.subcategoryId)) }));

    // 4. Period disagreeing with the date (the month a payment shows in).
    // A monthly line with its own due day may count a payment for the month
    // before/after (late/early — see paymentMonth); anything else must match.
    out.periodMismatch = txns
      .filter((t) => {
        const d = new Date(t.date);
        const p = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (p === t.period) return false;
        const line = lines.get(t.subcategoryId) as { frequency?: string; dueDay?: number | null } | undefined;
        const [py, pm] = p.split('-').map(Number);
        const [ty, tm] = t.period.split('-').map(Number);
        const apart = Math.abs((py - ty) * 12 + (pm - tm));
        return !(line?.frequency === 'monthly' && line.dueDay && apart === 1);
      })
      .map((t) => ({ name: t.name, period: t.period, date: new Date(t.date).toISOString().slice(0, 10), line: lineName(t.subcategoryId) }));

    // 5. Money that reaches no account at all.
    out.unattributed = txns
      .filter((t) => {
        const l = lines.get(t.subcategoryId);
        return !(t.cardId ?? l?.cardId ?? (l && cats.get(l.categoryId)?.cardId));
      })
      .map((t) => ({ name: t.name, amount: t.amountMinor / 100, period: t.period, line: lineName(t.subcategoryId) }));

    // 6. Rules that file to a dead line, or teach an amount to an income line.
    out.suspectRules = S()
      .merchantRules.map((r) => {
        const l = r.subcategoryId ? lines.get(r.subcategoryId) : null;
        const reasons = [
          r.subcategoryId && !l ? 'line missing' : null,
          l?.archivedAt ? 'line archived' : null,
          r.pattern.startsWith('xfer:') && l?.type === 'income' ? 'amount-keyed rule on an income line' : null,
        ].filter(Boolean);
        return reasons.length ? { pattern: r.pattern, line: r.subcategoryId ? lineName(r.subcategoryId) : r.hint, reasons } : null;
      })
      .filter(Boolean);

    // 7. Balances: app vs the last balance the bank stated in an SMS.
    const latestBank = new Map<string, { at: string; amount: number; raw: string }>();
    for (const m of inbox) {
      const p = parseSms(m.raw);
      if (!p?.balance || !p.account) continue;
      const card = [...cards.values()].find((c) => c.last4 === p.account || c.foreignLast4 === p.account);
      if (!card) continue;
      const leg = card.foreignLast4 === p.account ? `${card.id}::foreign` : card.id;
      const at = `${m.onDay ?? ''} ${m.atTime ?? ''} ${String(m.received).padStart(14, '0')}`;
      const prev = latestBank.get(leg);
      if (!prev || at > prev.at) latestBank.set(leg, { at, amount: p.balance.amountMinor / 100, raw: m.raw.slice(0, 80) });
    }
    const views = selectors.selectCardViews(S());
    out.balances = views.flatMap((v) => {
      const rows = [{ leg: v.card.id, name: v.card.nickname, app: v.balanceMinor / 100, estimated: v.estimated }];
      if (v.foreignLeg) rows.push({ leg: `${v.card.id}::foreign`, name: `${v.card.nickname} ${v.foreignLeg.currency}`, app: v.foreignLeg.balanceMinor / 100, estimated: v.foreignLeg.estimated });
      return rows.map((r) => ({ ...r, bank: latestBank.get(r.leg) ?? null, diff: latestBank.get(r.leg) ? +(r.app - latestBank.get(r.leg)!.amount).toFixed(2) : null }));
    });

    // 8. Every period: selectors must not throw or produce NaN.
    const periods = [...new Set(txns.map((t) => t.period))].sort();
    out.periods = periods.map((period) => {
      try {
        S().setPeriod(period);
        const t = selectors.selectBoardTotals(S());
        const income = selectors.selectTotalIncome(S());
        const nums = [t.plannedMinor, t.paidMinor, t.outstandingMinor, income];
        return { period, income: income / 100, planned: t.plannedMinor / 100, spent: t.paidMinor / 100, bad: nums.some((n) => !Number.isFinite(n)) };
      } catch (e) {
        return { period, error: String(e) };
      }
    });

    // 9. What is waiting for the user.
    out.pendingDrafts = S().smsDrafts.map((d) => ({ raw: d.parsed.raw.slice(0, 90), hint: d.hint, suggested: d.subcategoryId ? lineName(d.subcategoryId) : null }));
    out.dismissedMoneyMoves = inbox
      .filter((m) => m.status === 'dismissed' && (m.kind === 'transfer_out' || m.kind === 'atm' || m.kind === 'purchase'))
      .map((m) => ({ kind: m.kind, amount: m.amount / 100, raw: m.raw.slice(0, 90) }));

    // 10. Full movement list for any account the bank disagrees with or that is negative.
    const ledgers = selectors.selectAccountLedgers(S());
    out.suspectLedgers = (out.balances as { leg: string; app: number; diff: number | null }[])
      .filter((b) => b.app < 0 || (b.diff != null && Math.abs(b.diff) > 1))
      .map((b) => ({
        leg: b.leg,
        movements: ledgers.get(b.leg)?.movements.slice(0, 15).map((m) => [m.period, m.kind, m.label, m.amountMinor / 100]),
      }));

    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify(out, null, 1));
  });
});
