/**
 * AI as Smart Detect's TEACHER — never its runtime.
 *
 * Detection runs offline, deterministic, on every message (see smsReconcile.ts).
 * This module decides what is worth asking AI about, what to send, and how to
 * turn the answer into LOCAL knowledge the offline engine already reads:
 *
 *   1. MERCHANT lessons — a purchase from a shop nothing recognised (no rule,
 *      no keyword, no crowd entry) is asked about by NAME ONLY. The answer
 *      becomes a hint-only rule (`source: 'ai'`), so the next message from
 *      that shop arrives already knowing what kind of thing it is.
 *   2. FORMAT lessons — a message that claims money moved but that the parser
 *      cannot read is sent with every number replaced by a token, and the
 *      answer is compiled into a verified template (smsTemplates.ts).
 *
 * Pure: candidates in, prompts and validated answers out. The service in
 * features/sms/services/aiTeacher.ts makes the call and stores the result.
 *
 * ## Trust order, which this module must never upset
 *
 *   the user's own choice  >  the crowd  >  AI  >  shipped keywords
 *
 * An AI hint is inserted only where NO rule exists, is never uploaded as a
 * vote, may be corrected by the catalog, and gives way to the first line the
 * user files that merchant under.
 */

import { HINT_META, type CategoryHint } from './smsCategoryHints';
import { isGenericTypeLabel, matchMerchant, merchantKey, type MerchantRule } from './merchantRules';
import type { ParsedSms, SmsDirection, SmsKind } from './smsParser';
import { tokeniseNumbers, type LocatedFields } from './smsTemplates';

export const AI_HINTS = Object.keys(HINT_META) as CategoryHint[];

/* ------------------------------------------------------------------------- */
/* Merchant lessons                                                          */
/* ------------------------------------------------------------------------- */

/** Merchants asked per call — one short list, one cheap request. */
export const MERCHANTS_PER_LESSON = 25;

/** Below this the model is guessing, and a guess is worse than "unknown". */
export const MIN_MERCHANT_CONFIDENCE = 0.7;

/**
 * Kinds whose "merchant" names a PERSON or a mechanism, not a shop. A transfer's
 * payee is somebody's name — not something AI can classify, and not something
 * to send anywhere.
 */
const PERSONAL_KINDS: ReadonlySet<SmsKind> = new Set([
  'transfer_in',
  'transfer_out',
  'loan_payment',
  'reversal',
  'bank_charge',
]);

export interface DraftLike {
  parsed: Pick<ParsedSms, 'merchant' | 'kind' | 'direction'>;
  hint: CategoryHint | null;
}

/**
 * Merchants worth one AI question: named, a shop (not a person), and unknown
 * to every offline tier. Each key is asked at most once per device (`asked`).
 */
export function merchantLessonCandidates(
  drafts: readonly DraftLike[],
  rules: readonly MerchantRule[],
  asked: ReadonlySet<string>,
): { key: string; name: string }[] {
  const out = new Map<string, string>();
  for (const draft of drafts) {
    if (draft.hint) continue;
    const { merchant, kind, direction } = draft.parsed;
    if (direction === 'credit' || PERSONAL_KINDS.has(kind)) continue;
    const name = merchant.replace(/\s+/g, ' ').trim();
    const key = merchantKey(name);
    if (key.length < 3 || asked.has(key) || out.has(key)) continue;
    if (isGenericTypeLabel(name)) continue;
    // Any rule at all — learned, seed, crowd, AI — already answers it.
    if (matchMerchant(name, rules).rule) continue;
    // Numbers in a shop name are terminal ids and branch codes; drop them.
    out.set(key, name.replace(/\d+/g, '').replace(/\s+/g, ' ').trim());
    if (out.size >= MERCHANTS_PER_LESSON) break;
  }
  return [...out].filter(([, name]) => name.length >= 3).map(([key, name]) => ({ key, name }));
}

