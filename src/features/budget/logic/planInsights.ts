/**
 * The plan's insights: what is still to pay, what is overdue, what is next.
 *
 * Moved out of the list screen so it can be tested against the board's own
 * totals — "Still to pay" here must always equal the board's outstanding.
 */

import { startOfDay } from '~/shared/lib/dates';
import type { CategoryView } from '~/store/selectors';
import {
  appliesToPeriod,
  dueDateFor,
  isFlexibleDueDay,
  isObligationMet,
  isSpend,
  monthlyAmount,
} from './planning';

/** One unpaid bill, with the due date the insights card sorts and groups by. */
export interface DueLine {
  id: string;
  name: string;
  categoryName: string;
  categoryColor: string;
  /**
   * The BILL's own glyph, not its category's.
   *
   * Every row in the detail sheet used to draw a `pricetag`, which said the
   * same thing about a rent payment and a Netflix subscription — the icon was
   * decoration rather than information. Lines already carry an icon the user
   * can set (see the subcategory editor), so the sheet shows that instead and
   * the rows become scannable by shape.
   */
  icon: string;
  amountMinor: number;
  /** Null for lines with no fixed day — they can never be "overdue". */
  dueDate: Date | null;
  overdue: boolean;
}

export interface PlanInsights {
  /** The single largest category by planned/effective spend. */
  biggest: { name: string; color: string; icon: string; totalMinor: number } | null;
  /** Categories whose logged actuals exceed their plan, and by how much. */
  overBudget: { count: number; overspendMinor: number; topName: string | null };
  /** Bills still to pay this month. */
  unpaid: { count: number; amountMinor: number };
  /** Unpaid bills already past their due date — the one urgent thing here. */
  overdue: { count: number; amountMinor: number };
  /** The next bill falling due, for the "what's next" line. */
  nextDue: DueLine | null;
  /** Every unpaid line, soonest first, for the detail sheet. */
  dueLines: DueLine[];
}

/** Derive the "what stands out" insights the dashboard doesn't already show. */
export function computePlanInsights(views: CategoryView[], period: string): PlanInsights {
  let biggest: PlanInsights['biggest'] = null;
  let overCount = 0;
  let overspend = 0;
  let overTopName: string | null = null;
  let overTopAmount = 0;
  let unpaidCount = 0;
  let unpaidAmount = 0;
  const dueLines: DueLine[] = [];

  // Compared against due dates, which are whole days — so "due today" is not
  // overdue partway through the day.
  const today = startOfDay(new Date());

  for (const view of views) {
    const total = view.summary.totalMinor;
    if (!biggest || total > biggest.totalMinor) {
      biggest = {
        name: view.category.name,
        color: view.category.color,
        icon: view.category.icon,
        totalMinor: total,
      };
    }

    // Category-level over-budget: sum of actuals beyond their planned amounts.
    let catOver = 0;
    for (const line of view.subcategories) {
      // Income lines are money arriving, not a bill to settle. Counting them
      // here reported a salary as "1 overdue" and inflated "still to pay" by
      // its amount — the same exclusion `summariseCategory` already applies,
      // which is why the category itself correctly read LKR 0.
      /*
       * A credit-card payment IS still to pay, though it is not spending (the
       * purchases were counted where they were made). Leaving it out made this
       * list read 36,667 less than the month screen's STILL TO PAY and the
       * Accounts tab's "Bills still to pay", which both count it — and it sits
       * beside PLANNED/PAID figures that include it (plannedOut/paidOut).
       */
      if (line.type === 'income') continue;
      // A one-time cost counts only in its own month, as in the summary.
      if (!appliesToPeriod(line, period)) continue;

      if (isSpend(line) && line.actualMinor != null && line.actualMinor > line.plannedMinor) {
        catOver += line.actualMinor - line.plannedMinor;
      }
      /*
       * "Still to pay" uses the SAME rule as the category summary, so the sheet
       * adds up: paid + still to pay = planned.
       *
       * It used to test `status !== 'paid'`, but an ongoing budget flips to
       * `paid` on its first payment, so Groceries with 33,673 of 45,000 left
       * vanished from the list, and the hero showed 68K less than the board
       * total. An ongoing line is done once its budget is met, and what is left
       * is the budget minus what has been spent. A line with nothing left (a
       * LKR 0 "Others") is not a bill to pay, and was showing up as overdue.
       */
      if (!isObligationMet(line)) {
        // Monthly basis, matching the PLANNED total this sits beside — a yearly
        // bill contributes its monthly share, not its full face value.
        const amount =
          line.frequency === 'ongoing'
            ? Math.max(0, monthlyAmount(line) - (line.actualMinor ?? 0))
            : monthlyAmount(line);
        if (amount <= 0) continue;
        unpaidCount += 1;
        unpaidAmount += amount;

        // The due day lives on the raw row, not the planned view. Fall back to
        // the category's day, matching what the bill detail screen shows.
        const raw = view.rawSubcategories.find((s) => s.id === line.id);
        const dueDay = raw?.dueDay ?? view.category.dueDay ?? null;
        // An ongoing budget is spent over the month, not paid on a day, so it
        // is never "overdue" even when the row carries a due day.
        const hasFixedDay =
          line.frequency !== 'ongoing' && dueDay != null && !isFlexibleDueDay(dueDay);
        const dueDate = hasFixedDay ? dueDateFor(period, dueDay) : null;

        dueLines.push({
          id: line.id,
          name: line.name,
          categoryName: view.category.name,
          categoryColor: view.category.color,
          // Falls back to the neutral tag only when a line genuinely has no
          // glyph of its own, which is what the column defaults to anyway.
          icon: raw?.icon ?? 'pricetag',
          amountMinor: amount,
          dueDate,
          overdue: dueDate != null && dueDate < today,
        });
      }
    }
    if (catOver > 0) {
      overCount += 1;
      overspend += catOver;
      if (catOver > overTopAmount) {
        overTopAmount = catOver;
        overTopName = view.category.name;
      }
    }
  }

  // Soonest first; undated lines sort last, since they carry no urgency and
  // would otherwise jump the queue ahead of real deadlines.
  dueLines.sort((a, b) => {
    if (!a.dueDate && !b.dueDate) return b.amountMinor - a.amountMinor;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.getTime() - b.dueDate.getTime();
  });

  const overdueLines = dueLines.filter((line) => line.overdue);

  return {
    biggest,
    overBudget: { count: overCount, overspendMinor: overspend, topName: overTopName },
    unpaid: { count: unpaidCount, amountMinor: unpaidAmount },
    overdue: {
      count: overdueLines.length,
      amountMinor: overdueLines.reduce((sum, line) => sum + line.amountMinor, 0),
    },
    // The next thing actually coming up — skip anything already overdue, which
    // has its own louder row above it.
    // …and anything that costs nothing: a line with no plan and no spending
    // read "Next: Clothing · LKR 0", which is not a bill coming up.
    nextDue: dueLines.find((line) => line.dueDate != null && !line.overdue && line.amountMinor > 0) ?? null,
    dueLines,
  };
}

