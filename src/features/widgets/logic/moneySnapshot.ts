import { formatMoney } from '~/shared/lib/money';
import { accountLabel } from '~/shared/data/banks';
import { accountCurrency } from '~/features/accounts/logic/accountCurrency';
import type { BoardTotals, PlanHealth } from '~/features/budget/logic/planning';
import type { CardView, CategoryView, ReminderView } from '~/store/selectors';

/**
 * The money widgets' data — This month, Coming up, Accounts.
 *
 * Every figure is formatted here so the widgets show money exactly as the
 * dashboard does (currency first, compact on summaries). The native side
 * (`MoneySnapshot` in plugins/ios/ReminderWidgets/DaylyDetectShared.swift)
 * only lays it out — keep the keys in step.
 */

export interface MoneyBill {
  id: string;
  name: string;
  amount: string;
  due: number;
  daysUntil: number;
  urgency: 'overdue' | 'today' | 'soon' | 'later';
  color: string;
  account: string;
}

export interface MoneyAccount {
  id: string;
  name: string;
  balance: string;
  negative: boolean;
  committed: string;
  short: string;
  color: string;
}

export interface MoneySnapshot {
  updatedAt: number;
  month: string;
  health: string;
  healthKey: PlanHealth;
  leftAfterPlan: string;
  leftNegative: boolean;
  income: string;
  planned: string;
  spent: string;
  toPay: string;
  paidRatio: number;
  billsPaid: number;
  billsTotal: number;
  bills: MoneyBill[];
  accounts: MoneyAccount[];
  reviewCount: number;
}

export interface MoneyInputs {
  now: number;
  monthLabel: string;
  health: PlanHealth;
  healthLabel: string;
  disposableMinor: number;
  incomeMinor: number;
  totals: BoardTotals & { plannedOutMinor?: number; paidOutMinor?: number };
  views: readonly CategoryView[];
  reminders: readonly ReminderView[];
  cardViews: readonly CardView[];
  homeCurrency: string;
  reviewCount: number;
}

const BILLS = 8;
const ACCOUNTS = 8;

function shortName(card: CardView['card']): string {
  const label = accountLabel(card);
  return label.secondary ? `${label.primary} ${label.secondary}` : label.primary;
}

function urgencyOf(daysUntil: number): MoneyBill['urgency'] {
  if (daysUntil < 0) return 'overdue';
  if (daysUntil === 0) return 'today';
  if (daysUntil <= 2) return 'soon';
  return 'later';
}

export function buildMoneySnapshot(input: MoneyInputs): MoneySnapshot {
  const compact = (minor: number) => formatMoney(minor, { compact: true, showCurrency: false });

  // Bills: lines the month actually holds to pay, so income-only categories
  // (salary) do not count as an unpaid bill.
  let billsPaid = 0;
  let billsTotal = 0;
  for (const view of input.views) {
    if (view.isIncomeOnly) continue;
    billsPaid += view.summary.counts.paid ?? 0;
    billsTotal += view.summary.subcategoryCount;
  }

  /*
   * Planned and spent OUT — card payments included — exactly as Home shows
   * them, so the widget's INCOME − PLANNED is its LEFT AFTER PLAN. Spending
   * only (plannedMinor) left a card payment inside LEFT but outside PLANNED.
   */
  const planned = input.totals.plannedOutMinor ?? input.totals.plannedMinor;
  const paid = input.totals.paidOutMinor ?? input.totals.paidMinor;
  const paidRatio = planned > 0 ? Math.min(1, Math.max(0, paid / planned)) : billsTotal > 0 ? billsPaid / billsTotal : 0;

  const bills: MoneyBill[] = input.reminders.slice(0, BILLS).map((r) => ({
    id: r.subcategory.id,
    name: r.subcategory.name,
    amount: formatMoney(r.amountMinor),
    due: r.dueDate.getTime(),
    daysUntil: r.daysUntil,
    urgency: urgencyOf(r.daysUntil),
    color: r.categoryColor,
    account: r.card ? shortName(r.card) : '',
  }));

  const accounts: MoneyAccount[] = input.cardViews
    .filter((v) => v.card.kind !== 'goal')
    .slice(0, ACCOUNTS)
    .map((v) => {
      const currency = accountCurrency(v.card, input.homeCurrency);
      return {
        id: v.card.id,
        name: shortName(v.card),
        balance: formatMoney(v.balanceMinor, { currency }),
        negative: v.balanceMinor < 0,
        committed: v.committedMinor > 0 ? formatMoney(v.committedMinor, { currency }) : '',
        short: v.shortMinor > 0 ? formatMoney(v.shortMinor, { currency }) : '',
        color: v.card.color,
      };
    });

  return {
    updatedAt: input.now,
    month: input.monthLabel,
    health: input.health === 'unknown' ? '' : input.healthLabel,
    healthKey: input.health,
    leftAfterPlan: formatMoney(input.disposableMinor),
    leftNegative: input.disposableMinor < 0,
    income: compact(input.incomeMinor),
    planned: compact(planned),
    spent: compact(paid),
    toPay: compact(Math.max(0, planned - paid)),
    paidRatio,
    billsPaid,
    billsTotal,
    bills,
    accounts,
    reviewCount: input.reviewCount,
  };
}
