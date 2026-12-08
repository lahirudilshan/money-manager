/**
 * What on the Budget tab needs the user, worst first.
 *
 * The old list said "Groceries is 70% used" for any category ahead of the
 * month — including Housing on the 2nd, because rent is paid on day one. Pace
 * is a question about SPENDING over the month, so it only reads the ongoing
 * lines (groceries, fuel); a fixed bill paid early is not running fast.
 */

import { startOfDay } from '~/shared/lib/dates';
import type { DueLine } from './planInsights';
import { trackOnlySuggestion, type TrackOnlyReason } from './trackOnly';
import type { CategoryHint } from '~/features/sms/logic/smsCategoryHints';

export interface AttentionLine {
  /** Ongoing budget (spent over the month), as opposed to a bill paid on a day. */
  ongoing: boolean;
  budgetMinor: number;
  spentMinor: number;
}

export interface AttentionCategory {
  id: string;
  name: string;
  icon: string;
  budgetMinor: number;
  spentMinor: number;
  lines: readonly AttentionLine[];
  /** Tracked, not budgeted — null when the user was never asked. */
  trackOnly?: boolean | null;
  hint?: CategoryHint | null;
}

interface DueAttention {
  id: string;
  name: string;
  icon: string;
  categoryName: string;
  amountMinor: number;
  /** Days from today to the due date: negative = late, 0 = today. */
  days: number;
}

export type Attention =
  | ({ kind: 'overdue' } & DueAttention)
  | ({ kind: 'dueSoon' } & DueAttention)
  | {
      /** "Track it without a budget?" — see trackOnly.ts. */
      kind: 'track';
      id: string;
      name: string;
      icon: string;
      reason: TrackOnlyReason;
      spentMinor: number;
    }
  | {
      kind: 'over';
      id: string;
      name: string;
      icon: string;
      budgetMinor: number;
      spentMinor: number;
    }
  | {
      kind: 'pace';
      id: string;
      name: string;
      icon: string;
      /** The ongoing lines only — what pace is measured on. */
      budgetMinor: number;
      spentMinor: number;
      /** Where the month ends at today's rate. */
      projectedMinor: number;
      /** What can still go out per day (counting today) to land on budget. */
      perDayMinor: number;
    };

/** Bills due within this many days (today included) are "due soon". */
export const DUE_SOON_DAYS = 3;

const DAY = 86_400_000;

export function budgetAttention(input: {
  dueLines: readonly DueLine[];
  categories: readonly AttentionCategory[];
  /** The month clock — `running` false for a past or future month. */
  clock: { running: boolean; daysLeft: number; elapsedPct: number };
  /** Kinds of spending most people track without a budget. */
  crowdHints?: ReadonlySet<string>;
  now?: Date;
}): Attention[] {
  const today = startOfDay(input.now ?? new Date()).getTime();
  const out: Attention[] = [];

  // dueLines are soonest first, so late bills come oldest first, then what is
  // coming up.
  for (const d of input.dueLines) {
    if (!d.dueDate || d.amountMinor <= 0) continue;
    const days = Math.round((startOfDay(d.dueDate).getTime() - today) / DAY);
    const base = { id: d.id, name: d.name, icon: d.icon, categoryName: d.categoryName, amountMinor: d.amountMinor, days };
    if (d.overdue) out.push({ kind: 'overdue', ...base });
    else if (input.clock.running && days >= 0 && days < DUE_SOON_DAYS) out.push({ kind: 'dueSoon', ...base });
  }

  // Track-only categories are reference, never a budget problem.
  const budgeted = input.categories.filter((c) => c.trackOnly !== true);

  // A category Dayly would ask about gets the question INSTEAD of an "over
  // budget" row: bank charges over a budget nobody set is the question itself.
  const asked = new Set<string>();
  for (const c of budgeted) {
    const reason = trackOnlySuggestion({
      trackOnly: c.trackOnly,
      hint: c.hint ?? null,
      budgetMinor: c.budgetMinor,
      spentMinor: c.spentMinor,
      crowdHints: input.crowdHints ?? new Set(),
    });
    if (!reason) continue;
    asked.add(c.id);
    out.push({ kind: 'track', id: c.id, name: c.name, icon: c.icon, reason, spentMinor: c.spentMinor });
  }

  const over = budgeted
    .filter((c) => !asked.has(c.id) && c.spentMinor > c.budgetMinor)
    .sort((a, b) => b.spentMinor - b.budgetMinor - (a.spentMinor - a.budgetMinor));
  for (const c of over) {
    out.push({ kind: 'over', id: c.id, name: c.name, icon: c.icon, budgetMinor: c.budgetMinor, spentMinor: c.spentMinor });
  }

  const { running, daysLeft, elapsedPct } = input.clock;
  // The first days of a month are too few to call a pace from one shop.
  if (running && elapsedPct >= 10 && daysLeft > 0) {
    const pace: Extract<Attention, { kind: 'pace' }>[] = [];
    for (const c of budgeted) {
      if (asked.has(c.id) || c.spentMinor > c.budgetMinor) continue;
      const flex = c.lines.filter((l) => l.ongoing);
      const budget = flex.reduce((n, l) => n + l.budgetMinor, 0);
      const spent = flex.reduce((n, l) => n + l.spentMinor, 0);
      if (budget <= 0 || spent <= 0) continue;
      const projected = Math.round(spent / (elapsedPct / 100));
      // 10% over at this rate is a trend, not rounding.
      if (projected <= budget * 1.1) continue;
      pace.push({
        kind: 'pace',
        id: c.id,
        name: c.name,
        icon: c.icon,
        budgetMinor: budget,
        spentMinor: spent,
        projectedMinor: projected,
        perDayMinor: Math.max(0, Math.floor((budget - spent) / daysLeft)),
      });
    }
    pace.sort((a, b) => b.projectedMinor / b.budgetMinor - a.projectedMinor / a.budgetMinor);
    out.push(...pace);
  }

  return out;
}

/** "3 days late", "Due yesterday", "Due today", "Due tomorrow", "Due in 2 days". */
export function dueWords(days: number): string {
  if (days < -1) return `${-days} days late`;
  if (days === -1) return 'Due yesterday';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `Due in ${days} days`;
}
