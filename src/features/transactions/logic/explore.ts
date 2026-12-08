import type { Minor } from '~/shared/lib/money';
import type { RangeKey } from '~/features/budget/logic/rangeSpending';
import { isWholeMonth, type DateSpan } from '~/shared/lib/period';

// The period helpers moved to ~/shared/lib/period (the shared period picker uses them); re-exported here.
export { isWholeMonth, scaleSpan, shiftSpan, spanHoldsToday, spanLabel, spanScale, type PeriodScale } from '~/shared/lib/period';

/**
 * The Transactions tab: every money movement, narrowed any way the user wants
 * — dates (a month, a range, one day), type, categories, bills, accounts and
 * amount — with the totals for exactly what is on screen.
 *
 * It follows the model every mainstream money app uses, mapped onto Dayly's
 * records:
 *
 *   EXPENSE   a payment on an expense line (a refund on one comes off it)
 *   INCOME    money earned, on an income line (a reversal comes off it)
 *   TRANSFER  money moving between the user's own accounts — a hand or
 *             bank-confirmed move (an ATM withdrawal into the cash wallet),
 *             a credit-card payment, a "Bank transfers in" credit
 *
 * Transfers are listed but never counted as income or expense: the money was
 * already the user's (or already spent on the card). That is the same rule as
 * `rangeSpending`, so the plan tab and this tab never disagree on "spent".
 */

export type TxnType = 'all' | 'expense' | 'income' | 'transfer';

export interface TxnFilter {
  span: DateSpan;
  type: TxnType;
  /** Empty = every category. A category filter leaves transfers out. */
  categoryIds: readonly string[];
  /** Empty = every bill (inside the chosen categories). */
  lineIds: readonly string[];
  /** Empty = every account. `NO_ACCOUNT` matches payments with none. A transfer matches either end. */
  accountIds: readonly string[];
  /** Inclusive bounds on the row's amount; null = open. */
  minMinor?: Minor | null;
  maxMinor?: Minor | null;
  /** Who it was paid to / came from, as `payeeKey`s. Empty = anyone. */
  payees?: readonly string[];
  /** Every one of these must hold. */
  flags?: readonly ExploreFlag[];
  days?: DayFilter;
  /** Houses it was for. Empty = any (and moves, which have none, pass). */
  houseIds?: readonly string[];
}

/**
 * Everyday yes/no questions about a payment:
 *  moneyBack  a refund on spending, or income taken back
 *  split      one payment shared across several bills
 *  note       has a note written on it
 *  receipt    has a photo or receipt attached
 */
export type ExploreFlag = 'moneyBack' | 'split' | 'note' | 'receipt';
export type DayFilter = 'any' | 'weekdays' | 'weekends';

/** How a payee name is matched: case and spacing ignored. */
export function payeeKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

/** Stands for "no account recorded" in `accountIds` and in breakdowns. */
export const NO_ACCOUNT = 'none';

/**
 * What one part of a payment is.
 *  spend        paid on an expense line
 *  refund       came back on an expense line (negative amount)
 *  income       earned, on an income line
 *  reversal     taken back from an income line (negative amount)
 *  transferIn   own money arriving ("Bank transfers in")
 *  cardPayment  paid towards a credit card — moving debt, not new spending
 *  move         a move between the user's own accounts
 */
export type PartKind = 'spend' | 'refund' | 'income' | 'reversal' | 'transferIn' | 'cardPayment' | 'move';

export type RowType = Exclude<TxnType, 'all'>;

export function typeOf(kind: PartKind): RowType {
  if (kind === 'spend' || kind === 'refund') return 'expense';
  if (kind === 'income' || kind === 'reversal') return 'income';
  return 'transfer';
}

export interface ExploreTxn {
  id: string;
  subcategoryId: string;
  name: string;
  amountMinor: Minor;
  date: Date | number;
  /** The account it moved through, when not the line's own. */
  cardId?: string | null;
  note?: string | null;
  imageUri?: string | null;
  houseId?: string | null;
}

export interface ExploreSplit {
  transactionId: string;
  subcategoryId: string;
  amountMinor: Minor;
}