export const MERCHANT_SCHEMA = {
  type: 'object',
  properties: {
    merchants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          hint: { type: 'string', enum: [...AI_HINTS, 'unknown'] },
          confidence: { type: 'number' },
        },
        required: ['index', 'hint', 'confidence'],
      },
    },
  },
  required: ['merchants'],
} as const;

export const MERCHANT_INSTRUCTION = [
  'You classify merchant names from Sri Lankan bank card-transaction alerts.',
  'Each name is the text a bank printed for a card purchase: often abbreviated, letter-spaced or cut short, sometimes with a town appended.',
  `For each one, pick the single best category from: ${AI_HINTS.join(', ')}.`,
  'Use what the business is known to sell in Sri Lanka (Keells and Cargills are groceries, Ceypetco/LIOC filling stations are fuel, Dialog/Mobitel are telecom, Nawaloka is health).',
  'Answer "unknown" whenever you are not sure — a wrong category is worse than none. Confidence is 0 to 1.',
  'Return one entry per name, using its index.',
].join('\n');

export function merchantPrompt(names: readonly string[]): string {
  return names.map((name, index) => `${index}: ${name}`).join('\n');
}

/** The hints worth keeping from a merchant answer, keyed for storage. */
export function readMerchantAnswer(
  data: unknown,
  asked: readonly { key: string }[],
): { pattern: string; hint: CategoryHint }[] {
  const rows = (data as { merchants?: unknown })?.merchants;
  if (!Array.isArray(rows)) return [];
  const out: { pattern: string; hint: CategoryHint }[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    const { index, hint, confidence } = (row ?? {}) as { index?: unknown; hint?: unknown; confidence?: unknown };
    if (typeof index !== 'number' || !Number.isInteger(index) || seen.has(index)) continue;
    const target = asked[index];
    if (!target) continue;
    if (typeof hint !== 'string' || !AI_HINTS.includes(hint as CategoryHint)) continue;
    if (typeof confidence !== 'number' || confidence < MIN_MERCHANT_CONFIDENCE) continue;
    seen.add(index);
    out.push({ pattern: target.key, hint: hint as CategoryHint });
  }
  return out;
}

/* ------------------------------------------------------------------------- */
/* Format lessons                                                            */
/* ------------------------------------------------------------------------- */

/** Messages per call. Small, so one confusing message cannot spoil a batch. */
export const MESSAGES_PER_LESSON = 5;

const DIRECTIONS: readonly SmsDirection[] = ['debit', 'credit', 'bill'];
const KINDS: readonly SmsKind[] = [
  'purchase',
  'atm',
  'transfer_out',
  'transfer_in',
  'loan_payment',
  'utility',
  'reversal',
  'bank_charge',
  'bill_payment',
  'other',
];

export const FORMAT_SCHEMA = {
  type: 'object',
  properties: {
    messages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          isTransaction: { type: 'boolean' },
          direction: { type: 'string', enum: [...DIRECTIONS] },
          kind: { type: 'string', enum: [...KINDS] },
          currency: { type: 'string' },
          amount: { type: 'string' },
          merchant: { type: 'string' },
          account: { type: 'string' },
          payee: { type: 'string' },
          date: { type: 'string' },
          time: { type: 'string' },
          balance: { type: 'string' },
          variable: { type: 'array', items: { type: 'string' } },
        },
        required: ['index', 'isTransaction'],
      },
    },
  },
  required: ['messages'],
} as const;

