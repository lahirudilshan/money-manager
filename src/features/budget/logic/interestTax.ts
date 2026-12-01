import { periodKey } from '~/features/budget/logic/planning';

/**
 * Tax withheld on interest — one place for every rule about it.
 *
 * Sri Lankan banks credit interest and, in the same minute, debit a share of
 * it as tax (NDB: 258.29 "Interest - Capitalise", then 25.83 "Debit
 * Arrangement"). The tax is filed on the INTEREST line as a negative entry
 * (a debit on an income line is stored negative — see confirmDraft), so the
 * line reads what really arrived. Nothing else marks it: a negative entry on
 * an interest line IS the tax. No column, no tag, nothing to back up or keep
 * in step — the summary below is derived from the payments themselves.
 */

/** What a confirmed tax entry is called, whatever the bank's word was. */
export const INTEREST_TAX_NAME = 'Tax on interest';

/** The bank's words for the withholding debit. */
export const INTEREST_TAX_WORDING =
  /\bdebit\s+arrangement\b|\badvance\s+income\s+tax\b|\bwithholding\s+tax\b|\bWHT\b|\bAIT\b/i;

/** Sri Lanka's tax year starts in April. */
const TAX_YEAR_START_MONTH = 3; // 0-based: April

interface LineLike {
  id: string;
  name: string;
  type: string;
  cardId?: string | null;
}

interface TxnLike {
  subcategoryId: string;
  amountMinor: number;
  date: Date | string | number;
  cardId?: string | null;
  deletedAt?: unknown;
}

/** An income line that holds interest ("Interest", "Interest / dividends"). */
export function isInterestLine(line: Pick<LineLike, 'name' | 'type'>): boolean {
  return line.type === 'income' && /\binterest\b/i.test(line.name);
}

/** The board's interest line, when it has one. */
export function findInterestLine<L extends Pick<LineLike, 'name' | 'type'>>(lines: readonly L[]): L | null {
  return lines.find(isInterestLine) ?? null;
}

/** A payment on an interest line that took money back out: the tax. */
export function isInterestTax(txn: Pick<TxnLike, 'amountMinor'>, line: Pick<LineLike, 'name' | 'type'> | undefined): boolean {
  return Boolean(line && isInterestLine(line) && txn.amountMinor < 0);
}

/** "2026/27" for any day from 1 Apr 2026 to 31 Mar 2027. */
export function taxYearOf(date: Date): { key: string; label: string; start: Date; end: Date } {
  const startYear = date.getMonth() >= TAX_YEAR_START_MONTH ? date.getFullYear() : date.getFullYear() - 1;
  return {
    key: String(startYear),
    label: `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`,
    start: new Date(startYear, TAX_YEAR_START_MONTH, 1),
    end: new Date(startYear + 1, TAX_YEAR_START_MONTH, 1),
  };
}

export interface InterestFigures {
  /** Credited before tax. */
  earnedMinor: number;
  /** Withheld — a positive figure. */
  taxMinor: number;
  /** What stayed in the account: earned − tax. */
  receivedMinor: number;
}

export interface InterestTaxSummary {
  /** Calendar months, newest first — the month the bank moved the money. */
  months: (InterestFigures & { period: string })[];
  /** Tax years, newest first. */
  years: (InterestFigures & {
    key: string;
    label: string;
    /** Per account, largest tax first; cardId null = the line's account is unknown. */
    accounts: (InterestFigures & { cardId: string | null })[];
  })[];
  /** Any tax at all, ever — the UI stays quiet until there is. */
  hasTax: boolean;
}

function empty(): InterestFigures {
  return { earnedMinor: 0, taxMinor: 0, receivedMinor: 0 };
}

function add(into: InterestFigures, amountMinor: number) {
  if (amountMinor >= 0) into.earnedMinor += amountMinor;
  else into.taxMinor += -amountMinor;
  into.receivedMinor = into.earnedMinor - into.taxMinor;
}

/**
 * Earned / tax / received for every interest line, by month and by tax year.
 * Pass `lineId` to scope to one line; omitted, every interest line counts.
 */
export function summarizeInterestTax(
  transactions: readonly TxnLike[],
  lines: readonly LineLike[],
  opts: { lineId?: string } = {},
): InterestTaxSummary {
  const interestLines = new Map(
    lines.filter((l) => isInterestLine(l) && (!opts.lineId || l.id === opts.lineId)).map((l) => [l.id, l]),
  );
  const months = new Map<string, InterestFigures>();
  const years = new Map<string, { label: string; total: InterestFigures; accounts: Map<string | null, InterestFigures> }>();
  let hasTax = false;

  for (const txn of transactions) {
    if (txn.deletedAt != null) continue;
    const line = interestLines.get(txn.subcategoryId);
    if (!line || txn.amountMinor === 0) continue;
    if (txn.amountMinor < 0) hasTax = true;
    const when = new Date(txn.date);

    const period = periodKey(when);
    const month = months.get(period) ?? empty();
    add(month, txn.amountMinor);
    months.set(period, month);

    const ty = taxYearOf(when);
    const year = years.get(ty.key) ?? { label: ty.label, total: empty(), accounts: new Map() };
    add(year.total, txn.amountMinor);
    const cardId = txn.cardId ?? line.cardId ?? null;
    const account = year.accounts.get(cardId) ?? empty();
    add(account, txn.amountMinor);
    year.accounts.set(cardId, account);
    years.set(ty.key, year);
  }

  return {
    hasTax,
    months: [...months.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([period, figures]) => ({ period, ...figures })),
    years: [...years.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([key, y]) => ({
        key,
        label: y.label,
        ...y.total,
        accounts: [...y.accounts.entries()]
          .map(([cardId, figures]) => ({ cardId, ...figures }))
          .sort((a, b) => b.taxMinor - a.taxMinor || b.earnedMinor - a.earnedMinor),
      })),
  };
}