export interface ExploreMove {
  id: string;
  fromCardId: string | null;
  toCardId: string;
  /** What arrived, in the receiving leg's currency. */
  amountMinor: Minor;
  /** What left, in the sending leg's currency (differs across currencies). */
  sentMinor?: Minor | null;
  fromLeg?: string | null;
  toLeg?: string | null;
  date: Date | number;
  note?: string | null;
}

export interface ExploreLine {
  id: string;
  name: string;
  type: 'income' | 'expense';
  categoryId: string;
  cardId?: string | null;
  paysCardId?: string | null;
  /** An income line that only holds money MOVING in ("Bank transfers in"). */
  transferIn?: boolean;
}

export interface ExploreCategory {
  id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  cardId?: string | null;
}

export interface ExploreRow {
  id: string;
  /** 'move' rows are account moves; everything else is a transaction. */
  source: 'transaction' | 'move';
  name: string;
  date: Date;
  /** Size of what matched, always positive. */
  amountMinor: Minor;
  type: RowType;
  /** For expense/income: money arrived (refund, income) vs left. Transfers: false. */
  incoming: boolean;
  /** The kind of the first matching part — what the row is labelled as. */
  kind: PartKind;
  /** The bills it counted on (one, or several for a split). */
  lineNames: string[];
  /** The bills (and their categories) the matching parts counted on. Empty for a move. */
  lineIds: string[];
  categoryIds: string[];
  /** For the filter sheet's everyday questions. */
  hasNote: boolean;
  hasReceipt: boolean;
  houseId: string | null;
  /** Null for a move. */
  categoryId: string | null;
  /** The account money left (or, for income, arrived in). */
  accountId: string | null;
  /** A transfer's other end: where it went. */
  toAccountId: string | null;
  /** A split payment. */
  split: boolean;
  /** Only some parts of a split matched the filter; the amount is those parts. */
  partial: boolean;
  /** The whole payment, when `partial`. */
  wholeMinor: Minor;
  /** Moves only: each end's currency leg, and what left the sending end. */
  fromLeg?: string | null;
  toLeg?: string | null;
  sentMinor?: Minor | null;
}

export interface ExploreDay {
  /** "YYYY-MM-DD", local. */
  key: string;
  date: Date;
  /** Net expense (refunds off) and net income for the day. */
  expenseMinor: Minor;
  incomeMinor: Minor;
  rows: ExploreRow[];
}

export interface ExploreBucket {
  id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  /** Net amount here (refunds/reversals taken off). */
  amountMinor: Minor;
  count: number;
}

export interface ExploreResult {
  /** Spent, refunds taken off. Transfers excluded. */
  expenseMinor: Minor;
  /** Earned, reversals taken off. Transfers excluded. */
  incomeMinor: Minor;
  /** Moved between own accounts (moves, card payments, transfers in). */
  transferMinor: Minor;
  /** Matching rows. */
  count: number;
  /** Days the range covers up to today (a future part is not "spent" yet). */
  days: number;
  perDayMinor: Minor;
  expenseByCategory: ExploreBucket[];
  incomeByCategory: ExploreBucket[];
  /** Expense by bill. */
  expenseByLine: ExploreBucket[];
  /** Expense by the account it left. */
  expenseByAccount: ExploreBucket[];
  /** Newest day first; rows newest first within a day. */
  dayGroups: ExploreDay[];
}

function partKind(line: ExploreLine, amountMinor: Minor): PartKind {
  if (line.type === 'income') {
    if (line.transferIn) return 'transferIn';
    return amountMinor < 0 ? 'reversal' : 'income';
  }
  if (line.paysCardId) return 'cardPayment';
  return amountMinor < 0 ? 'refund' : 'spend';
}

