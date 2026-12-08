/**
 * Bills the biller says are owed — reminders and statements — and which of
 * them still need paying.
 *
 * A notice is not money that moved, so it never touches the board's figures.
 * What it adds is the thing the board cannot know on its own: the REAL amount
 * of this month's electricity bill and the day it must be paid by. It is shown
 * under "Bills due" and on the bill's own line until a payment settles it.
 */

import type { BillNotice } from '~/db/schema';
import { periodKey } from '~/features/budget/logic/planning';
import { payeeAccountKey, type MerchantRule } from '~/features/sms/logic/merchantRules';
import { billMatchesHint, inferCategoryHint } from '~/features/sms/logic/smsCategoryHints';
import { billerFromText, extractBillReminder, extractStatementBill, type ParsedSms } from '~/features/sms/logic/smsParser';

export interface NoticeFields {
  biller: string;
  accountNumber: string | null;
  amountMinor: number;
  currency: string | null;
  dueOn: string | null;
  period: string | null;
}

/** Stable across devices: the same message makes the same row on every phone. */
export function noticeIdFor(fingerprint: string): string {
  return `bn_${fingerprint}`;
}

/**
 * The notice a message carries, or null when it is not one.
 *
 * Any message read as a bill notice (`kind: 'utility'`) qualifies — built-in
 * reminders and statements, and formats Smart Detect learned. A learned
 * template's `date` is the due date, which is what the user marked when they
 * taught it.
 */
export function noticeFromSms(parsed: ParsedSms): NoticeFields | null {
  if (parsed.direction !== 'bill' || parsed.kind !== 'utility' || !(parsed.amountMinor > 0)) return null;
  const reminder = extractBillReminder(parsed.raw);
  const statement = reminder ? null : extractStatementBill(parsed.raw);
  const digits = (parsed.account ?? '').replace(/\D/g, '');
  return {
    biller: parsed.merchant?.trim() || billerFromText(parsed.raw),
    accountNumber: reminder?.accountNumber ?? statement?.accountNumber ?? (digits.length >= 4 ? digits : null),
    amountMinor: parsed.amountMinor,
    currency: parsed.currency,
    // A statement's own date is its meter-reading date, not a deadline.
    dueOn: reminder ? reminder.dueOn : statement ? null : parsed.date,
    period: reminder?.period ?? (statement?.readingDate ? statement.readingDate.slice(0, 7) : null),
  };
}

/** A bill line, as much of it as linking needs. */
export interface LineRef {
  id: string;
  name: string;
  categoryName: string;
  type?: string | null;
}

/**
 * Which bill line a notice belongs to.
 *
 * In trust order:
 *   1. the line the user picked for this notice;
 *   2. the line the user picked for an EARLIER notice from the same account —
 *      picking once teaches every later month;
 *   3. a payee-account rule (`acct:…`) — the biller's receipts already map there;
 *   4. the only line whose name fits the biller ("Electricity bill" ↔ "CEB
 *      Electricity"). Two candidates is a question for the user, not a guess.
 */
export function lineForNotice(
  notice: Pick<BillNotice, 'id' | 'subcategoryId' | 'accountNumber' | 'biller'>,
  ctx: { lines: readonly LineRef[]; rules: readonly MerchantRule[]; notices: readonly BillNotice[] },
): string | null {
  const live = new Set(ctx.lines.map((l) => l.id));
  if (notice.subcategoryId && live.has(notice.subcategoryId)) return notice.subcategoryId;

  if (notice.accountNumber) {
    const earlier = ctx.notices.find(
      (n) => n.id !== notice.id && n.accountNumber === notice.accountNumber && n.subcategoryId && live.has(n.subcategoryId),
    );
    if (earlier?.subcategoryId) return earlier.subcategoryId;

    const tail = notice.accountNumber.replace(/\D/g, '');
    const rule = ctx.rules.find(
      (r) =>
        r.subcategoryId &&
        live.has(r.subcategoryId) &&
        (r.pattern === payeeAccountKey(notice.accountNumber!) ||
          (r.pattern.startsWith('acct:') && tail.length >= 4 && r.pattern.replace(/\D/g, '') === tail)),
    );
    if (rule?.subcategoryId) return rule.subcategoryId;
  }

  const hint = inferCategoryHint(notice.biller);
  if (!hint) return null;
  const fits = ctx.lines.filter((l) => l.type !== 'income' && billMatchesHint(hint, `${l.name} ${l.categoryName}`));
  // Prefer lines named for it outright over a category that merely contains the word.
  const byName = fits.filter((l) => billMatchesHint(hint, l.name));
  const pool = byName.length > 0 ? byName : fits;
  return pool.length === 1 ? pool[0].id : null;
}

