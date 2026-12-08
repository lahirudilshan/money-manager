import type { Minor } from '~/shared/lib/money';

/**
 * Foreign-currency income and what became of it — for someone paid in USD
 * who keeps it in a USD account and converts only what they need.
 *
 *   USD 2,500 salary arrives on the USD leg            (a RECEIPT)
 *   USD 1,800 is converted to LKR 540,000 on the 3rd   (a CONVERSION, rate 300.00)
 *   USD 40 is spent straight from the USD card          (SPENT in USD)
 *   USD 660 stays in USD                                (KEPT)
 *
 * Each conversion carries the rate actually given (received ÷ sent — a
 * special rate shows up here as it really was) and, when known, the bank's
 * published rate that day, so the difference can be shown in money.
 */

export interface FxReceipt {
  id: string;
  date: Date;
  name: string;
  currency: string;
  /** In the foreign currency. */
  amountMinor: Minor;
  /** Its home value as booked. */
  homeMinor: Minor;
}

export interface FxConversion {
  id: string;
  date: Date;
  fromCurrency: string;
  toCurrency: string;
  fromCardId: string | null;
  toCardId: string;
  /** What left, in `fromCurrency`. */
  sentMinor: Minor;
  /** What arrived, in `toCurrency`. */
  receivedMinor: Minor;
  /** Units of `toCurrency` per one unit sent — what the user actually got. */
  rate: number;
  /** The bank's published rate when it was recorded; null when not known. */
  standardRate: number | null;
  /** receivedMinor − sentMinor × standardRate: positive = better than the board. */
  vsStandardMinor: Minor | null;
  note: string | null;
}

export interface FxSpend {
  id: string;
  date: Date;
  name: string;
  currency: string;
  amountMinor: Minor;
}

export interface FxMonth {
  /** "YYYY-MM". */
  key: string;
  from: Date;
  receivedMinor: Minor;
  convertedMinor: Minor;
  /** Home currency got from conversions. */
  gotMinor: Minor;
  spentMinor: Minor;
  /** received − converted − spent: what stayed in the foreign currency this month. */
  keptMinor: Minor;
  /** gotMinor ÷ convertedMinor, or null. */
  averageRate: number | null;
  vsStandardMinor: Minor;
  receipts: FxReceipt[];
  conversions: FxConversion[];
  spends: FxSpend[];
}

export interface FxReport {
  currency: string;
  home: string;
  receivedMinor: Minor;
  convertedMinor: Minor;
  gotMinor: Minor;
  spentMinor: Minor;
  keptMinor: Minor;
  averageRate: number | null;
  /** Average of the standard rates, weighted by what was sent; null when none known. */
  averageStandardRate: number | null;
  /** Total gained (positive) or lost against the published rates. */
  vsStandardMinor: Minor;
  /** Best and worst rate got in the range. */
  bestRate: number | null;
  worstRate: number | null;
  /** Newest month first. */
  months: FxMonth[];
}

export interface FxTxnIn {
  id: string;
  name: string;
  date: Date | number;
  amountMinor: Minor;
  subcategoryId: string;
  cardLeg?: string | null;
  foreignAmountMinor?: Minor | null;
  foreignCurrency?: string | null;
}

