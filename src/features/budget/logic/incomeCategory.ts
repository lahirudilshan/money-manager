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
