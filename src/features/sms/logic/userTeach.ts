/**
 * Teaching Smart Detect a message format from what the USER says it is.
 *
 * When neither the built-in parser nor AI can read a message, the user can:
 * they tap which figure is the amount and which date matters, and say what
 * kind of message it is. That answer is turned into exactly the field
 * positions an AI answer would give (`LocatedFields`), and compiled by the
 * same `buildTemplate` — which keeps it only if it re-reads its own message.
 * So the next message of that shape is read offline, with no AI at all.
 *
 * Choices are offered, never typed: the user picks among the figures and
 * dates the message actually contains, so an answer always points at a real
 * span and there is nothing to mistype.
 */

import { billAccountOf, extractDate, type SmsDirection, type SmsKind } from './smsParser';
import type { LocatedFields } from './smsTemplates';

/** Same number shape as `tokeniseNumbers` — the two must agree on boundaries. */
const NUMBER_RE = /\d+(?:,\d{3})*(?:\.\d+)?/g;

interface NumberAt {
  index: number;
  start: number;
  end: number;
  text: string;
}

function numbersIn(text: string): NumberAt[] {
  return [...text.matchAll(NUMBER_RE)].map((m, index) => ({
    index,
    start: m.index!,
    end: m.index! + m[0].length,
    text: m[0],
  }));
}

/** A figure in the message the user can say is the amount. */
export interface AmountChoice {
  /** Position among the message's numbers — `<n{index+1}>` once tokenised. */
  index: number;
  /** As the message prints it, with its currency word: "Rs. 9,583.81". */
  label: string;
  amountMinor: number;
}

const CURRENCY_BEFORE = /(?:Rs\.?|LKR|USD|EUR|GBP|AUD|\$)\s*$/i;

/**
 * The money figures in a message — numbers with a currency word in front, or
 * written as money ("1,234.50"). Account numbers, dates and phone numbers are
 * left out so the choice is short and obvious.
 */
export function amountChoices(text: string): AmountChoice[] {
  const out: AmountChoice[] = [];
  for (const n of numbersIn(text)) {
    const before = text.slice(Math.max(0, n.start - 6), n.start);
    const currency = before.match(CURRENCY_BEFORE);
    const moneyShaped = /^\d{1,3}(?:,\d{3})+(?:\.\d{2})?$|^\d+\.\d{2}$/.test(n.text);
    if (!currency && !moneyShaped) continue;
    // The ".07" of a date like 22.07.26 is not money.
    if (/[./-]\d/.test(text.slice(n.end, n.end + 2)) || /\d[./-]$/.test(text.slice(Math.max(0, n.start - 2), n.start))) continue;
    const minor = Math.round(Number(n.text.replace(/,/g, '')) * 100);
    if (!(minor > 0)) continue;
    out.push({ index: n.index, label: `${currency ? currency[0].trim() + ' ' : ''}${n.text}`, amountMinor: minor });
  }
  return out;
}

/** A date in the message the user can say is THE date (due date / when it happened). */
export interface DateChoice {
  start: number;
  end: number;
  /** As printed: "2026-12-16". */
  label: string;
  iso: string;
}

const DATE_SHAPES = [
  /\b\d{4}-\d{1,2}-\d{1,2}\b/g,
  /\b\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})\b/g,
  /\b\d{1,2}(?:st|nd|rd|th)?[\s-]+[A-Za-z]{3,9}[\s,-]+\d{2,4}\b/g,
];

export function dateChoices(text: string): DateChoice[] {
  const out: DateChoice[] = [];
  for (const shape of DATE_SHAPES) {
    for (const m of text.matchAll(shape)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (out.some((d) => start < d.end && end > d.start)) continue;
      const iso = extractDate(m[0].replace(/(\d)(?:st|nd|rd|th)\b/, '$1').replace(/-/g, (dash, at, all) => (/[A-Za-z]/.test(all) ? ' ' : dash)));
      if (iso) out.push({ start, end, label: m[0], iso });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** `text.slice(start, end)` as it reads once numbers are tokenised. */
function maskedSpan(text: string, start: number, end: number): string | null {
  const inside = numbersIn(text).filter((n) => n.start < end && n.end > start);
  // A span must not cut a number in half — the template could never match it.
  if (inside.some((n) => n.start < start || n.end > end)) return null;
  let out = '';
  let cursor = start;
  for (const n of inside) {
    out += text.slice(cursor, n.start) + `<n${n.index + 1}>`;
    cursor = n.end;
  }
  return out + text.slice(cursor, end);
}

const MONTH_WORD =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;

export type UserAnswer =
  | { what: 'bill'; amountIndex: number; date: DateChoice | null }
  | { what: 'moved'; direction: Extract<SmsDirection, 'debit' | 'credit'>; amountIndex: number; date: DateChoice | null };

/** The answer as the field positions `buildTemplate` takes. */
export function fieldsFromAnswer(text: string, answer: UserAnswer): LocatedFields | null {
  const date = answer.date ? maskedSpan(text, answer.date.start, answer.date.end) : null;
  if (answer.date && !date) return null;
  const amount = numbersIn(text)[answer.amountIndex];
  if (!amount) return null;
  const currency = /\bLKR\b|\bRs\b/i.test(text) ? 'LKR' : /\bUSD\b|\$/.test(text) ? 'USD' : null;
  /*
   * Words that change every month must not be fixed wording, or a template
   * taught on November's reminder would never match December's ("for the
   * month of NOV 2026"). Month names become free slots.
   */
  const months = [...new Set([...text.matchAll(MONTH_WORD)].map((m) => m[0]))];
  // "A/C No: 4818257605" — the account, so the notice links to its bill line.
  const acct = billAccountOf(text);
  const account = acct ? maskedSpan(text, acct.start, acct.end) : null;
  const kind: SmsKind = answer.what === 'bill' ? 'utility' : 'other';
  return {
    direction: answer.what === 'bill' ? 'bill' : answer.direction,
    kind,
    currency,
    amount: `<n${answer.amountIndex + 1}>`,
    ...(date ? { date } : {}),
    ...(account ? { account } : {}),
    ...(months.length > 0 ? { variable: months } : {}),
  };
}