export interface FxMoveIn {
  id: string;
  date: Date | number;
  fromCardId: string | null;
  fromLeg?: string | null;
  toCardId: string;
  toLeg?: string | null;
  amountMinor: Minor;
  sentMinor?: Minor | null;
  standardRate?: number | null;
  note?: string | null;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** Every foreign currency the user has income or conversions in. */
export function fxCurrencies(input: {
  transactions: readonly FxTxnIn[];
  moves: readonly FxMoveIn[];
  currencyOfLeg: (cardId: string | null, leg: string | null | undefined) => string | null;
  home: string;
}): string[] {
  const set = new Set<string>();
  for (const t of input.transactions) {
    if (t.foreignCurrency && t.foreignAmountMinor != null) set.add(t.foreignCurrency.toUpperCase());
  }
  for (const m of input.moves) {
    const a = input.currencyOfLeg(m.fromCardId, m.fromLeg);
    const b = input.currencyOfLeg(m.toCardId, m.toLeg);
    if (a && b && a !== b) {
      if (a !== input.home) set.add(a);
      if (b !== input.home) set.add(b);
    }
  }
  return [...set].sort();
}

export function fxReport(input: {
  currency: string;
  home: string;
  transactions: readonly FxTxnIn[];
  moves: readonly FxMoveIn[];
  /** Line id → 'income' | 'expense', and whether it only holds own-money transfers. */
  lineKind: (lineId: string) => { type: 'income' | 'expense'; transferIn: boolean } | null;
  currencyOfLeg: (cardId: string | null, leg: string | null | undefined) => string | null;
  from: Date;
  to: Date;
}): FxReport {
  const cur = input.currency.toUpperCase();
  const home = input.home.toUpperCase();
  const fromMs = input.from.getTime();
  const toMs = input.to.getTime();
  const inRange = (d: Date) => d.getTime() >= fromMs && d.getTime() < toMs;
  const months = new Map<string, FxMonth>();
  const monthOf = (d: Date) => {
    const key = monthKey(d);
    let m = months.get(key);
    if (!m) {
      m = {
        key,
        from: new Date(d.getFullYear(), d.getMonth(), 1),
        receivedMinor: 0,
        convertedMinor: 0,
        gotMinor: 0,
        spentMinor: 0,
        keptMinor: 0,
        averageRate: null,
        vsStandardMinor: 0,
        receipts: [],
        conversions: [],
        spends: [],
      };
      months.set(key, m);
    }
    return m;
  };

  for (const t of input.transactions) {
    if (!t.foreignCurrency || t.foreignAmountMinor == null) continue;
    if (t.foreignCurrency.toUpperCase() !== cur) continue;
    const date = new Date(t.date);
    if (!inRange(date)) continue;
    const kind = input.lineKind(t.subcategoryId);
    if (!kind) continue;
    const amount = Math.abs(t.foreignAmountMinor);
    const sign = t.amountMinor < 0 ? -1 : 1;
    if (kind.type === 'income' && !kind.transferIn) {
      const m = monthOf(date);
      m.receivedMinor += sign * amount;
      m.receipts.push({ id: t.id, date, name: t.name, currency: cur, amountMinor: sign * amount, homeMinor: t.amountMinor });
    } else if (kind.type === 'expense') {
      const m = monthOf(date);
      m.spentMinor += sign * amount;
      m.spends.push({ id: t.id, date, name: t.name, currency: cur, amountMinor: sign * amount });
    }
  }

  let stdWeighted = 0;
  let stdSent = 0;
  let best: number | null = null;
  let worst: number | null = null;
  for (const mv of input.moves) {
    const a = input.currencyOfLeg(mv.fromCardId, mv.fromLeg);
    const b = input.currencyOfLeg(mv.toCardId, mv.toLeg);
    if (a !== cur || !b || b === cur || mv.sentMinor == null || mv.sentMinor <= 0) continue;
    const date = new Date(mv.date);
    if (!inRange(date)) continue;
    const rate = mv.amountMinor / mv.sentMinor;
    const standard = mv.standardRate && mv.standardRate > 0 ? mv.standardRate : null;
    const vs = standard ? Math.round(mv.amountMinor - mv.sentMinor * standard) : null;
    const m = monthOf(date);
    m.conversions.push({
      id: mv.id,
      date,
      fromCurrency: a,
      toCurrency: b,
      fromCardId: mv.fromCardId,
      toCardId: mv.toCardId,
      sentMinor: mv.sentMinor,
      receivedMinor: mv.amountMinor,
      rate,
      standardRate: standard,
      vsStandardMinor: vs,
      note: mv.note ?? null,
    });
    m.convertedMinor += mv.sentMinor;
    if (b === home) m.gotMinor += mv.amountMinor;
    if (vs != null) m.vsStandardMinor += vs;
    if (standard) {
      stdWeighted += standard * mv.sentMinor;
      stdSent += mv.sentMinor;
    }
    best = best == null ? rate : Math.max(best, rate);
    worst = worst == null ? rate : Math.min(worst, rate);
  }

  const list = [...months.values()].sort((x, y) => y.from.getTime() - x.from.getTime());
  for (const m of list) {
    m.keptMinor = m.receivedMinor - m.convertedMinor - m.spentMinor;
    m.averageRate = m.convertedMinor > 0 ? m.gotMinor / m.convertedMinor : null;
    m.receipts.sort((x, y) => y.date.getTime() - x.date.getTime());
    m.conversions.sort((x, y) => y.date.getTime() - x.date.getTime());
    m.spends.sort((x, y) => y.date.getTime() - x.date.getTime());
  }
  const sum = (f: (m: FxMonth) => number) => list.reduce((n, m) => n + f(m), 0);
  const converted = sum((m) => m.convertedMinor);
  const got = sum((m) => m.gotMinor);
  return {
    currency: cur,
    home,
    receivedMinor: sum((m) => m.receivedMinor),
    convertedMinor: converted,
    gotMinor: got,
    spentMinor: sum((m) => m.spentMinor),
    keptMinor: sum((m) => m.keptMinor),
    averageRate: converted > 0 ? got / converted : null,
    averageStandardRate: stdSent > 0 ? stdWeighted / stdSent : null,
    vsStandardMinor: sum((m) => m.vsStandardMinor),
    bestRate: best,
    worstRate: worst,
    months: list,
  };
}

/** "300.25" — two decimals, the way banks publish rates. */
export function formatRate(rate: number | null): string {
  return rate == null ? 'Not known' : rate.toFixed(2);
}

export interface FxHolding {
  cardId: string;
  /** Ledger id: the card's own id, or `<id>::foreign` for its foreign leg. */
  legId: string;
  balanceMinor: Minor;
}

/**
 * Everything held in `currency` right now, across every account — the
 * user's real savings in it, whatever period the report shows. An account
 * in that currency counts whole; a home account counts only its foreign leg.
 * Archived accounts are left out. Largest first.
 */
export function fxHoldings(input: {
  currency: string;
  home: string;
  accounts: readonly { id: string; currency: string; foreignCurrency?: string | null; archived?: boolean }[];
  balanceOf: (legId: string) => Minor | null | undefined;
}): { totalMinor: Minor; holdings: FxHolding[] } {
  const cur = input.currency.toUpperCase();
  const holdings: FxHolding[] = [];
  for (const a of input.accounts) {
    if (a.archived) continue;
    const legs: string[] = [];
    if (a.currency.toUpperCase() === cur) legs.push(a.id);
    if (a.foreignCurrency?.trim().toUpperCase() === cur) legs.push(`${a.id}::foreign`);
    for (const legId of legs) {
      const balanceMinor = input.balanceOf(legId);
      if (balanceMinor == null) continue;
      holdings.push({ cardId: a.id, legId, balanceMinor });
    }
  }
  holdings.sort((x, y) => y.balanceMinor - x.balanceMinor);
  return { totalMinor: holdings.reduce((n, h) => n + h.balanceMinor, 0), holdings };
}