export const FORMAT_INSTRUCTION = [
  'You read Sri Lankan bank and utility SMS alerts so a phone app can learn the format.',
  'Every number in each message has been replaced by a token like <n1>, <n2>. You never see digits; answer with the tokens.',
  'For each message say whether it reports money that actually moved, or a bill the customer owes (a bill issued, or a PAYMENT REMINDER stating an amount owed and a date to pay by). Promotions, OTPs, offers, balance-only messages and reminders with no amount are NOT.',
  'For one, give: direction (debit = money left the account, credit = money arrived, bill = a bill or payment reminder — money owed, not yet paid), kind (utility for a bill or payment reminder), the ISO currency code it states (LKR when it writes Rs.), and copy EXACTLY from the message:',
  '  amount — the token of the amount that moved (e.g. "<n2>"), never the balance;',
  '  merchant — the shop or payee text, exactly as written, without the words around it; empty if none;',
  '  account — the account or card text of the customer (e.g. "XXXX<n1>"); payee — the account money was sent TO, if any;',
  '  date, time, balance — the exact text spans, if present; for a bill or reminder, date is the date to PAY BY;',
  '  for a bill or reminder, amount is the amount OWED — never a late fee, interest or penalty it also mentions;',
  '  variable — any other words that would change from one message to the next (a branch, a location, a month name). Not numbers.',
  'Every span must be copied character for character from the message. Leave a field empty rather than guess.',
].join('\n');

export function formatPrompt(texts: readonly string[]): string {
  return texts.map((text, index) => `[${index}]\n${tokeniseNumbers(text).masked}`).join('\n\n');
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Each message's located fields, or null when the model said it is not one. */
export function readFormatAnswer(data: unknown, count: number): (LocatedFields | null)[] {
  const out: (LocatedFields | null)[] = Array.from({ length: count }, () => null);
  const rows = (data as { messages?: unknown })?.messages;
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    const r = (row ?? {}) as Record<string, unknown>;
    const index = r.index;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count) continue;
    if (r.isTransaction !== true) continue;
    const direction = r.direction as SmsDirection;
    const kind = r.kind as SmsKind;
    if (!DIRECTIONS.includes(direction) || !KINDS.includes(kind)) continue;
    const currency = str(r.currency).toUpperCase();
    out[index] = {
      direction,
      kind,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : null,
      amount: str(r.amount),
      merchant: str(r.merchant) || undefined,
      account: str(r.account) || undefined,
      payee: str(r.payee) || undefined,
      date: str(r.date) || undefined,
      time: str(r.time) || undefined,
      balance: str(r.balance) || undefined,
      variable: Array.isArray(r.variable) ? r.variable.filter((v): v is string => typeof v === 'string') : [],
    };
  }
  return out;
}

/* ------------------------------------------------------------------------- */
/* Remembering what was asked                                                */
/* ------------------------------------------------------------------------- */

/** How many asked keys are remembered — old ones roll off. */
export const ASKED_MEMORY = 600;

export function readAsked(json: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberAsked(previous: readonly string[], added: readonly string[]): string {
  return JSON.stringify([...new Set([...previous, ...added])].slice(-ASKED_MEMORY));
}

/* ------------------------------------------------------------------------- */
/* How well it is working                                                    */
/* ------------------------------------------------------------------------- */

/** Counters shown in Settings, so "is AI actually helping?" has an answer. */
export interface TeacherStats {
  merchantsTaught: number;
  formatsTaught: number;
  formatsRefused: number;
  /** User filed an AI-hinted merchant on a line matching the hint. */
  hintAgreed: number;
  /** …or on a line that did not. */
  hintOverruled: number;
  templateHits: number;
  templateMisses: number;
  lastRunAt: number | null;
}

export const EMPTY_STATS: TeacherStats = {
  merchantsTaught: 0,
  formatsTaught: 0,
  formatsRefused: 0,
  hintAgreed: 0,
  hintOverruled: 0,
  templateHits: 0,
  templateMisses: 0,
  lastRunAt: null,
};

export function readStats(json: string | null): TeacherStats {
  try {
    const parsed = JSON.parse(json ?? '{}') as Partial<TeacherStats>;
    return { ...EMPTY_STATS, ...parsed };
  } catch {
    return { ...EMPTY_STATS };
  }
}

export function bumpStats(stats: TeacherStats, patch: Partial<Record<keyof TeacherStats, number>>): TeacherStats {
  const next = { ...stats };
  for (const [key, by] of Object.entries(patch) as [keyof TeacherStats, number][]) {
    if (key === 'lastRunAt') next.lastRunAt = by;
    else next[key] = (next[key] as number) + by;
  }
  return next;
}
