import { docFileRepo, docFolderRepo, fuelEntryRepo, healthMedicineRepo, vehicleRepo } from '~/db/repositories';
import { buddyLoanRepo } from '~/db/repositories/buddyLoans';
import { refillRepo, trackedItemRepo } from '~/db/repositories/trackers';
import { useAppStore } from '~/store/useAppStore';
import {
  selectBoardTotals,
  selectCardViews,
  selectCategoryViews,
  selectLoanViews,
  selectTotalIncome,
} from '~/store/selectors';
import { readPersonHealth } from '~/features/health/components/usePersonHealth';
import { buildHealthContext } from '~/features/health/logic/askHealth';
import {
  buildLifeContext,
  buildMoneyContext,
  combineContext,
  maskDigits,
  SCOPE_AREAS,
  type AskArea,
  type AskScope,
  type MoneyCategory,
  type MoneyPayment,
} from '~/features/ask/logic/askScope';
import { hasAreaConsent } from './askConsent';

/**
 * The records a question may see, gathered from the store and repositories
 * and shaped by logic/askScope.ts. Only allowed areas are read at all.
 */
export function buildAskContext(
  scope: AskScope,
  options: { personId?: string } = {},
): { text: string; areas: AskArea[]; withheld: AskArea[] } {
  const wanted = SCOPE_AREAS[scope];
  const areas = wanted.filter(hasAreaConsent);
  const withheld = wanted.filter((a) => !areas.includes(a));
  const parts = areas.map((area) => ({
    area,
    text:
      area === 'health'
        ? healthText(scope === 'health' ? options.personId : undefined, scope === 'global')
        : area === 'money'
          ? moneyText()
          : lifeText(),
  }));
  return { text: combineContext(parts, withheld), areas, withheld };
}

/*
 * ---------------------------------------------------------------------------
 * Health
 * ---------------------------------------------------------------------------
 */

function healthText(personId: string | undefined, everyone: boolean): string {
  const people = useAppStore.getState().healthPeople;
  if (people.length === 0) return 'No one is added to Health records yet.';
  const chosen = everyone ? people.slice(0, 4) : [people.find((p) => p.id === personId) ?? people[0]];
  return chosen
    .map((person) => {
      const health = readPersonHealth(person.id);
      return buildHealthContext({
        person: {
          name: person.name,
          age: person.bornOn
            ? Math.floor((Date.now() - person.bornOn.getTime()) / (365.25 * 86_400_000))
            : null,
          sex: person.sex ?? null,
          conditions: person.conditions ?? null,
          allergies: person.allergies ?? null,
        },
        series: health.series.map((s) => ({
          testName: s.testName,
          refLow: s.latest.refLow,
          refHigh: s.latest.refHigh,
          history: s.history,
        })),
        latestReport: health.latestAnalysis
          ? {
              reportDate: health.latestAnalysis.reportDate,
              headline: health.latestAnalysis.headline,
              summary: null,
              watchOut: health.overall?.watchOut ?? [],
            }
          : null,
        medicines: healthMedicineRepo
          .byPerson(person.id)
          .filter((m) => m.isActive)
          .map((m) => [m.name, m.dosage].filter(Boolean).join(' ')),
        today: new Date(),
      });
    })
    .join('\n\n');
}

/*
 * ---------------------------------------------------------------------------
 * Money — summaries only (see askScope.ts)
 * ---------------------------------------------------------------------------
 */