export function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function exploreTransactions(input: {
  transactions: readonly ExploreTxn[];
  splits: readonly ExploreSplit[];
  moves?: readonly ExploreMove[];
  lines: readonly ExploreLine[];
  categories: readonly ExploreCategory[];
  /** Account id → display name, for the account breakdown. */
  accountNames?: ReadonlyMap<string, string>;
  filter: TxnFilter;
  today: Date;
}): ExploreResult {
  const { filter, today } = input;
  const cats = filter.categoryIds.length > 0 ? new Set(filter.categoryIds) : null;
  const linesOnly = filter.lineIds.length > 0 ? new Set(filter.lineIds) : null;
  const accounts = filter.accountIds.length > 0 ? new Set(filter.accountIds) : null;
  const wantType = (t: RowType) => filter.type === 'all' || filter.type === t;
  const payees = filter.payees?.length ? new Set(filter.payees) : null;
  const flags = new Set(filter.flags ?? []);
  const houses = filter.houseIds?.length ? new Set(filter.houseIds) : null;
  const inDays = (d: Date) => !filter.days || filter.days === 'any' || (filter.days === 'weekends') === isWeekend(d);
  const inAmount = (a: Minor) => (filter.minMinor == null || a >= filter.minMinor) && (filter.maxMinor == null || a <= filter.maxMinor);
  const lineById = new Map(input.lines.map((l) => [l.id, l]));
  const catById = new Map(input.categories.map((c) => [c.id, c]));
  const splitsBy = new Map<string, ExploreSplit[]>();
  for (const s of input.splits) {
    const list = splitsBy.get(s.transactionId);
    if (list) list.push(s);
    else splitsBy.set(s.transactionId, [s]);
  }

  const from = filter.span.from.getTime();
  const to = filter.span.to.getTime();
  let expense = 0;
  let income = 0;
  let transfer = 0;
  const expenseByCategory = new Map<string, ExploreBucket>();
  const incomeByCategory = new Map<string, ExploreBucket>();
  const expenseByLine = new Map<string, ExploreBucket>();
  const expenseByAccount = new Map<string, ExploreBucket>();
  const rows: ExploreRow[] = [];
  /** Per-row contributions, added to the totals only once the row passes the amount filter. */
  type Effect = () => void;

  const bump = (map: Map<string, ExploreBucket>, id: string, seed: Omit<ExploreBucket, 'amountMinor' | 'count'>, amount: Minor) => {
    const b = map.get(id) ?? { ...seed, amountMinor: 0, count: 0 };
    b.amountMinor += amount;
    b.count += 1;
    map.set(id, b);
  };

  for (const txn of input.transactions) {
    const date = new Date(txn.date);
    const at = date.getTime();
    if (at < from || at >= to) continue;
    if (!inDays(date)) continue;
    if (payees && !payees.has(payeeKey(txn.name))) continue;
    if (houses && !(txn.houseId && houses.has(txn.houseId))) continue;
    const hasNote = !!txn.note?.trim();
    const hasReceipt = !!txn.imageUri;
    if (flags.has('note') && !hasNote) continue;
    if (flags.has('receipt') && !hasReceipt) continue;
    const ownLine = lineById.get(txn.subcategoryId);
    const accountId = txn.cardId ?? ownLine?.cardId ?? (ownLine ? catById.get(ownLine.categoryId)?.cardId : null) ?? null;
    if (accounts && !accounts.has(accountId ?? NO_ACCOUNT)) continue;

    const allParts = splitsBy.get(txn.id) ?? [{ transactionId: txn.id, subcategoryId: txn.subcategoryId, amountMinor: txn.amountMinor }];
    let net = 0; // positive = money out (expense) / money in (income) / moved (transfer)
    let first: { kind: PartKind; line: ExploreLine } | null = null;
    const names: string[] = [];
    const lineIds: string[] = [];
    const catIds: string[] = [];
    let matched = 0;
    const effects: Effect[] = [];
    for (const part of allParts) {
      const line = lineById.get(part.subcategoryId);
      if (!line) continue;
      // A whole category OR a single bill: picking Food and Electricity shows both.
      if ((cats || linesOnly) && !(cats?.has(line.categoryId) || linesOnly?.has(line.id))) continue;
      const kind = partKind(line, part.amountMinor);
      const type = typeOf(kind);
      if (!wantType(type)) continue;
      // Parts of one payment of different types (rare) are shown as the first one's type.
      if (first && typeOf(first.kind) !== type) continue;
      matched += 1;
      first ??= { kind, line };
      if (!names.includes(line.name)) names.push(line.name);
      if (!lineIds.includes(line.id)) lineIds.push(line.id);
      if (!catIds.includes(line.categoryId)) catIds.push(line.categoryId);
      net += type === 'transfer' ? Math.abs(part.amountMinor) : part.amountMinor;
      const cat = catById.get(line.categoryId);
      const amount = part.amountMinor;
      if (type === 'expense') {
        effects.push(() => {
          expense += amount;
          bump(
            expenseByCategory,
            line.categoryId,
            { id: line.categoryId, name: cat?.name ?? 'Other', icon: cat?.icon, color: cat?.color },
            amount,
          );
          bump(expenseByLine, line.id, { id: line.id, name: line.name, icon: cat?.icon, color: cat?.color }, amount);
          const acct = accountId ?? NO_ACCOUNT;
          bump(
            expenseByAccount,
            acct,
            { id: acct, name: accountId ? (input.accountNames?.get(accountId) ?? 'Account') : 'No account' },
            amount,
          );
        });
      } else if (type === 'income') {
        effects.push(() => {
          income += amount;
          bump(
            incomeByCategory,
            line.categoryId,
            { id: line.categoryId, name: cat?.name ?? 'Other', icon: cat?.icon, color: cat?.color },
            amount,
          );
        });
      } else {
        effects.push(() => {
          transfer += Math.abs(amount);
        });
      }
    }
    if (!first) continue;
    const type = typeOf(first.kind);
    const size = Math.abs(net);
    if (!inAmount(size)) continue;
    if (flags.has('split') && allParts.length < 2) continue;
    if (flags.has('moneyBack') && !(type !== 'transfer' && net < 0)) continue;
    for (const e of effects) e();
    rows.push({
      id: txn.id,
      source: 'transaction',
      name: txn.name,
      date,
      amountMinor: size,
      type,
      // A refund (net expense < 0) is money in; a reversal (net income < 0) is money out.
      incoming: type === 'income' ? net >= 0 : type === 'expense' ? net < 0 : false,
      kind: first.kind,
      lineNames: names,
      lineIds,
      categoryIds: catIds,
      hasNote,
      hasReceipt,
      houseId: txn.houseId ?? null,
      categoryId: first.line.categoryId,
      accountId: first.kind === 'transferIn' ? null : accountId,
      // A card payment goes to the card; a transfer in arrives in the line's account.
      toAccountId: first.kind === 'cardPayment' ? (first.line.paysCardId ?? null) : first.kind === 'transferIn' ? accountId : null,
      split: allParts.length > 1,
      partial: matched < allParts.length,
      wholeMinor: Math.abs(txn.amountMinor),
    });
  }

  // Moves between own accounts: transfers, never counted, never in a category.
  if (!cats && !linesOnly && wantType('transfer')) {
    for (const m of input.moves ?? []) {
      const date = new Date(m.date);
      const at = date.getTime();
      if (at < from || at >= to) continue;
      // A move has no payee, note, receipt or house, and is never money back or a split.
      if (payees || houses || flags.size > 0 || !inDays(date)) continue;
      if (accounts && !accounts.has(m.fromCardId ?? NO_ACCOUNT) && !accounts.has(m.toCardId)) continue;
      const size = Math.abs(m.amountMinor);
      if (!inAmount(size)) continue;
      transfer += size;
      rows.push({
        id: m.id,
        source: 'move',
        name: m.note?.trim() || 'Transfer',
        date,
        amountMinor: size,
        type: 'transfer',
        incoming: false,
        kind: 'move',
        lineNames: [],
        lineIds: [],
        categoryIds: [],
        hasNote: false,
        hasReceipt: false,
        houseId: null,
        categoryId: null,
        accountId: m.fromCardId,
        toAccountId: m.toCardId,
        split: false,
        partial: false,
        wholeMinor: size,
        fromLeg: m.fromLeg ?? null,
        toLeg: m.toLeg ?? null,
        sentMinor: m.sentMinor ?? null,
      });
    }
  }

  rows.sort((a, b) => b.date.getTime() - a.date.getTime() || a.name.localeCompare(b.name));
  const dayGroups: ExploreDay[] = [];
  for (const row of rows) {
    const key = dayKey(row.date);
    let group = dayGroups[dayGroups.length - 1];
    if (!group || group.key !== key) {
      group = {
        key,
        date: new Date(row.date.getFullYear(), row.date.getMonth(), row.date.getDate()),
        expenseMinor: 0,
        incomeMinor: 0,
        rows: [],
      };
      dayGroups.push(group);
    }
    group.rows.push(row);
    if (row.type === 'expense') group.expenseMinor += row.incoming ? -row.amountMinor : row.amountMinor;
    else if (row.type === 'income') group.incomeMinor += row.incoming ? row.amountMinor : -row.amountMinor;
  }

  const end = Math.min(to, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime());
  const days = Math.max(1, Math.round((end - from) / 86_400_000));
  const sorted = (m: Map<string, ExploreBucket>) =>
    [...m.values()].filter((b) => b.amountMinor > 0).sort((a, b) => b.amountMinor - a.amountMinor);

  return {
    expenseMinor: expense,
    incomeMinor: income,
    transferMinor: transfer,
    count: rows.length,
    days,
    perDayMinor: Math.round(expense / days),
    expenseByCategory: sorted(expenseByCategory),
    incomeByCategory: sorted(incomeByCategory),
    expenseByLine: sorted(expenseByLine),
    expenseByAccount: sorted(expenseByAccount),
    dayGroups,
  };
}

