/**
 * The Income category — every board has one, and it comes first.
 *
 * Everyone using a money app has at least one income, so the board always holds
 * an Income group: created when missing, kept at the top, and drawn in a green
 * or blue (money in), never in the rotation's reds and oranges that read as a
 * warning. Screens use `isIncomeCategory` / a line's `type` to speak in income
 * words — "Received", "Paid into" — instead of bill words.
 */

export const INCOME_CATEGORY_NAME = 'Income';
export const INCOME_CATEGORY_ICON = 'trending-up-outline';
export const INCOME_CATEGORY_COLOR = '#0E9F6E';

interface CategoryLike {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
}

interface LineLike {
  categoryId: string;
  type: 'income' | 'expense';
}

/** A category is the income one when it is named so, or holds only income lines. */
export function isIncomeCategory(category: Pick<CategoryLike, 'id' | 'name'>, lines: readonly LineLike[]): boolean {
  if (/^\s*incomes?\b/i.test(category.name)) return true;
  const own = lines.filter((line) => line.categoryId === category.id);
  return own.length > 0 && own.every((line) => line.type === 'income');
}

/** The board's income category: the one NAMED Income first, then an all-income one. */
export function findIncomeCategory<T extends CategoryLike>(categories: readonly T[], lines: readonly LineLike[]): T | undefined {
  return (
    categories.find((category) => /^\s*incomes?\b/i.test(category.name)) ??
    categories.find((category) => isIncomeCategory(category, lines))
  );
}

/** Hue in degrees of a #RRGGBB colour, or null when it is not one / is grey. */
function hueOf(hex: string): number | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.08) return null;
  let hue: number;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return (hue * 60 + 360) % 360;
}

/** Green through blue (teal included) — the colours that read as money coming in. */
export function isIncomeColor(hex: string): boolean {
  const hue = hueOf(hex);
  return hue !== null && hue >= 90 && hue <= 235;
}

export interface IncomeCategoryPlan {
  /** No income category exists: create one. */
  create: boolean;
  /** The existing one's colour should become `INCOME_CATEGORY_COLOR`. */
  recolorId: string | null;
  /** The board order to write, income first — null when it already leads. */
  reorder: string[] | null;
}

/**
 * What to change so the board has an Income category, first and green/blue.
 * `categories` must be in display (sort) order. An empty board — before
 * onboarding — is left alone: onboarding builds its own Income group.
 */
export function planIncomeCategory(categories: readonly CategoryLike[], lines: readonly LineLike[]): IncomeCategoryPlan {
  if (categories.length === 0) return { create: false, recolorId: null, reorder: null };
  const income = findIncomeCategory(categories, lines);
  if (!income) return { create: true, recolorId: null, reorder: null };
  const leads = categories[0].id === income.id;
  return {
    create: false,
    recolorId: isIncomeColor(income.color) ? null : income.id,
    reorder: leads ? null : [income.id, ...categories.filter((c) => c.id !== income.id).map((c) => c.id)],
  };
}

/** A "Bank transfers in" line: money MOVING in, not earned — see `selectTotalIncome`. */
export const TRANSFER_IN_LINE = /\btransfers?\b/i;

interface DeclaredIncome {
  id: string;
  name: string;
  amountMinor: number;
  cardId: string | null;
  foreignAmount: number | null;
  icon: string;
}

interface RepairLine {
  id: string;
  name: string;
  type: 'income' | 'expense';
  categoryId: string;
  archivedAt?: Date | number | null;
}

interface RepairTxn {
  id: string;
  subcategoryId: string;
  amountMinor: number;
  foreignAmountMinor: number | null;
}

interface RepairRule {
  id: string;
  pattern: string;
  subcategoryId: string | null;
}

export interface IncomeRepairPlan {
  /** Declared incomes with no line of their name in the Income category. */
  createLines: { incomeId: string; name: string; plannedMinor: number; cardId: string | null; icon: string }[];
  /** Arrivals of a declared income filed on ANOTHER income line → its own line (by income id). */
  moveTxns: { txnId: string; incomeId: string }[];
  /** Rules that sent those arrivals to the wrong line → its own line. */
  moveRules: { ruleId: string; incomeId: string }[];
  /** Transfer-in lines to archive: they are not income. */
  archiveLines: string[];
  /** Rules pointing at an archived transfer line — they would refile into it. */
  dropRules: string[];
}

/**
 * Make the Income category match what the user actually earns.
 *
 * The declared salary lived only in the `incomes` table, so the Income card had
 * no Salary line: the $2,500 SWIFT credit was filed on "Interest / dividends",
 * and "Bank transfers in" (own money moving) sat there as income. This gives
 * each declared income its line, moves its arrivals (matched by foreign or
 * exact home amount, as `selectTotalIncome` pairs them) onto it, and archives
 * the transfer lines — archived, not deleted, so their transactions still feed
 * the account ledger.
 */
export function planIncomeRepair(input: {
  incomeCategoryId: string;
  incomes: readonly DeclaredIncome[];
  lines: readonly RepairLine[];
  transactions: readonly RepairTxn[];
  rules: readonly RepairRule[];
}): IncomeRepairPlan {
  const live = input.lines.filter((line) => line.archivedAt == null);
  const incomeLines = live.filter((line) => line.type === 'income');
  const byName = (name: string) =>
    incomeLines.find((line) => line.name.trim().toLowerCase() === name.trim().toLowerCase());

  const createLines = input.incomes
    .filter((income) => !byName(income.name))
    .map((income) => ({
      incomeId: income.id,
      name: income.name,
      plannedMinor: income.amountMinor,
      cardId: income.cardId,
      icon: income.icon,
    }));

  const moveTxns: IncomeRepairPlan['moveTxns'] = [];
  const moveRules: IncomeRepairPlan['moveRules'] = [];
  for (const income of input.incomes) {
    const own = byName(income.name);
    const foreignMinor = income.foreignAmount != null ? Math.round(income.foreignAmount * 100) : null;
    const elsewhere = new Set(incomeLines.filter((line) => line.id !== own?.id).map((line) => line.id));
    for (const txn of input.transactions) {
      if (!elsewhere.has(txn.subcategoryId)) continue;
      const matches =
        (foreignMinor != null && txn.foreignAmountMinor === foreignMinor) || txn.amountMinor === income.amountMinor;
      if (!matches) continue;
      moveTxns.push({ txnId: txn.id, incomeId: income.id });
      // The amount-keyed rule learned from it (`xfer:<acct>:<minor in the SMS currency>`).
      const amountKey = `:${txn.foreignAmountMinor ?? txn.amountMinor}`;
      for (const rule of input.rules) {
        if (rule.subcategoryId === txn.subcategoryId && rule.pattern.startsWith('xfer:') && rule.pattern.endsWith(amountKey)) {
          moveRules.push({ ruleId: rule.id, incomeId: income.id });
        }
      }
    }
  }

  const archiveLines = incomeLines.filter((line) => TRANSFER_IN_LINE.test(line.name)).map((line) => line.id);
  const archived = new Set(archiveLines);
  const dropRules = input.rules
    .filter((rule) => rule.subcategoryId != null && archived.has(rule.subcategoryId))
    .map((rule) => rule.id);

  return { createLines, moveTxns, moveRules, archiveLines, dropRules };
}
