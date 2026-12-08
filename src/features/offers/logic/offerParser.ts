/**
 * Read a promotion SMS: who is offering, what, until when, for which card.
 *
 * Runs only on messages the transaction classifier REJECTED — an offer quoting
 * "save LKR 2,000" must never become a spend (see smsClassifier), and a real
 * debit must never become an offer. So this module only has to say "is this a
 * promotion, and what does it promise?".
 *
 * Positive evidence, like the classifier: an offer word AND (a discount or an
 * end date). A bank's service notice ("your statement is ready") has neither.
 *
 * Pure: no storage, no store.
 */

import { guessBankId } from '~/shared/data/banks';

export interface ReadOffer {
  /** The shop or brand, when named ("Keells", "Pizza Hut"). */
  merchant: string | null;
  /** "20% off", "Rs. 1,000 off", "Cashback". */
  discount: string | null;
  /** First day it applies, YYYY-MM-DD. */
  validFrom: string | null;
  /** Last day it applies, YYYY-MM-DD. */
  validUntil: string | null;
  /** The bank whose cards it is for (BankBrand id), when named. */
  bankId: string | null;
  /** A promo code to quote, when given. */
  code: string | null;
  /** One readable line — the message's first sentence, footer stripped. */
  headline: string;
}

const OFFER_WORD =
  /\b(?:offers?|discounts?|\d{1,2}\s?%\s?off|cashback|promo(?:tion)?s?|deals?|sale|savings?|save|vouchers?|bonus\s+points|reward\s+points|free|(?:promo|discount|coupon)\s+code)\b|(?:Rs\.?|LKR)\s*[\d,]+\s*off\b/i;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const YEAR = '(?:,?\\s*(\\d{4}|\\d{2}))?';

/** Every date in the text, in order, as {index, iso}. */
function findDates(text: string, today: Date): { index: number; iso: string }[] {
  const out: { index: number; iso: string }[] = [];
  const add = (index: number, day: number, month: number, year: number | null) => {
    if (month < 1 || month > 12 || day < 1 || day > 31) return;
    let y = year ?? today.getFullYear();
    if (y < 100) y += 2000;
    // A yearless date far in the past is next year's ("till 5th Jan" said in December).
    if (year === null) {
      const candidate = new Date(y, month - 1, day);
      if (today.getTime() - candidate.getTime() > 60 * 86_400_000) y += 1;
    }
    out.push({ index, iso: `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` });
  };
  const patterns: [RegExp, (m: RegExpExecArray) => void][] = [
    // 15th Dec 2026 / 15 December
    [new RegExp(`\\b${DAY}\\s*(?:of\\s+)?${MONTH}\\b${YEAR}`, 'gi'), (m) =>
      add(m.index, Number(m[1]), MONTHS[m[2].slice(0, 3).toLowerCase()], m[3] ? Number(m[3]) : null)],
    // Dec 15 / December 15th, 2026
    [new RegExp(`\\b${MONTH}\\s+${DAY}\\b${YEAR}`, 'gi'), (m) =>
      add(m.index, Number(m[2]), MONTHS[m[1].slice(0, 3).toLowerCase()], m[3] ? Number(m[3]) : null)],
    // 2026-12-15
    [/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g, (m) => add(m.index, Number(m[3]), Number(m[2]), Number(m[1]))],
    // 15/12/2026, 15.12.26
    [/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})\b/g, (m) => add(m.index, Number(m[1]), Number(m[2]), Number(m[3]))],
  ];
  for (const [pattern, take] of patterns) {
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text))) take(m);
  }
  return out.sort((a, b) => a.index - b.index);
}

/** "1st - 15th Dec": the first day borrows the second's month. */
const DAY_RANGE = new RegExp(`\\b${DAY}\\s*(?:-|–|to|till|until)\\s*${DAY}\\s*(?:of\\s+)?${MONTH}\\b${YEAR}`, 'i');

const UNTIL = /\b(?:valid\s+)?(?:till|until|upto|up\s+to|ends?|ending|expires?|before|by|last\s+date)\b/i;

function readDates(text: string, today: Date): { from: string | null; until: string | null } {
  const range = text.match(DAY_RANGE);
  if (range) {
    const month = MONTHS[range[3].slice(0, 3).toLowerCase()];
    const dates = findDates(`${range[2]} ${range[3]}${range[4] ? ` ${range[4]}` : ''}`, today);
    const until = dates[0]?.iso ?? null;
    if (until) {
      const from = `${until.slice(0, 4)}-${String(month).padStart(2, '0')}-${String(Number(range[1])).padStart(2, '0')}`;
      return { from, until };
    }
  }
  const dates = findDates(text, today);
  if (dates.length === 0) return { from: null, until: null };
  // The date after an "until" word is the end; else, of two, the later one.
  for (const date of dates) {
    const before = text.slice(Math.max(0, date.index - 25), date.index);
    if (UNTIL.test(before)) {
      const from = dates.find((d) => d.index < date.index)?.iso ?? null;
      return { from, until: date.iso };
    }
  }
  if (dates.length >= 2) return { from: dates[0].iso, until: dates[dates.length - 1].iso };
  // A single date with "on" is a one-day offer; otherwise treat it as the end.
  return { from: null, until: dates[0].iso };
}