// ── Calendar ────────────────────────────────────────────────────────────────

export interface CalendarCell {
  /** Null for the blank cells before the 1st and after the last day. */
  date: Date | null;
  key: string;
  expenseMinor: Minor;
  incomeMinor: Minor;
  count: number;
}

/**
 * A Monday-first month grid of the given month, with each day's totals from
 * `dayGroups`. Always whole weeks (5 or 6 rows of 7).
 */
export function calendarMonth(year: number, month: number, dayGroups: readonly ExploreDay[]): CalendarCell[][] {
  const byKey = new Map(dayGroups.map((d) => [d.key, d]));
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const daysIn = new Date(year, month + 1, 0).getDate();
  const cells: CalendarCell[] = [];
  for (let i = 0; i < lead; i += 1) cells.push({ date: null, key: `b${i}`, expenseMinor: 0, incomeMinor: 0, count: 0 });
  for (let d = 1; d <= daysIn; d += 1) {
    const date = new Date(year, month, d);
    const key = dayKey(date);
    const g = byKey.get(key);
    cells.push({ date, key, expenseMinor: g?.expenseMinor ?? 0, incomeMinor: g?.incomeMinor ?? 0, count: g?.rows.length ?? 0 });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null, key: `a${cells.length}`, expenseMinor: 0, incomeMinor: 0, count: 0 });
  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// ── Filter ⇄ route params ────────────────────────────────────────────────────
