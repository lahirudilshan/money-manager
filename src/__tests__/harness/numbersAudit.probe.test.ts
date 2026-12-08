import './nativeMocks';
import { describe, it } from 'vitest';
import { writeFileSync } from 'node:fs';

/**
 * Not part of the suite (skipped unless MM_TEST_DB is set): a NUMBERS AUDIT
 * over a COPY of a real device database. Every figure a screen prints is
 * worked out the way that screen works it out, then checked against the same
 * figure on every other screen that shows it, and against the records under
 * it. Each failed check is a place where two screens disagree, or a total
 * does not add up from its parts.
 *
 *   scripts/dev-db.sh && cp .dev-db/dayly.db /tmp/copy.db
 *   MM_TEST_DB=/tmp/copy.db MM_TEST_OUT=/tmp/audit.json node_modules/.bin/vitest run numbersAudit
 */
describe.skipIf(!process.env.MM_TEST_DB)('numbers audit on a device snapshot', () => {
  it('cross-checks every figure', { timeout: 180_000 }, async () => {
    const client = await import('~/db/client');
    client.initialiseDatabase();
    const store = await import('~/store/useAppStore');
    const sel = await import('~/store/selectors');
    const planning = await import('~/features/budget/logic/planning');
    const { computePlanInsights } = await import('~/features/budget/logic/planInsights');
    const { monthStatement } = await import('~/features/accounts/logic/ledgerStatement');
    const { periodFlow, monthlyPlanOf, foreignLegId } = await import('~/features/accounts/logic/accountLedger');
    const { accountsSummary } = await import('~/features/accounts/logic/accountsSummary');
    const { toHomeMinor, fromHomeMinor } = await import('~/features/accounts/logic/accountCurrency');
    const { transactionSplitRepo } = await import('~/db/repositories/board');
    const { parseSms } = await import('~/features/sms/logic/smsParser');
    const { isDeclaredTwin } = await import('~/features/budget/logic/foreignPlan');
    const S = () => store.useAppStore.getState();
    // What launch does before anything is shown.
    store.repairAccountTails();
    store.repairSmsPaymentAccounts();
    store.learnTransferAmountsFromHistory();
    S().refresh();
    store.learnBalancesFromHistory(S);
    S().refresh();
    S().loadSmsDrafts?.();

    type Finding = { area: string; period?: string; what: string; a: number | string; b: number | string; diff?: number };
    const findings: Finding[] = [];
    const checks: Record<string, number> = {};
    const r = (m: number) => Math.round(m) / 100;
    const eq = (area: string, period: string | undefined, what: string, a: number, b: number, tol = 1) => {
      checks[area] = (checks[area] ?? 0) + 1;
      if (!Number.isFinite(a) || !Number.isFinite(b)) findings.push({ area, period, what: `${what} (NOT A NUMBER)`, a: String(a), b: String(b) });
      else if (Math.abs(a - b) > tol) findings.push({ area, period, what, a: r(a), b: r(b), diff: r(a - b) });
    };

    const hist = S().history;
    const lineById = new Map(hist.lines.map((l) => [l.id, l]));
    const catById = new Map(hist.categories.map((c) => [c.id, c]));
    const lineName = (id: string) => {
      const l = lineById.get(id);
      return l ? `${catById.get(l.categoryId)?.name ?? '?'} › ${l.name}` : id;
    };
    const live = hist.transactions.filter((t) => t.deletedAt == null);
    const allSplits = [...transactionSplitRepo.byTransactions(live.map((t) => t.id)).values()].flat();
    const splitsOf = new Map<string, typeof allSplits>();
    for (const s of allSplits) splitsOf.set(s.transactionId, [...(splitsOf.get(s.transactionId) ?? []), s]);
    /** What a line is charged in a month, straight from the rows (split-aware). */
    const chargedFromRows = (lineId: string, period: string) => {
      let sum = 0;
      for (const t of live) {
        if (t.period !== period) continue;
        const parts = splitsOf.get(t.id);
        if (parts?.length) sum += parts.filter((p) => p.subcategoryId === lineId).reduce((a, p) => a + p.amountMinor, 0);
        else if (t.subcategoryId === lineId) sum += t.amountMinor;
      }
      return sum;
    };

    const now = new Date();
    const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const periods = [...new Set([...live.map((t) => t.period), current])].sort();
    const perMonth: unknown[] = [];

    for (const period of periods) {
      S().setPeriod(period);
      const state = S();
      const views = sel.selectCategoryViews(state);
      const board = sel.selectBoardTotals(state);
      const income = sel.selectTotalIncome(state);
      const ratios = sel.selectRatios(state);
      const plan = computePlanInsights(views, period);
      const month = sel.selectMonthInsights(state);
      const moves = sel.selectAccountTransfers(state);
      const cards = sel.selectCardViews(state);

      // ── Board: category totals and the board header ────────────────────
      let sumTotal = 0, sumPaid = 0, sumOut = 0;
      for (const v of views) {
        const spend = v.subcategories.filter((s) => planning.appliesToPeriod(s, period) && planning.isSpend(s));
        eq('board.category', period, `${v.category.name}: total = Σ lines`, v.summary.totalMinor, spend.reduce((a, s) => a + planning.monthlyAmount(s), 0));
        eq('board.category', period, `${v.category.name}: total − paid = outstanding`, v.summary.totalMinor - v.summary.paidMinor, v.summary.outstandingMinor);
        sumTotal += v.summary.totalMinor; sumPaid += v.summary.paidMinor; sumOut += v.summary.outstandingMinor;
        if (v.summary.outstandingMinor < -1) findings.push({ area: 'board.category', period, what: `${v.category.name}: outstanding negative`, a: r(v.summary.outstandingMinor), b: 0 });

        // ── Line screen vs board: what a line is charged ──────────────────
        for (const line of v.subcategories) {
          const raw = v.rawSubcategories.find((s) => s.id === line.id)!;
          const rows = chargedFromRows(line.id, period);
          const entries = sel.selectTransactionEntries(state, line.id).reduce((a, e) => a + e.shareMinor, 0);
          eq('line.entries', period, `${lineName(line.id)}: line screen entries = rows`, entries, rows);
          if (raw.frequency === 'ongoing' || (raw.type === 'income' && rows !== 0)) {
            eq('line.board', period, `${lineName(line.id)}: board actual = entries`, line.actualMinor ?? 0, rows);
          } else if (rows !== 0 && line.actualMinor != null) {
            eq('line.board', period, `${lineName(line.id)}: dated bill actual = entries`, line.actualMinor, rows);
          }
          // The chart counts entries, else a typed figure for the month (as billActual does).
          const histRow = sel.selectMonthlyHistory(line.id, 24).find((h) => h.period === period);
          const expectHist = rows !== 0 ? rows : raw.frequency !== 'ongoing' && (line.actualMinor ?? 0) > 0 ? line.actualMinor! : 0;
          if (histRow || expectHist) eq('line.history', period, `${lineName(line.id)}: history chart = board`, histRow?.totalMinor ?? 0, expectHist);
        }
      }
      eq('board.header', period, 'board planned = Σ categories', board.plannedMinor, sumTotal);
      eq('board.header', period, 'board paid = Σ categories', board.paidMinor, sumPaid);
      eq('board.header', period, 'board outstanding = Σ categories', board.outstandingMinor, sumOut);
      eq('board.header', period, 'plannedOut = income − ratios.disposable', board.plannedOutMinor, income - ratios.disposableMinor);
      eq('board.header', period, 'ratios loan+living = plannedOut', income - ratios.disposableMinor, board.plannedOutMinor);
      if (income > 0) eq('board.header', period, 'ratios sum to 100%', (ratios.loanPct + ratios.livingPct + ratios.freePct) * 100, 10000, 10);
      // Everything still to leave this month: spending outstanding + unpaid card payments.
      const toPay = board.outstandingMinor + (board.plannedOutMinor - board.plannedMinor) - (board.paidOutMinor - board.paidMinor);
      eq('list.insights', period, 'List "still to pay" = everything still to leave', plan.unpaid.amountMinor, toPay);
      eq('list.insights', period, 'List paid + still to pay = planned', board.paidOutMinor + plan.unpaid.amountMinor, board.plannedOutMinor);
      eq('month.insights', period, 'Month "STILL TO PAY" = List "still to pay"', month.stillToPayMinor, plan.unpaid.amountMinor);
      // The month screen's per-category bars vs the board (spend only, as both count it).
      for (const c of month.categories) {
        const v = views.filter((x) => x.category.name === c.name);
        eq('month.insights', period, `Month "${c.name}" spent = category paid/logged`, c.spentMinor,
          v.reduce((a, x) => a + x.subcategories.filter((s) => planning.isSpend(s) && planning.appliesToPeriod(s, period))
            .reduce((b, s) => b + planning.monthlyAmountOf(s, s.actualMinor ?? (s.frequency !== 'ongoing' && s.status === 'paid' ? s.plannedMinor : 0)), 0), 0));
      }
      eq('month.insights', period, 'Month spent = Home SPENT (spend part)', month.spentMinor,
        views.reduce((a, x) => a + x.subcategories.filter((s) => planning.isSpend(s) && planning.appliesToPeriod(s, period))
          .reduce((b, s) => b + planning.monthlyAmountOf(s, s.actualMinor ?? (s.status === 'paid' ? s.plannedMinor : 0)), 0), 0));

      // ── Income tab ─────────────────────────────────────────────────────
      const incExpected = views.reduce((a, v) => a + v.summary.income.expectedMinor, 0);
      const incReceived = views.reduce((a, v) => a + v.summary.income.receivedMinor, 0);

      // ── Money to move vs account screens vs ledger plan ────────────────
      eq('move.header', period, 'Money to move header = Σ rows', sel.selectMonthlyConversion(state),
        moves.reduce((a, m) => a + (m.recordedMinor != null ? toHomeMinor(m.recordedMinor, m.card, state.currency, state.rates) : m.plannedHomeMinor), 0), 100);
      for (const m of moves) {
        // Account detail "What this account funds" — same rows, as that screen sums them.
        // It shows actual-when-logged, else plan; so it equals the plan where nothing is over.
        const onAcct = views.flatMap((cv) => cv.subcategories.filter((s) => planning.appliesToPeriod(s, period) && s.type !== 'income' &&
            planning.resolveCardId(cv.rawSubcategories.find((x) => x.id === s.id)?.cardId, cv.category.cardId) === m.card.id));
        const fundsTotal = onAcct.reduce((x, s) => x + planning.monthlyAmount(s), 0);
        const planOf = onAcct.reduce((x, s) => x + planning.monthlyAmountOf(s, s.plannedMinor), 0);
        eq('account.funds', period, `${m.card.nickname}: Money to move = Σ line plans`, m.plannedHomeMinor, planOf);
        const overOrUnder = onAcct.reduce((x, s) => x + planning.monthlyAmount(s) - planning.monthlyAmountOf(s, s.plannedMinor), 0);
        eq('account.funds', period, `${m.card.nickname}: "What this funds" = plan + logged difference`, fundsTotal, m.plannedHomeMinor + overOrUnder);
      }

      // ── Accounts tab, account screen, statement ────────────────────────
      const ledgers = sel.selectAccountLedgers(state);
      for (const v of cards) {
        const legs: [string, number, any][] = [[v.card.id, v.balanceMinor, v.flow]];
        if (v.foreignLeg) legs.push([foreignLegId(v.card.id), v.foreignLeg.balanceMinor, v.foreignLeg.flow]);
        for (const [leg, bal, flow] of legs) {
          const ledger = ledgers.get(leg);
          if (!ledger) continue;
          const name = `${v.card.nickname}${leg.endsWith('::foreign') ? ' (foreign)' : ''}`;
          eq('account.balance', period, `${name}: card balance = ledger`, bal, ledger.balanceMinor);
          eq('account.flow', period, `${name}: open + in − out = close`, flow.openingMinor + flow.inMinor - flow.outMinor, flow.closingMinor);
          const st = monthStatement(ledger, period) as any;
          eq('account.statement', period, `${name}: statement opening = tile opening`, st.openingMinor, flow.openingMinor);
          eq('account.statement', period, `${name}: statement closing = tile closing`, st.closingMinor, flow.closingMinor);
          const stSum = (st.lines ?? []).reduce((a: number, l: any) => a + l.movement.amountMinor, 0);
          eq('account.statement', period, `${name}: statement rows add up`, st.openingMinor + stSum, st.closingMinor);
          if (period === current) eq('account.balance', period, `${name}: this month's closing = balance`, flow.closingMinor, bal);
          const pf = periodFlow(ledger, period);
          eq('account.flow', period, `${name}: in − out = Σ movements`, pf.inMinor - pf.outMinor, pf.movements.reduce((a, mv) => a + mv.amountMinor, 0));
        }
        // "to pay" on the tile = unpaid lines on this account (board rules).
        let unpaid = 0;
        for (const cv of views) for (const s of cv.subcategories) {
          const raw = cv.rawSubcategories.find((x) => x.id === s.id)!;
          if (planning.resolveCardId(raw.cardId, cv.category.cardId) !== v.card.id || raw.type === 'income' || !planning.appliesToPeriod(s, period)) continue;
          unpaid += raw.frequency === 'ongoing' ? Math.max(0, s.plannedMinor - (s.actualMinor ?? 0)) : s.status !== 'paid' ? planning.monthlyAmount(s) : 0;
        }
        eq('account.toPay', period, `${v.card.nickname}: tile "to pay" = unpaid lines`, v.committedMinor, fromHomeMinor(unpaid, v.card, state.currency, state.rates));
      }
      const summary = accountsSummary(cards, state.currency, state.rates);
      const boardUnpaidOnAccounts = cards.filter((v) => !v.card.isCard).reduce((a, v) => a + toHomeMinor(v.committedMinor, v.card, state.currency, state.rates), 0);
      eq('accounts.summary', period, 'Accounts "Bills still to pay" = Σ tiles', summary.toPayMinor, boardUnpaidOnAccounts);
      eq('accounts.summary', period, 'Accounts "Bills still to pay" = board outstanding (+card payoffs)', summary.toPayMinor, board.outstandingMinor + (board.plannedOutMinor - board.plannedMinor) - (board.paidOutMinor - board.paidMinor));

      // ── Income tab: hero vs the rows under it ──────────────────────────
      const boardIncomeRows = views.flatMap((v) => v.rawSubcategories
        .filter((l) => l.type === 'income' && !state.incomes.some((i) => isDeclaredTwin(l, i)))
        .map((l) => ({ l, received: v.subcategories.find((p) => p.id === l.id)?.actualMinor ?? 0 })));
      const ib = sel.selectIncomeBreakdown(state);
      const incomeRowsSum = state.incomes.reduce((a, i) => a + (ib.declared.get(i.id) ?? i.amountMinor), 0) +
        boardIncomeRows.filter(({ l }) => !/\btransfers?\b/i.test(l.name)).reduce((a, { l, received }) => a + Math.max(l.plannedMinor, ib.received.get(l.id) ?? received), 0);
      eq('income.tab', period, 'Income hero = Σ SOURCES + ON THE BOARD rows', income, incomeRowsSum);
      eq('income.tab', period, 'Income LEFT = Home LEFT AFTER PLAN', income - board.plannedOutMinor, ratios.disposableMinor);

      // ── Loans tab vs the board's loan lines ────────────────────────────
      const loanViews = sel.selectLoanViews(state);
      for (const lv of loanViews) {
        const lines = views.flatMap((v) => v.rawSubcategories.filter((s) => s.loanId === lv.loan.id));
        for (const l of lines) eq('loans.tab', period, `${lv.loan.name}: installment = board line plan`, lv.installmentMinor, l.plannedMinor, 100);
      }
      // The Loans tab shows the SCHEDULE (installments); the board what was paid. Both from one plan:
      const loanLinesPlan = views.reduce((a, v) => a + v.rawSubcategories.filter((s) => s.loanId && !s.archivedAt).reduce((b, s) => b + s.plannedMinor, 0), 0);
      eq('loans.tab', period, 'Loans tab monthly = loan lines planned on the board', loanViews.reduce((a, v) => a + v.installmentMinor, 0), loanLinesPlan, 200);

      // ── List date-range card for this calendar month ───────────────────
      const [py, pm] = period.split('-').map(Number);
      const span = { from: new Date(py, pm - 1, 1), to: new Date(py, pm, 1) };
      const range = sel.selectRangeSpending(state, span, []);
      let byDateOut = 0, byDateIn = 0;
      for (const t of live) {
        const at = new Date(t.date).getTime();
        if (at < span.from.getTime() || at >= span.to.getTime()) continue;
        const parts = splitsOf.get(t.id)?.length ? splitsOf.get(t.id)! : [{ subcategoryId: t.subcategoryId, amountMinor: t.amountMinor }];
        for (const p of parts) {
          const l = lineById.get(p.subcategoryId);
          if (!l) continue;
          if (l.type === 'income') { if (!/\btransfers?\b/i.test(l.name)) byDateIn += p.amountMinor; }
          else if (!l.paysCardId) byDateOut += p.amountMinor;
        }
      }
      eq('list.range', period, 'List range card OUT = payments dated in the month', range.outMinor, byDateOut);
      eq('list.range', period, 'List range card IN = income dated in the month', range.inMinor, byDateIn);
      eq('list.range', period, 'List range card OUT = Σ category buckets', range.outMinor, range.buckets.reduce((a, b) => a + b.outMinor, 0));

      // ── Category history screen (per category, this month) ─────────────
      for (const v of views) {
        const ids = new Set(hist.lines.filter((l) => l.categoryId === v.category.id).map((l) => l.id));
        const screen = live.filter((t) => t.period === period && ids.has(t.subcategoryId)).reduce((a, t) => a + t.amountMinor, 0);
        const charged = [...ids].reduce((a, id) => a + chargedFromRows(id, period), 0);
        eq('category.history', period, `${v.category.name}: history month total = entries charged (splits)`, screen, charged);
      }

      perMonth.push({
        period,
        income: r(income), incomeExpectedOnBoard: r(incExpected), incomeReceivedOnBoard: r(incReceived),
        planned: r(board.plannedMinor), plannedOut: r(board.plannedOutMinor), paid: r(board.paidMinor), outstanding: r(board.outstandingMinor),
        loan: r(ratios.loanMinor), free: r(ratios.disposableMinor),
        moneyToMove: r(sel.selectMonthlyConversion(state)),
        accountsToPay: r(summary.toPayMinor), accountsTotal: summary.totalMinor == null ? null : r(summary.totalMinor),
      });
    }

    // ── Ledger vs records: every payment reaches exactly one account ───────
    S().setPeriod(current);
    const state = S();
    const ledgers = sel.selectAccountLedgers(state);
    const inLedger = new Map<string, number>();
    for (const l of ledgers.values()) for (const m of l.movements) if (m.transactionId) inLedger.set(m.transactionId, (inLedger.get(m.transactionId) ?? 0) + 1);
    const cardsById = new Map(state.cards.map((c) => [c.id, c]));
    const startOf = (cardId: string) => { const c = cardsById.get(cardId); return c ? new Date(c.createdAt).toISOString().slice(0, 7) : '9999'; };
    const missingFromLedger = live.filter((t) => {
      const acct = t.cardId ?? lineById.get(t.subcategoryId)?.cardId ?? catById.get(lineById.get(t.subcategoryId)?.categoryId ?? '')?.cardId;
      return acct && !inLedger.has(t.id) && t.amountMinor !== 0 && t.period >= startOf(acct);
    });
    checks['ledger.coverage'] = live.length;
    for (const t of missingFromLedger) findings.push({ area: 'ledger.coverage', period: t.period, what: `payment on no account statement: ${t.name} (${lineName(t.subcategoryId)})`, a: r(t.amountMinor), b: 0 });
    for (const [id, n] of inLedger) if (n > 2) findings.push({ area: 'ledger.coverage', what: `payment on ${n} statements: ${live.find((t) => t.id === id)?.name}`, a: n, b: 1 });

    // ── Moves between own accounts net to zero ─────────────────────────────
    const moveLegs = new Map<string, number[]>();
    for (const l of ledgers.values()) for (const m of l.movements) if (m.moveId) moveLegs.set(m.moveId, [...(moveLegs.get(m.moveId) ?? []), m.amountMinor]);
    checks['moves.balance'] = moveLegs.size;
    const moveRows = (hist as any).moves ?? [];
    for (const [id, amounts] of moveLegs) {
      const mv = moveRows.find((x: any) => x.id === id);
      const sameCurrency = mv && mv.fromCardId && mv.toCardId && (cardsById.get(mv.fromCardId)?.currency ?? state.currency) === (cardsById.get(mv.toCardId)?.currency ?? state.currency) && !mv.fromLeg && !mv.toLeg;
      if (amounts.length === 2 && sameCurrency && Math.abs(amounts[0] + amounts[1]) > 1)
        findings.push({ area: 'moves.balance', period: mv?.period, what: `move ${id}: out ≠ in`, a: r(amounts[0]), b: r(amounts[1]) });
    }

    // ── App balance vs the bank's latest stated balance ────────────────────
    // The bank's last stated balance per leg: the last SMS alert, in the bank's own
    // order (same-moment alerts chained by balance − amount = previous balance).
    const latest = new Map<string, { at: string; time: number; amount: number }>();
    for (const cp of (hist.checkpoints ?? []).filter((c) => c.source === 'sms')) {
      const card = cardsById.get(cp.cardId);
      if (!card || card.isCard) continue;
      const leg = cp.leg === 'foreign' ? foreignLegId(cp.cardId) : cp.cardId;
      const time = new Date(cp.at).getTime();
      if (!latest.has(leg) || time >= latest.get(leg)!.time) latest.set(leg, { at: new Date(cp.at).toISOString(), time, amount: cp.balanceMinor });
    }
    /** What was recorded on a leg AFTER a moment (adjustments excluded) — the app moves on from the bank's figure by exactly this. */
    const recordedAfter = (leg: string, time: number) =>
      (ledgers.get(leg)?.movements ?? []).filter((m) => m.kind !== 'adjustment' && m.date && new Date(m.date).getTime() > time).reduce((a, m) => a + m.amountMinor, 0);
    const bank = sel.selectCardViews(state).flatMap((v) => {
      const rows: { leg: string; name: string; app: number }[] = [{ leg: v.card.id, name: v.card.nickname ?? v.card.id, app: v.balanceMinor }];
      if (v.foreignLeg) rows.push({ leg: foreignLegId(v.card.id), name: `${v.card.nickname} ${v.foreignLeg.currency}`, app: v.foreignLeg.balanceMinor });
      return rows.map((x) => {
        const b = latest.get(x.leg);
        if (b) eq('bank.latest', current, `${x.name}: app balance = bank's last SMS (${b.at.slice(0, 16)}) + what was recorded since`, x.app, b.amount + recordedAfter(x.leg, b.time), 100);
        return { name: x.name, app: r(x.app), bank: b ? r(b.amount) : null, bankAt: b?.at.slice(0, 16) ?? null, recordedSince: b ? r(recordedAfter(x.leg, b.time)) : null };
      });
    });

    // ── Needs You: the gap per account vs the bank and the corrections ─────
    const notices: unknown[] = [];
    const cps = hist.checkpoints ?? [];
    const matched = new Set(sel.matchedBankIds(state));
    const { bankCheck } = await import('~/features/accounts/logic/ledgerStatement');
    for (const card of state.cards.filter((c) => !c.isCard && !c.archivedAt)) {
      for (const leg of (card.foreignCurrency ? [null, 'foreign'] : [null]) as ('foreign' | null)[]) {
        const ledger = ledgers.get(leg ? foreignLegId(card.id) : card.id);
        if (!ledger) continue;
        const own = cps.filter((cp) => cp.cardId === card.id && (cp.leg ?? null) === leg);
        const check = bankCheck(ledger, own);
        if (!check) continue;
        const name = `${card.nickname}${leg ? ' (foreign)' : ''}`;
        const b = latest.get(leg ? foreignLegId(card.id) : card.id);
        if (b) eq('needsYou', current, `${name}: bank figure = last SMS`, check.bankMinor, b.amount);
        // What Needs You shows must be what is really unexplained NOW: the bank's
        // figure plus what was recorded since, against the balance on screen.
        const legId = leg ? foreignLegId(card.id) : card.id;
        if (Math.abs(check.gapMinor) >= 100) notices.push({ account: name, gap: r(check.gapMinor), bank: r(check.bankMinor), app: r(check.appMinor), at: check.at.toISOString() });
        const typedAfter = own.some((cp) => cp.source === 'manual' && new Date(cp.at).getTime() > check.at.getTime());
        if (typedAfter) eq('needsYou', current, `${name}: gap = (bank + recorded since) − balance shown`, check.gapMinor, check.bankMinor + recordedAfter(legId, check.at.getTime()) - ledger.balanceMinor);
        else if (matched.has(card.id)) {
          const corr = ledger.movements.filter((m) => m.kind === 'adjustment' && m.date && new Date(m.date).getTime() === check.at.getTime() && /per bank/i.test(m.label)).reduce((a, m) => a + m.amountMinor, 0);
          eq('needsYou', current, `${name}: gap = correction booked at the alert`, check.gapMinor, corr);
        }
      }
    }

    // ── Buddy loans: header = rows; statuses; on the account statement ─────
    const { buddyTotals, remainingMinor: buddyLeft } = await import('~/features/buddyloans/logic/buddyLoans');
    const bl = (state.buddyLoans ?? []) as any[];
    const reps = (state.buddyRepayments ?? []) as any[];
    const byLoan = new Map<string, any[]>();
    for (const rp of reps) byLoan.set(rp.loanId, [...(byLoan.get(rp.loanId) ?? []), rp]);
    const bt = buddyTotals(bl, byLoan);
    eq('buddy', current, 'Buddy header "outstanding" = Σ lent rows left', bt.outstandingMinor, bl.filter((l) => l.status === 'outstanding' && l.direction !== 'borrowed').reduce((a, l) => a + buddyLeft(l, byLoan.get(l.id) ?? []), 0));
    for (const l of bl) {
      const left = buddyLeft(l, byLoan.get(l.id) ?? []);
      if (l.status === 'outstanding' && left === 0) findings.push({ area: 'buddy', what: `${l.personName}: fully repaid but still "outstanding"`, a: r(l.amountMinor), b: 0 });
      if (l.status === 'repaid' && left > 0) findings.push({ area: 'buddy', what: `${l.personName}: marked repaid with ${r(left)} left`, a: r(left), b: 0 });
      checks['buddy'] = (checks['buddy'] ?? 0) + 1;
      if (l.cardId) {
        const mv = [...ledgers.values()].flatMap((x) => x.movements).filter((m) => m.buddyLoanId === l.id);
        const lentOut = mv.filter((m) => m.amountMinor * (l.direction === 'borrowed' ? 1 : -1) > 0).reduce((a, m) => a + Math.abs(m.amountMinor), 0);
        if (mv.length) eq('buddy', current, `${l.personName}: statement shows the ${l.direction} amount`, lentOut, l.accountAmountMinor ?? l.amountMinor);
        else findings.push({ area: 'buddy', what: `${l.personName}: ${r(l.amountMinor)} ${l.direction} from an account, not on its statement`, a: r(l.amountMinor), b: 0 });
      }
    }

    // ── Fuel: each fill's total, and the payment it came from ──────────────
    const fills = client.expoDb.getAllSync(`SELECT id, litres, price_per_litre_minor AS ppl, total_minor AS total, transaction_id AS txn, filled_at AS at FROM fuel_entries WHERE deleted_at IS NULL`) as any[];
    for (const f of fills) {
      if (f.ppl && f.litres && f.total) eq('fuel', undefined, `fill ${new Date(f.at).toISOString().slice(0, 10)}: litres × price = total`, Math.round(f.litres * f.ppl), f.total, Math.max(100, f.total * 0.01));
      if (f.txn) {
        const t = live.find((x) => x.id === f.txn);
        if (!t) findings.push({ area: 'fuel', what: `fill ${new Date(f.at).toISOString().slice(0, 10)} links a payment that no longer exists`, a: r(f.total), b: 0 });
        else eq('fuel', t.period, `fill ${new Date(f.at).toISOString().slice(0, 10)}: total = its payment`, f.total, t.amountMinor);
      }
    }

    // Corrections the ledger booked to stay matched to the bank ("Unrecorded — per bank").
    const corrections = [...ledgers.values()].flatMap((l) => l.movements.filter((m) => m.kind === 'adjustment').map((m) => ({
      account: cardsById.get(l.cardId.replace('::foreign', ''))?.nickname + (l.cardId.endsWith('::foreign') ? ' (foreign)' : ''),
      period: m.period, label: m.label, amount: r(m.amountMinor),
    })));

    writeFileSync(process.env.MM_TEST_OUT!, JSON.stringify({
      ran: new Date().toISOString(), checks, failed: findings.length, findings, notices, bank, corrections, perMonth,
    }, null, 1));
  });
});