/** Lines whose name fits the biller — offered first when the user picks. */
export function likelyLines(biller: string, lines: readonly LineRef[]): string[] {
  const hint = inferCategoryHint(biller);
  if (!hint) return [];
  return lines.filter((l) => l.type !== 'income' && billMatchesHint(hint, `${l.name} ${l.categoryName}`)).map((l) => l.id);
}

export interface OpenNotice {
  notice: BillNotice;
  lineId: string | null;
  /** Whole days until it is due; negative once overdue. Null with no due date. */
  daysLeft: number | null;
}

const DAY_MS = 86_400_000;
/** A notice nobody acted on stops being news: hidden this long after its due date. */
export const STALE_AFTER_DUE_DAYS = 45;
/** …or after arriving, when it states no due date. */
export const STALE_WITHOUT_DUE_DAYS = 60;
/** A payment this close BEFORE the reminder arrived still settles it — the two cross in the post. */
export const SETTLE_GRACE_DAYS = 3;

function dayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function isoDay(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/**
 * The notices that still need paying, soonest due first.
 *
 * Dropped:
 *   - hidden by the user;
 *   - superseded: a newer notice for the same account (or biller) replaces it —
 *     the CEB statement and its reminder a week later are one bill;
 *   - settled: the line it belongs to was paid after it arrived (a payment up
 *     to `SETTLE_GRACE_DAYS` before counts), or ticked paid for the month it is
 *     due in;
 *   - stale: long past due with nothing done.
 */
export function openBillNotices(input: {
  notices: readonly BillNotice[];
  lines: readonly LineRef[];
  rules: readonly MerchantRule[];
  payments: readonly { subcategoryId: string; date: Date | number }[];
  /** Lines ticked paid, by "YYYY-MM". */
  paidIn: (lineId: string, period: string) => boolean;
  today: Date;
}): OpenNotice[] {
  const today = dayStart(input.today);
  const live = input.notices.filter((n) => !n.deletedAt);

  const newest = new Map<string, BillNotice>();
  for (const n of live) {
    const key = n.accountNumber ? `a:${n.accountNumber}` : `b:${n.biller.toLowerCase()}`;
    const held = newest.get(key);
    // Later arrival wins; on a tie, the later deadline (next month's bill).
    const later =
      !held ||
      +n.noticedAt > +held.noticedAt ||
      (+n.noticedAt === +held.noticedAt && (n.dueOn ?? '') > (held.dueOn ?? ''));
    if (later) newest.set(key, n);
  }

  const out: OpenNotice[] = [];
  for (const notice of newest.values()) {
    if (notice.dismissedAt) continue;
    const noticed = +notice.noticedAt;
    const due = notice.dueOn ? isoDay(notice.dueOn) : null;
    if (due !== null && today - due > STALE_AFTER_DUE_DAYS * DAY_MS) continue;
    if (due === null && today - dayStart(new Date(noticed)) > STALE_WITHOUT_DUE_DAYS * DAY_MS) continue;

    const lineId = lineForNotice(notice, { lines: input.lines, rules: input.rules, notices: live });
    if (lineId) {
      const since = dayStart(new Date(noticed)) - SETTLE_GRACE_DAYS * DAY_MS;
      const paidAfter = input.payments.some((p) => p.subcategoryId === lineId && +p.date >= since);
      const duePeriod = notice.dueOn ? notice.dueOn.slice(0, 7) : periodKey(new Date(noticed));
      if (paidAfter || input.paidIn(lineId, duePeriod)) continue;
    }
    out.push({ notice, lineId, daysLeft: due === null ? null : Math.round((due - today) / DAY_MS) });
  }

  return out.sort((a, b) => {
    if (a.daysLeft === null) return b.daysLeft === null ? +b.notice.noticedAt - +a.notice.noticedAt : 1;
    if (b.daysLeft === null) return -1;
    return a.daysLeft - b.daysLeft;
  });
}

/** "Due today", "Due in 3 days", "Due 16 Dec", "2 days overdue". */
export function dueLabel(open: Pick<OpenNotice, 'daysLeft' | 'notice'>): string {
  const { daysLeft } = open;
  if (daysLeft === null) return 'No due date given';
  if (daysLeft < 0) return `${-daysLeft} ${daysLeft === -1 ? 'day' : 'days'} overdue`;
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return 'Due tomorrow';
  if (daysLeft <= 7) return `Due in ${daysLeft} days`;
  const [y, m, d] = open.notice.dueOn!.split('-').map(Number);
  return `Due ${new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}