//
// So any screen can open the tab already narrowed — a category's page opens
// "this category, this month", an account opens "this account".

export interface ExploreParams {
  range?: string;
  from?: string;
  to?: string;
  cats?: string;
  lines?: string;
  accts?: string;
  type?: string;
  min?: string;
  max?: string;
}

/** The filter state the screen keeps: a named period, or explicit dates. */
export interface ExploreState {
  range: RangeKey;
  /** Set when `range` is 'custom'. `to` is exclusive. */
  custom: DateSpan | null;
  type: TxnType;
  categoryIds: string[];
  lineIds: string[];
  accountIds: string[];
  minMinor: Minor | null;
  maxMinor: Minor | null;
  payees: string[];
  flags: ExploreFlag[];
  days: DayFilter;
  houseIds: string[];
}

export const DEFAULT_EXPLORE: ExploreState = {
  range: 'thisMonth',
  custom: null,
  type: 'all',
  categoryIds: [],
  lineIds: [],
  accountIds: [],
  minMinor: null,
  maxMinor: null,
  payees: [],
  flags: [],
  days: 'any',
  houseIds: [],
};

const RANGE_KEYS: readonly RangeKey[] = [
  'today',
  'yesterday',
  'thisWeek',
  'lastWeek',
  'thisMonth',
  'lastMonth',
  'last3Months',
  'thisYear',
  'lastYear',
  'custom',
];