function moneyText(): string {
  const state = useAppStore.getState();
  const totals = selectBoardTotals(state);
  const categories: MoneyCategory[] = selectCategoryViews(state).map((view) => ({
    name: view.category.name,
    plannedMinor: view.summary.plannedTotalMinor,
    actualMinor: view.summary.actualTotalMinor,
    lines: view.subcategories.map((line) => ({
      name: line.name,
      plannedMinor: line.plannedMinor,
      actualMinor: line.actualMinor ?? null,
      status: line.status,
      dueDay: view.rawSubcategories.find((r) => r.id === line.id)?.dueDay ?? null,
      type: line.type === 'income' ? 'income' : 'expense',
    })),
  }));

  // Bank and nickname only — never the account or card number.
  const accounts = selectCardViews(state).map((view) => ({
    label: [view.card.bankName, view.card.nickname].filter(Boolean).join(' · ') || 'Account',
    balanceMinor: view.balanceMinor,
    currency: view.card.currency ?? state.currency,
    toPayMinor: view.committedMinor,
    shortMinor: view.shortMinor,
    creditCard: Boolean(view.card.isCard),
  }));

  // Paid or spent per month and per line: logged spending plus bills ticked off.
  const today = new Date();
  const lineById = new Map(state.history.lines.map((l) => [l.id, l]));
  const categoryName = new Map(state.history.categories.map((c) => [c.id, c.name]));
  const incomeLines = new Set(state.history.lines.filter((l) => l.type === 'income').map((l) => l.id));
  const byPeriod = new Map<string, number>();
  const inByPeriod = new Map<string, number>();
  const byLine = new Map<string, Map<string, number>>();
  const addLine = (lineId: string, period: string, minor: number) => {
    const months = byLine.get(lineId) ?? new Map<string, number>();
    months.set(period, (months.get(period) ?? 0) + minor);
    byLine.set(lineId, months);
  };
  for (const t of state.history.transactions) {
    if (incomeLines.has(t.subcategoryId)) {
      inByPeriod.set(t.period, (inByPeriod.get(t.period) ?? 0) + Math.abs(t.amountMinor));
      continue;
    }
    byPeriod.set(t.period, (byPeriod.get(t.period) ?? 0) + Math.abs(t.amountMinor));
    addLine(t.subcategoryId, t.period, Math.abs(t.amountMinor));
  }
  for (const s of state.history.states) {
    if (s.status !== 'paid' && s.status !== 'completed') continue;
    const paid = s.paidAmountMinor ?? s.actualMinor ?? 0;
    if (incomeLines.has(s.subcategoryId)) {
      inByPeriod.set(s.period, (inByPeriod.get(s.period) ?? 0) + paid);
      continue;
    }
    byPeriod.set(s.period, (byPeriod.get(s.period) ?? 0) + paid);
    addLine(s.subcategoryId, s.period, paid);
  }
  const periods = [...new Set([...byPeriod.keys(), ...inByPeriod.keys()])]
    .filter((p) => p <= state.period || p <= `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 6);
  const monthly = periods.map((period) => ({
    period,
    spentMinor: byPeriod.get(period) ?? 0,
    incomeMinor: inByPeriod.get(period) ?? 0,
  }));

  // Six months per line, biggest lines first, so "why was November high?" has an answer.
  const lineMonths = [...byLine.entries()]
    .map(([lineId, months]) => {
      const line = lineById.get(lineId);
      const shown = periods.map((period) => ({ period, minor: months.get(period) ?? 0 }));
      return {
        line: line?.name ?? 'Other',
        category: (line && categoryName.get(line.categoryId)) ?? '',
        months: shown,
        total: shown.reduce((n, x) => n + x.minor, 0),
      };
    })
    .filter((l) => l.total > 0)
    .sort((a, b) => b.total - a.total)
    .map(({ line, category, months }) => ({ line, category, months }));

  // Shops and recent payments — descriptions with long digit runs masked.
  const day = 86_400_000;
  const recent: MoneyPayment[] = state.history.transactions
    .filter((t) => t.date.getTime() >= today.getTime() - 45 * day && t.date.getTime() <= today.getTime() + day)
    .sort((a, b) => b.date.getTime() - a.date.getTime())
    .map((t) => ({
      date: t.date,
      name: maskDigits(t.name) || 'Payment',
      amountMinor: Math.abs(t.amountMinor),
      line: lineById.get(t.subcategoryId)?.name ?? 'Other',
      income: incomeLines.has(t.subcategoryId),
    }));
  const payees = new Map<string, { name: string; count: number; totalMinor: number }>();
  for (const t of state.history.transactions) {
    if (incomeLines.has(t.subcategoryId)) continue;
    if (t.date.getTime() < today.getTime() - 92 * day) continue;
    const name = maskDigits(t.name);
    if (!name) continue;
    const key = name.toLowerCase();
    const p = payees.get(key) ?? { name, count: 0, totalMinor: 0 };
    p.count += 1;
    p.totalMinor += Math.abs(t.amountMinor);
    payees.set(key, p);
  }
  const topPayees = [...payees.values()].sort((a, b) => b.totalMinor - a.totalMinor).slice(0, 15);

  const loans = selectLoanViews(state)
    .filter((v) => v.loan.isActive)
    .map((v) => ({
      name: v.loan.name,
      installmentMinor: v.installmentMinor,
      remainingMinor: v.remainingMinor,
      paidCount: v.paidCount,
      termMonths: v.loan.termMonths,
    }));

  // Personal loans as totals only — no names of the people involved.
  const open = buddyLoanRepo.all().filter((l) => l.status === 'outstanding');
  const now = Date.now();
  const buddy = {
    lentCount: open.filter((l) => l.direction === 'lent').length,
    lentMinor: open.filter((l) => l.direction === 'lent').reduce((n, l) => n + l.amountMinor, 0),
    borrowedCount: open.filter((l) => l.direction === 'borrowed').length,
    borrowedMinor: open.filter((l) => l.direction === 'borrowed').reduce((n, l) => n + l.amountMinor, 0),
    overdueCount: open.filter((l) => l.dueOn && l.dueOn.getTime() < now).length,
  };

  return buildMoneyContext({
    today,
    period: state.period,
    currency: state.currency,
    incomeMinor: selectTotalIncome(state),
    // Planned OUT (card payments included) so income − planned is the app's "left".
    plannedMinor: totals.plannedOutMinor,
    paidMinor: totals.paidOutMinor,
    outstandingMinor: totals.plannedOutMinor - totals.paidOutMinor,
    categories,
    accounts,
    monthly,
    lineMonths,
    topPayees,
    recent,
    loans,
    buddy,
  });
}

/*
 * ---------------------------------------------------------------------------
 * Vehicles, trackers and documents
 * ---------------------------------------------------------------------------
 */

function lifeText(): string {
  const state = useAppStore.getState();
  const today = new Date();
  const monthAgo = today.getTime() - 30 * 86_400_000;

  const vehicles = vehicleRepo
    .all()
    .filter((v) => v.isActive)
    .map((v) => {
      const entries = fuelEntryRepo.byVehicle(v.id);
      const recent = entries.filter((e) => e.filledAt.getTime() >= monthAgo);
      const last = entries.reduce<Date | null>((d, e) => (!d || e.filledAt > d ? e.filledAt : d), null);
      const perMonth = new Map<string, { minor: number; fills: number }>();
      for (const e of entries) {
        const d = e.filledAt;
        const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const m = perMonth.get(period) ?? { minor: 0, fills: 0 };
        m.minor += e.totalMinor ?? 0;
        m.fills += 1;
        perMonth.set(period, m);
      }
      const months = [...perMonth.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, 6)
        .map(([period, m]) => ({ period, ...m }));
      return {
        name: v.name,
        kind: v.kind,
        fills30d: recent.length,
        spent30dMinor: recent.reduce((n, e) => n + (e.totalMinor ?? 0), 0),
        lastFill: last,
        months,
      };
    });

  const refills = refillRepo.all();
  const trackers = trackedItemRepo
    .all()
    .filter((t) => !t.archived)
    .map((t) => {
      const own = refills.filter((r) => r.itemId === t.id);
      const last = own.reduce<Date | null>((d, r) => (!d || r.filledOn > d ? r.filledOn : d), null);
      return { name: t.name, unit: t.unitLabel ?? null, expectedDays: t.expectedDays ?? null, lastRefill: last };
    });

  const files = docFileRepo.all();
  const folders = docFolderRepo.all().map((f) => ({
    name: f.name,
    files: files.filter((file) => file.folderId === f.id).length,
  }));

  return buildLifeContext({ currency: state.currency, vehicles, trackers, folders, today });
}
