/**
 * Tracked, not budgeted.
 *
 * Some money goes out whether or not anyone plans for it: bank charges, stamp
 * duty, tax on interest. Giving it a budget is a guess, and leaving it without
 * one made the Budget tab call it "over budget" and take it off "left to
 * spend" every month. A track-only category is shown for reference (what was
 * spent) and kept out of both.
 *
 * Dayly suggests it two ways, and never decides for the user:
 *   - from this board: a category that keeps spending with nothing budgeted;
 *   - from other people: the kind of spending (a hint such as `bank_charge`,
 *     never a category's name) that most devices track without a budget.
 * The answer is kept either way (`categories.trackOnly` true / false), so the
 * same question is never asked twice, and it becomes this device's vote.
 */

import { HINT_META, billMatchesHint, type CategoryHint } from '~/features/sms/logic/smsCategoryHints';

/**
 * Kinds of spending tracked without a budget before anyone has voted. Shipped
 * so a fresh install with no server still asks about bank charges.
 */
export const SEED_TRACK_ONLY_HINTS: readonly CategoryHint[] = ['bank_charge'];

/** Money ARRIVING is never a budget question, so these never get a vote. */
const NOT_SPENDING = new Set<CategoryHint>(['income', 'transfer']);

/**
 * The kind of spending a category is, read from its own name and its lines'
 * names. Null when nothing clearly says — a vote on a guess would teach other
 * devices the guess. The hint wins when it matches the name, or most lines.
 */
export function categoryHint(name: string, lineNames: readonly string[]): CategoryHint | null {
  let best: { hint: CategoryHint; score: number } | null = null;
  for (const hint of Object.keys(HINT_META) as CategoryHint[]) {
    if (NOT_SPENDING.has(hint)) continue;
    const lines = lineNames.filter((l) => billMatchesHint(hint, l)).length;
    const score = (billMatchesHint(hint, name) ? 2 : 0) + lines;
    // At least the name, or a majority of the lines.
    const clear = billMatchesHint(hint, name) || (lineNames.length > 0 && lines * 2 > lineNames.length);
    if (clear && (!best || score > best.score)) best = { hint, score };
  }
  return best?.hint ?? null;
}

export type TrackOnlyReason = 'crowd' | 'unbudgeted';

/**
 * Whether to ask "track it without a budget?" about a category, and why.
 * Only for a category never asked, with spending this month to show for it.
 */
export function trackOnlySuggestion(input: {
  trackOnly: boolean | null | undefined;
  hint: CategoryHint | null;
  budgetMinor: number;
  spentMinor: number;
  /** Hints most devices track without a budget (pulled, plus the seed). */
  crowdHints: ReadonlySet<string>;
}): TrackOnlyReason | null {
  if (input.trackOnly != null) return null;
  if (input.spentMinor <= 0) return null;
  if (input.hint && input.crowdHints.has(input.hint)) return 'crowd';
  if (input.budgetMinor <= 0) return 'unbudgeted';
  return null;
}

/** This device's votes: every category the user decided about, by kind. */
export function trackOnlyVotes(
  categories: readonly { trackOnly: boolean | null | undefined; hint: CategoryHint | null }[],
): { hint: CategoryHint; trackOnly: boolean }[] {
  const byHint = new Map<CategoryHint, boolean>();
  for (const c of categories) {
    if (c.trackOnly == null || !c.hint) continue;
    // Two categories of one kind that disagree: "budget it" wins — a vote for
    // track-only should mean the user never budgets this kind of spending.
    byHint.set(c.hint, (byHint.get(c.hint) ?? true) && c.trackOnly);
  }
  return [...byHint].map(([hint, trackOnly]) => ({ hint, trackOnly }));
}

/** Each live category's answer and kind — the input to `trackOnlyVotes`. */
export function categoryKinds(
  categories: readonly { id: string; name: string; trackOnly?: boolean | null; archivedAt?: Date | null }[],
  lines: readonly { categoryId: string; name: string; type?: string | null }[],
): { trackOnly: boolean | null; hint: CategoryHint | null }[] {
  return categories
    .filter((c) => !c.archivedAt)
    .map((c) => ({
      trackOnly: c.trackOnly ?? null,
      hint: categoryHint(
        c.name,
        lines.filter((l) => l.categoryId === c.id && l.type !== 'income').map((l) => l.name),
      ),
    }));
}