function parseDay(s: string | undefined): Date | null {
  const m = s ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

const list = (s: string | undefined) => (s ? s.split(',').filter(Boolean) : []);
const minor = (s: string | undefined) => (s && /^\d+$/.test(s) ? Number(s) : null);

export function stateFromParams(p: ExploreParams): ExploreState {
  const from = parseDay(p.from);
  // `to` in params is the LAST day, inclusive — what a person would write.
  const last = parseDay(p.to) ?? from;
  const custom =
    from && last && last.getTime() >= from.getTime()
      ? { from, to: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1) }
      : null;
  const named = RANGE_KEYS.includes(p.range as RangeKey) ? (p.range as RangeKey) : null;
  const range: RangeKey = custom ? 'custom' : named && named !== 'custom' ? named : 'thisMonth';
  const type: TxnType = p.type === 'expense' || p.type === 'income' || p.type === 'transfer' ? p.type : 'all';
  return {
    range,
    custom: range === 'custom' ? custom : null,
    type,
    categoryIds: list(p.cats),
    lineIds: list(p.lines),
    accountIds: list(p.accts),
    minMinor: minor(p.min),
    maxMinor: minor(p.max),
    payees: [],
    flags: [],
    days: 'any',
    houseIds: [],
  };
}

export function paramsFromState(s: Partial<ExploreState>): ExploreParams {
  const out: ExploreParams = {};
  if (s.range === 'custom' && s.custom) {
    out.from = dayKey(s.custom.from);
    out.to = dayKey(new Date(s.custom.to.getTime() - 86_400_000));
  } else if (s.range && s.range !== 'thisMonth') {
    out.range = s.range;
  }
  if (s.type && s.type !== 'all') out.type = s.type;
  if (s.categoryIds?.length) out.cats = s.categoryIds.join(',');
  if (s.lineIds?.length) out.lines = s.lineIds.join(',');
  if (s.accountIds?.length) out.accts = s.accountIds.join(',');
  if (s.minMinor != null) out.min = String(s.minMinor);
  if (s.maxMinor != null) out.max = String(s.maxMinor);
  return out;
}

/** How many filters besides the period are on — the badge on Filter. */
export function activeFilterCount(s: ExploreState): number {
  return (
    (s.type !== 'all' ? 1 : 0) +
    (s.categoryIds.length > 0 ? 1 : 0) +
    (s.lineIds.length > 0 ? 1 : 0) +
    (s.accountIds.length > 0 ? 1 : 0) +
    (s.minMinor != null || s.maxMinor != null ? 1 : 0) +
    (s.payees.length > 0 ? 1 : 0) +
    s.flags.length +
    (s.days !== 'any' ? 1 : 0) +
    (s.houseIds.length > 0 ? 1 : 0)
  );
}

/** One shop or person, as the filter sheet lists them. */
export interface ExplorePayee {
  /** The name as first seen. */
  name: string;
  count: number;
  /** Money out to them (spending net of refunds). */
  outMinor: Minor;
  /** Money in from them. */
  inMinor: Minor;
  /** Categories and bills their payments were filed under, most used first. */
  categoryIds: string[];
  lineIds: string[];
}

