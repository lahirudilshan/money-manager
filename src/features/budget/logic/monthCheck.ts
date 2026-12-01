/**
 * NEEDS YOU's "which month is this for?" — payments Dayly filed into a month
 * because they came early or late, waiting for the user to agree or move them.
 *
 * The guess (`paymentMonth`) is applied straight away so every total is right
 * meanwhile; this only decides what to ASK. Pure, so the wording and the month
 * choices are tested without the store.
 */

import { fundsNextMonth } from './paymentMonth';
import { formatPeriod, periodKey, shiftPeriod } from './planning';

export interface MonthCheckEntry {
  id: string;
  subcategoryId: string;
  period: string;
  amountMinor: number;
  date: Date;
  deletedAt: Date | null;
  monthCheck: 'late' | 'early' | null;
  foreignAmountMinor?: number | null;
  foreignCurrency?: string | null;
}

export interface MonthCheckLine {
  id: string;
  name: string;
  type: 'income' | 'expense';
  frequency?: string | null;
  dueDay?: number | null;
  fundsNextMonth?: boolean | null;
}

export interface MonthChoice {
  period: string;
  label: string;
  /** Another payment on the line already counts for this month. */
  taken: boolean;
}

export interface MonthQuestion {
  transactionId: string;
  lineId: string;
  lineName: string;
  income: boolean;
  timing: 'late' | 'early';
  /** Where it counts now. */
  period: string;
  /** The day the money moved. */
  date: Date;
  amountMinor: number;
  foreignAmountMinor: number | null;
  foreignCurrency: string | null;
  /** The month before, the one it is in, and the month after. */
  choices: MonthChoice[];
  /** One sentence: what arrived, what Dayly took it to be, where it counts. */
  explanation: string;
}

const dayMonth = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** Every open question, oldest payment first. */
export function monthQuestions(
  entries: readonly MonthCheckEntry[],
  lines: readonly MonthCheckLine[],
): MonthQuestion[] {
  const lineById = new Map(lines.map((line) => [line.id, line]));
  const paidMonths = new Map<string, Map<string, number>>();
  for (const t of entries) {
    if (t.deletedAt != null || t.amountMinor <= 0) continue;
    const months = paidMonths.get(t.subcategoryId) ?? new Map<string, number>();
    months.set(t.period, (months.get(t.period) ?? 0) + 1);
    paidMonths.set(t.subcategoryId, months);
  }

  const out: MonthQuestion[] = [];
  for (const t of entries) {
    if (t.deletedAt != null || !t.monthCheck) continue;
    const line = lineById.get(t.subcategoryId);
    if (!line) continue;
    const months = paidMonths.get(line.id) ?? new Map<string, number>();
    const choices = [-1, 0, 1].map((offset) => {
      const period = shiftPeriod(t.period, offset);
      // This payment itself does not make its own month "taken".
      const others = (months.get(period) ?? 0) - (period === t.period ? 1 : 0);
      return { period, label: formatPeriod(period), taken: others > 0 };
    });
    out.push({
      transactionId: t.id,
      lineId: line.id,
      lineName: line.name,
      income: line.type === 'income',
      timing: t.monthCheck,
      period: t.period,
      date: new Date(t.date),
      amountMinor: t.amountMinor,
      foreignAmountMinor: t.foreignAmountMinor ?? null,
      foreignCurrency: t.foreignCurrency ?? null,
      choices,
      explanation: explain(line, t.monthCheck, t.period, new Date(t.date)),
    });
  }
  return out.sort((a, b) => a.date.getTime() - b.date.getTime());
}

/**
 * In the user's words. A salary that funds next month is NAMED for the month
 * worked — 1 Jul's credit is June's salary, late, and July is spent from it.
 */
export function explain(line: MonthCheckLine, timing: 'late' | 'early', period: string, date: Date): string {
  const when = `${timing === 'late' ? 'a little late' : 'a little early'}`;
  const landed = `Arrived ${dayMonth(date)}`;
  if (fundsNextMonth({ ...line, type: line.type })) {
    const earned = formatPeriod(shiftPeriod(period, -1)).split(' ')[0];
    return `${landed} — looks like ${earned}'s ${line.name.toLowerCase()}, ${when}. ${formatPeriod(period)} is spent from it, so it counts there.`;
  }
  const calendar = periodKey(date);
  const verb = line.type === 'income' ? 'Arrived' : 'Paid';
  return calendar === period
    ? `${verb} ${dayMonth(date)}, ${when}. Counted for ${formatPeriod(period)}.`
    : `${verb} ${dayMonth(date)} — looks like ${formatPeriod(period).split(' ')[0]}'s, ${when}, so it counts there.`;
}

/** Short reason for the NEEDS YOU row. */
export function rowReason(q: MonthQuestion): string {
  const month = new Date(`${q.period}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short' });
  return `${q.timing === 'late' ? 'Late' : 'Early'} · in ${month}`;
}
