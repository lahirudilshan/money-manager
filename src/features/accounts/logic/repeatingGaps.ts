/**
 * The same amount missing every month, with no message for it.
 *
 * HNB takes LKR 25 a month and never texts about it, so the account drifts 25
 * a month from the bank. One unexplained gap is a mystery; the same figure in
 * two or more different months is a pattern — a fee or charge the user can
 * record in one tap instead of chasing each month.
 */

import type { GapExplanation } from '~/features/accounts/logic/bankReconcile';

export interface RepeatingGap {
  /** Negative = money left. */
  amountMinor: number;
  gaps: GapExplanation[];
}

const monthOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;

export function repeatingGaps(explained: readonly GapExplanation[]): RepeatingGap[] {
  const byAmount = new Map<number, GapExplanation[]>();
  for (const entry of explained) {
    // A gap a message explains has its own fix (review that message).
    if (entry.messages.length > 0 || entry.gap.gapMinor === 0) continue;
    const list = byAmount.get(entry.gap.gapMinor);
    if (list) list.push(entry);
    else byAmount.set(entry.gap.gapMinor, [entry]);
  }
  const out: RepeatingGap[] = [];
  for (const [amountMinor, gaps] of byAmount) {
    const months = new Set(gaps.map((g) => monthOf(g.gap.to)));
    // Twice in one month is a coincidence; in two different months, a pattern.
    if (months.size >= 2) out.push({ amountMinor, gaps: gaps.sort((a, b) => a.gap.to.getTime() - b.gap.to.getTime()) });
  }
  return out.sort((a, b) => b.gaps.length - a.gaps.length);
}