/** How many rows each choice in the filter sheet would leave, so it lists only what is there. */
export interface ExploreFacets {
  /** Rows per type, ignoring the type choice. */
  types: Record<RowType, number>;
  /** Rows per account (NO_ACCOUNT for none), ignoring the account choice. */
  accounts: Map<string, number>;
  /** Rows per category, ignoring the category and bill choices. */
  categories: Map<string, number>;
  /** Rows per bill, ignoring the category and bill choices. */
  lines: Map<string, number>;
  /** Row sizes, ignoring the amount choice. */
  amounts: Minor[];
  /** Payee key → the name as first seen and its row count, ignoring the payee choice. */
  payees: Map<string, ExplorePayee>;
  /** Rows per house, ignoring the house choice. */
  houses: Map<string, number>;
  /** Rows that would ALSO pass each flag, on top of the flags already picked. */
  flags: Record<ExploreFlag, number>;
  /** Rows per kind of day, ignoring the day choice. */
  days: Record<Exclude<DayFilter, 'any'>, number>;
}

/**
 * Faceted counts for a draft filter: each dimension is counted with every
 * OTHER choice applied and its own left out, the way shop filters work — so
 * picking one account still lists the others you could add.
 */
export function exploreFacets(draft: ExploreState, rowsFor: (s: ExploreState) => readonly ExploreRow[]): ExploreFacets {
  const tally = (rows: readonly ExploreRow[], pick: (r: ExploreRow) => (string | null)[]) => {
    const m = new Map<string, number>();
    for (const r of rows) for (const id of new Set(pick(r))) if (id != null) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  };
  const types: Record<RowType, number> = { expense: 0, income: 0, transfer: 0 };
  for (const r of rowsFor({ ...draft, type: 'all' })) types[r.type] += 1;
  return {
    types,
    // The account a row was filtered on: a move matches either end, a transfer in its arriving account.
    accounts: tally(rowsFor({ ...draft, accountIds: [] }), (r) =>
      r.source === 'move'
        ? [r.accountId ?? NO_ACCOUNT, r.toAccountId]
        : [r.kind === 'transferIn' ? (r.toAccountId ?? NO_ACCOUNT) : (r.accountId ?? NO_ACCOUNT)],
    ),
    categories: tally(rowsFor({ ...draft, categoryIds: [], lineIds: [] }), (r) => r.categoryIds),
    lines: tally(rowsFor({ ...draft, categoryIds: [], lineIds: [] }), (r) => r.lineIds),
    amounts: rowsFor({ ...draft, minMinor: null, maxMinor: null }).map((r) => r.amountMinor),
    payees: (() => {
      const m = new Map<string, ExplorePayee>();
      for (const r of rowsFor({ ...draft, payees: [] })) {
        if (r.source === 'move') continue;
        const k = payeeKey(r.name);
        const e = m.get(k) ?? { name: r.name.trim(), count: 0, outMinor: 0, inMinor: 0, categoryIds: [], lineIds: [] };
        e.count += 1;
        for (const c of r.categoryIds) e.categoryIds.push(c);
        for (const l of r.lineIds) if (!e.lineIds.includes(l)) e.lineIds.push(l);
        if (r.type === 'expense') e.outMinor += r.incoming ? -r.amountMinor : r.amountMinor;
        else if (r.type === 'income') e.inMinor += r.incoming ? r.amountMinor : -r.amountMinor;
        m.set(k, e);
      }
      // categoryIds was collected once per row: rank by use, then de-duplicate.
      for (const e of m.values()) {
        const uses = new Map<string, number>();
        for (const c of e.categoryIds) uses.set(c, (uses.get(c) ?? 0) + 1);
        e.categoryIds = [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)!);
      }
      return m;
    })(),
    houses: tally(rowsFor({ ...draft, houseIds: [] }), (r) => [r.houseId]),
    flags: (() => {
      const f: Record<ExploreFlag, number> = { moneyBack: 0, split: 0, note: 0, receipt: 0 };
      for (const r of rowsFor(draft)) {
        if (r.type !== 'transfer' && r.incoming === (r.type === 'expense')) f.moneyBack += 1;
        if (r.split) f.split += 1;
        if (r.hasNote) f.note += 1;
        if (r.hasReceipt) f.receipt += 1;
      }
      return f;
    })(),
    days: (() => {
      const d = { weekdays: 0, weekends: 0 };
      for (const r of rowsFor({ ...draft, days: 'any' })) d[isWeekend(r.date) ? 'weekends' : 'weekdays'] += 1;
      return d;
    })(),
  };
}