const DISCOUNT = [
  /\b(?:up\s+to\s+)?(\d{1,2})\s?%\s?(?:off|discount|savings?|cashback)?/i,
  /\b(?:Rs\.?|LKR)\s*([\d,]+)\s*(?:off|discount|cashback)/i,
  /\b(cashback|buy\s+1\s+get\s+1(?:\s+free)?|BOGO|free\s+delivery|bonus\s+points|double\s+points)\b/i,
];

function readDiscount(text: string): string | null {
  const pct = text.match(DISCOUNT[0]);
  if (pct) return `${/up\s+to/i.test(pct[0]) ? 'Up to ' : ''}${pct[1]}% off`;
  const flat = text.match(DISCOUNT[1]);
  if (flat) return `Rs. ${flat[1]} off`;
  const other = text.match(DISCOUNT[2]);
  if (other) return other[1].replace(/\b\w/, (c) => c.toUpperCase());
  return null;
}

/** Words that follow "at"/"on" but are not a shop. */
const NOT_MERCHANT = /^(?:all|any|selected|participating|your|our|the|a|this|these|every|online|card|cards|purchases?|bills?)$/i;

function readMerchant(text: string): string | null {
  const m =
    text.match(/\b(?:at|@|from|with)\s+([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,3})/) ??
    text.match(/\bon\s+([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,2})/);
  if (!m) return null;
  const words = m[1].split(/\s+/).filter((w) => !NOT_MERCHANT.test(w));
  // Stop at the first word that starts the rest of the sentence.
  const kept: string[] = [];
  for (const word of words) {
    if (/^(?:valid|till|until|with|using|on|for|and|from|to)$/i.test(word)) break;
    kept.push(word.replace(/[.,]+$/, ''));
  }
  const name = kept.join(' ').trim();
  return name.length >= 2 ? name : null;
}

function readCode(text: string): string | null {
  return text.match(/\b(?:promo\s*)?code\s*[:\-]?\s*["“']?([A-Z0-9]{4,15})\b/)?.[1] ?? null;
}

/** Opt-out footers and links — never part of the headline. */
const FOOTER = /\b(?:to\s+opt[\s-]?out|stop\s?ad|unsubscribe|T\s?&\s?C|terms\s+(?:and|&)\s+conditions|call\s+\d|visit\s+\S+|https?:\/\/\S+)/i;

function readHeadline(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const cut = clean.search(FOOTER);
  const body = (cut > 20 ? clean.slice(0, cut) : clean).trim();
  const sentence = body.match(/^.{20,}?[.!](?=\s|$)/)?.[0] ?? body;
  return sentence.length > 110 ? `${sentence.slice(0, 107).trimEnd()}…` : sentence;
}

/**
 * The offer this message makes, or null when it is not one.
 * `today` anchors yearless dates.
 */
export function readOffer(text: string, today: Date = new Date()): ReadOffer | null {
  if (!OFFER_WORD.test(text)) return null;
  const discount = readDiscount(text);
  const { from, until } = readDates(text, today);
  if (!discount && !until) return null;

  let bankId = guessBankId(text);
  // "Cargills Food City" is a supermarket, not Cargills Bank.
  if (bankId === 'cargills' && /food\s*city/i.test(text)) bankId = null;

  return {
    merchant: readMerchant(text),
    discount,
    validFrom: from,
    validUntil: until,
    bankId,
    code: readCode(text),
    headline: readHeadline(text),
  };
}

/** Whole days from `today` to the offer's last day; negative once it ended. */
export function daysLeft(validUntil: string, today: Date = new Date()): number {
  const [y, m, d] = validUntil.split('-').map(Number);
  const end = new Date(y, m - 1, d).getTime();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.round((end - start) / 86_400_000);
}

/** "Ends today", "Ends tomorrow", "4 days left", "Ended". */
export function endsLabel(validUntil: string | null, today: Date = new Date()): string {
  if (!validUntil) return 'No end date';
  const left = daysLeft(validUntil, today);
  if (left < 0) return 'Ended';
  if (left === 0) return 'Ends today';
  if (left === 1) return 'Ends tomorrow';
  if (left <= 14) return `${left} days left`;
  const [y, m, d] = validUntil.split('-').map(Number);
  return `Until ${new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}
