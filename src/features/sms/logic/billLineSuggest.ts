/**
 * Which bill line an unknown account most likely belongs to — the order the
 * "Link to a bill" list is shown in, best guess first.
 *
 * Pure: the sheet passes in the board, so the ranking is unit-testable. It only
 * ORDERS the lines; nothing is linked until the user taps one.
 */

import { billMatchesHint, inferCategoryHint } from './smsCategoryHints';

export interface LineLike {
  id: string;
  name: string;
  type: 'income' | 'expense';
  plannedMinor: number;
  categoryId: string;
  archivedAt?: unknown;
}

export interface AccountLike {
  bill: { card: boolean; biller: string | null } | null;
  messages: readonly { raw: string; amountMinor: number }[];
}

const CARD_LINE = /\bcredit\s*card\b|\bcard\b|\bamex\b|\bvisa\b|\bmaster\s*card\b/i;

/** Within 5% of the planned figure — a card's fixed instalment, a usual bill. */
function amountFits(amountMinor: number, plannedMinor: number): boolean {
  return plannedMinor > 0 && Math.abs(amountMinor - plannedMinor) <= plannedMinor * 0.05;
}

export function rankBillLines(
  account: AccountLike,
  lines: readonly LineLike[],
  categories: readonly { id: string; name: string }[],
): { id: string; score: number }[] {
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const text = `${account.bill?.biller ?? ''} ${account.messages.map((m) => m.raw).join(' ')}`;
  const hint = account.bill?.card ? null : inferCategoryHint(text);
  return lines
    .filter((line) => line.type === 'expense' && !line.archivedAt)
    .map((line) => {
      const lineText = `${line.name} ${catName.get(line.categoryId) ?? ''}`;
      let score = 0;
      if (account.bill?.card && CARD_LINE.test(lineText)) score += 2;
      if (hint && billMatchesHint(hint, lineText)) score += 2;
      if (account.messages.some((m) => amountFits(m.amountMinor, line.plannedMinor))) score += 1;
      return { id: line.id, score, name: line.name };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map(({ id, score }) => ({ id, score }));
}
