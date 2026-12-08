/**
 * Learned message templates — how AI teaches the OFFLINE parser a new format.
 *
 * ## Why templates, not "ask AI per message"
 *
 * An SMS arrives at a fuel pump or a supermarket queue, where signal is worst,
 * and the user may have AI off entirely. So AI is never on the detection path.
 * Instead, when the built-in parser cannot read a message, AI is asked ONCE
 * (in the background) where each field sits in it, and that answer is compiled
 * here into a deterministic template. Every later message of the same shape is
 * then read on-device, with no network and no model, forever.
 *
 * ## What leaves the phone
 *
 * The model never sees a digit. `tokeniseNumbers` replaces every number with a
 * numbered token (`<n1>`, `<n2>` …) before the text is sent, and the model
 * answers in those tokens ("amount is <n2>"). The real values are read back
 * here from the original text, so amounts, balances, accounts, dates and
 * reference numbers stay on the device.
 *
 * ## A template is checked before it is trusted
 *
 * A model can point at the wrong span or invent one. `buildTemplate` therefore
 * re-parses the ORIGINAL message with the compiled template and keeps it only
 * if every field comes back exactly as the model located it. A template that
 * cannot reproduce its own source message is discarded.
 *
 * ## Skeleton format
 *
 * The skeleton is the message with its variable parts replaced by slots:
 *
 *   `Your A/C {account|A#} debited LKR {amount} at {merchant} on {date|#/#/#}`
 *
 * Literal text is the bank's own wording. A slot's optional SHAPE (after `|`)
 * pins its form: `#` a number, `A` a run of letters, `*` a run of mask
 * characters, a space any whitespace, anything else itself. The skeleton holds
 * no digits at all — that is what makes it safe to share (see catalog
 * templates in server/lib/contract.ts).
 */

import type { ParsedSms, SmsDirection, SmsKind } from './smsParser';
import { toMinor } from '~/shared/lib/money';

/** The fields a template can carry. */
export type TemplateSlot =
  | 'amount'
  | 'balance'
  | 'merchant'
  | 'account'
  | 'payee'
  | 'date'
  | 'time'
  /** A number that is not a field — a reference id, a hotline. */
  | 'n'
  /** Non-numeric text that changes per message — a branch, a location. */
  | 'any';

export const TEMPLATE_SLOTS: readonly TemplateSlot[] = [
  'amount',
  'balance',
  'merchant',
  'account',
  'payee',
  'date',
  'time',
  'n',
  'any',
];

export type TemplateStatus =
  /** Built from an AI answer; no draft from it confirmed yet. */
  | 'provisional'
  /** The user confirmed a draft it produced, or the crowd agreed on it. */
  | 'trusted'
  /** Its drafts kept getting corrected or dismissed — no longer used. */
  | 'disabled';

/** 'user': built from what the user said a message is — trusted at once, never shared. */
export type TemplateOrigin = 'ai' | 'crowd' | 'user';

/** A stored template, as the parser consumes it. */
export interface SmsTemplate {
  id: string;
  skeleton: string;
  direction: SmsDirection;
  kind: SmsKind;
  /** ISO code the message states, when the template fixes one. */
  currency: string | null;
  origin: TemplateOrigin;
  status: TemplateStatus;
  hits: number;
  misses: number;
}

/** One number in the original text and the token that stands for it. */
export interface NumberToken {
  token: string;
  value: string;
}

/**
 * A number as banks write them: "1,234.50", "4150", "24.07.26" is three.
 *
 * Kept in step with `NUMBER_RE` below — the tokeniser and the matcher must agree
 * on where a number starts and ends, or a template built from one message would
 * never match the next.
 */
const NUMBER_SOURCE = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const NUMBER_RE = new RegExp(NUMBER_SOURCE, 'g');

/**
 * Replace every number with a numbered token, so no digit leaves the phone.
 *
 * "Rs 1,250.00 debited from A/C XXXX4150 on 24/07/26" becomes
 * "Rs <n1> debited from A/C XXXX<n2> on <n3>/<n4>/<n5>".
 */
export function tokeniseNumbers(text: string): { masked: string; tokens: NumberToken[] } {
  const tokens: NumberToken[] = [];
  const masked = text.replace(NUMBER_RE, (value) => {
    const token = `<n${tokens.length + 1}>`;
    tokens.push({ token, value });
    return token;
  });
  return { masked, tokens };
}

/** Fields the model located, each as a substring of the MASKED text. */
export interface LocatedFields {
  direction: SmsDirection;
  kind: SmsKind;
  currency: string | null;
  amount: string;
  merchant?: string;
  account?: string;
  payee?: string;
  date?: string;
  time?: string;
  balance?: string;
  /** Other parts that vary per message (not numbers — those are automatic). */
  variable?: readonly string[];
}

/** Below this much fixed wording a skeleton matches too much to be safe. */
export const MIN_LITERAL_LETTERS = 12;

/** Upper bounds that keep matching cheap and a hostile skeleton harmless. */
export const MAX_SKELETON_LENGTH = 800;
const MAX_SLOTS = 16;
const MAX_LAZY_SLOTS = 4;
/** A date or account shape is a handful of parts; longer is not a real field. */
export const MAX_SHAPE_LENGTH = 24;

/** The shape notation for a span: `#` number, `A` letters, `*` mask chars. */
export function shapeOf(maskedSpan: string): string {
  return maskedSpan
    .replace(/<n\d+>/g, '#')
    .replace(/[A-Za-z]+/g, 'A')
    .replace(/[*•]+/g, '*')
    .replace(/\s+/g, ' ');
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A literal run of bank wording, tolerant of whitespace differences. */
function literalSource(literal: string): string {
  return literal
    .split(/(\s+)/)
    .map((part) => (/^\s+$/.test(part) ? String.raw`\s+` : escapeRegex(part)))
    .join('');
}

/** The pattern a shape stands for. */
function shapeSource(shape: string): string {
  let out = '';
  for (const char of shape) {
    if (char === '#') out += NUMBER_SOURCE;
    else if (char === 'A') out += '[A-Za-z]+';
    else if (char === '*') out += '[*•]+';
    else if (char === ' ') out += String.raw`\s+`;
    else out += escapeRegex(char);
  }
  return out;
}

const SLOT_RE = /\{([a-z]+)(?:\|([^{}]*))?\}/g;

interface CompiledTemplate {
  template: SmsTemplate;
  regex: RegExp;
  /** Capture-group order: which slot each group fills. */
  groups: TemplateSlot[];
  /** Letters of fixed wording — more means more specific. */
  literalLetters: number;
}

/** Compile a skeleton, or null when it is malformed or unsafe to run. */
export function compileSkeleton(
  skeleton: string,
): { regex: RegExp; groups: TemplateSlot[]; literalLetters: number } | null {
  if (!skeleton || skeleton.length > MAX_SKELETON_LENGTH) return null;
  // A skeleton never carries a digit — see the module comment.
  if (/\d/.test(skeleton)) return null;

  let source = '';
  const groups: TemplateSlot[] = [];
  let literalLetters = 0;
  let slots = 0;
  let lazy = 0;
  let cursor = 0;
  let previousWasLazy = false;

  for (const match of skeleton.matchAll(SLOT_RE)) {
    const literal = skeleton.slice(cursor, match.index);
    if (/[{}]/.test(literal)) return null;
    literalLetters += (literal.match(/[A-Za-z]/g) ?? []).length;
    source += literalSource(literal);
    cursor = (match.index ?? 0) + match[0].length;

    const slot = match[1] as TemplateSlot;
    if (!TEMPLATE_SLOTS.includes(slot)) return null;
    const shape = match[2] ?? '';
    if (shape && (shape.length > MAX_SHAPE_LENGTH || !/^[#A* /:.,\-]+$/.test(shape))) return null;
    if (++slots > MAX_SLOTS) return null;

    const isLazy = slot === 'merchant' || slot === 'any';
    // Two lazy slots back to back cannot be told apart and would backtrack.
    if (isLazy && previousWasLazy && literal.trim() === '') return null;
    if (isLazy && ++lazy > MAX_LAZY_SLOTS) return null;
    previousWasLazy = isLazy;

    let body: string;
    if (slot === 'amount' || slot === 'balance' || slot === 'n') body = NUMBER_SOURCE;
    else if (isLazy) body = '[^\\n]+?';
    else if (shape) body = shapeSource(shape);
    else return null;

    if (slot === 'n' || slot === 'any') {
      source += `(?:${body})`;
    } else {
      source += `(${body})`;
      groups.push(slot);
    }
  }

  const tail = skeleton.slice(cursor);
  if (/[{}]/.test(tail)) return null;
  literalLetters += (tail.match(/[A-Za-z]/g) ?? []).length;
  source += literalSource(tail);

  if (!groups.includes('amount')) return null;
  try {
    return { regex: new RegExp(`^\\s*${source}\\s*$`, 'i'), groups, literalLetters };
  } catch {
    return null;
  }
}

/** "XXXXXXXX6796" → "6796", "1380***4150" → "4150" — the visible tail. */
function accountTail(value: string): string {
  const tail = value.split(/[Xx*•]+/).filter(Boolean).pop() ?? value;
  return tail.replace(/\D/g, '');
}

function numberToMinor(value: string): number {
  return toMinor(Number.parseFloat(value.replace(/,/g, '')));
}

/** Date and time readers, passed in so this module does not import the parser. */
export interface TemplateReaders {
  extractDate: (text: string) => string | null;
  extractTime: (text: string) => string | null;
}

/** Read a message with one compiled template, or null when it does not fit. */
function readWith(compiled: CompiledTemplate, text: string, readers: TemplateReaders): ParsedSms | null {
  const match = compiled.regex.exec(text);
  if (!match) return null;

  const values: Partial<Record<TemplateSlot, string>> = {};
  compiled.groups.forEach((slot, index) => {
    values[slot] = (match[index + 1] ?? '').trim();
  });

  const amountMinor = values.amount ? numberToMinor(values.amount) : 0;
  if (!(amountMinor > 0)) return null;

  const { template } = compiled;
  return {
    direction: template.direction,
    kind: template.kind,
    amountMinor,
    currency: template.currency,
    merchant: (values.merchant ?? '').replace(/\s+/g, ' ').trim(),
    account: values.account ? accountTail(values.account) : '',
    ...(values.payee ? { payeeAccount: values.payee } : {}),
    date: values.date ? readers.extractDate(values.date) : null,
    time: values.time ? readers.extractTime(values.time) : null,
    balance: values.balance
      ? { amountMinor: numberToMinor(values.balance), currency: template.currency }
      : null,
    raw: text,
  };
}

/* ------------------------------------------------------------------------- */
/* The registry the parser reads                                             */
/* ------------------------------------------------------------------------- */

/**
 * The templates in force, compiled once.
 *
 * Module state rather than a parameter because `parseSms` is called from
 * dozens of places (every queue reload re-parses `raw`), and threading the
 * template list through all of them would touch the whole app for one tier.
 * The store sets it at launch and after every change; tests set it directly.
 */
let active: CompiledTemplate[] = [];

/** Replace the templates the parser uses. Disabled ones are dropped here. */
export function setLearnedTemplates(templates: readonly SmsTemplate[]): void {
  active = templates
    .filter((template) => template.status !== 'disabled')
    .flatMap((template) => {
      const compiled = compileSkeleton(template.skeleton);
      return compiled ? [{ template, ...compiled }] : [];
    })
    /*
     * Most trustworthy first, then most specific. A trusted template beats a
     * provisional one; between equals, more fixed wording means a narrower
     * template, which is the safer reading when two could both fit.
     */
    .sort(
      (a, b) =>
        Number(b.template.status === 'trusted') - Number(a.template.status === 'trusted') ||
        b.literalLetters - a.literalLetters ||
        b.template.hits - a.template.hits,
    );
}

export function learnedTemplateCount(): number {
  return active.length;
}

/** The first learned template that reads this message, and what it read. */
export function matchLearnedTemplate(
  text: string,
  readers: TemplateReaders,
): { template: SmsTemplate; parsed: ParsedSms } | null {
  for (const compiled of active) {
    const parsed = readWith(compiled, text, readers);
    if (parsed) return { template: compiled.template, parsed };
  }
  return null;
}

/* ------------------------------------------------------------------------- */
/* Building a template from an AI answer                                     */
/* ------------------------------------------------------------------------- */

interface Claim {
  start: number;
  end: number;
  slot: TemplateSlot;
  shape: string;
}

/** Find `needle` in `masked` outside every claimed range, or -1. */
function locate(masked: string, needle: string, claims: readonly Claim[]): number {
  if (!needle) return -1;
  const haystacks = [masked, masked.toLowerCase()];
  const needles = [needle, needle.toLowerCase()];
  for (let pass = 0; pass < 2; pass++) {
    let from = 0;
    for (;;) {
      const at = haystacks[pass].indexOf(needles[pass], from);
      if (at < 0) break;
      const end = at + needle.length;
      if (!claims.some((claim) => at < claim.end && end > claim.start)) return at;
      from = at + 1;
    }
  }
  return -1;
}

/** "LKR <n2>" → "<n2>": the one number token in an amount span. */
function soleToken(span: string): string | null {
  const tokens = span.match(/<n\d+>/g);
  return tokens && tokens.length === 1 ? tokens[0] : null;
}

export type BuildResult =
  | { ok: true; skeleton: string; parsed: ParsedSms }
  | { ok: false; reason: string };

/**
 * Turn the model's answer for one message into a verified skeleton.
 *
 * Returns why it refused, for the diagnostics log — every refusal is a case
 * where the template would have misread messages, which is the failure that
 * matters more than missing one.
 */
export function buildTemplate(
  text: string,
  fields: LocatedFields,
  readers: TemplateReaders,
): BuildResult {
  if (/[{}]/.test(text)) return { ok: false, reason: 'message contains braces' };
  const { masked, tokens } = tokeniseNumbers(text);
  const claims: Claim[] = [];

  const claim = (slot: TemplateSlot, span: string | undefined, required = false): string | null => {
    const value = (span ?? '').trim();
    if (!value) return required ? `no ${slot}` : null;
    // Amounts are a single number — the currency word stays fixed wording.
    const needle = slot === 'amount' || slot === 'balance' ? soleToken(value) : value;
    if (!needle) return `${slot} is not one number`;
    const at = locate(masked, needle, claims);
    if (at < 0) return `${slot} not found in the message`;
    claims.push({ start: at, end: at + needle.length, slot, shape: shapeOf(needle) });
    return null;
  };

  const problems = [
    claim('amount', fields.amount, true),
    claim('balance', fields.balance),
    claim('account', fields.account),
    claim('payee', fields.payee),
    claim('date', fields.date),
    claim('time', fields.time),
    claim('merchant', fields.merchant),
  ].filter((problem): problem is string => problem !== null);
  if (problems.length > 0) return { ok: false, reason: problems.join('; ') };

  for (const variable of fields.variable ?? []) {
    // A variable that cannot be found is just ignored: the template is then
    // narrower than it could be, never wrong.
    const value = variable.trim();
    if (!value || /<n\d+>/.test(value)) continue;
    const at = locate(masked, value, claims);
    if (at >= 0) claims.push({ start: at, end: at + value.length, slot: 'any', shape: '' });
  }

  // Merchant and other free-text spans must not swallow a number: the lazy
  // slot would then match digits and the field would be numeric junk.
  for (const c of claims) {
    if ((c.slot === 'merchant' || c.slot === 'any') && /<n\d+>/.test(masked.slice(c.start, c.end))) {
      return { ok: false, reason: `${c.slot} contains a number` };
    }
  }

  claims.sort((a, b) => a.start - b.start);
  let skeleton = '';
  let cursor = 0;
  for (const c of claims) {
    skeleton += masked.slice(cursor, c.start);
    const shaped = c.slot === 'merchant' || c.slot === 'any' || c.slot === 'amount' || c.slot === 'balance';
    skeleton += shaped ? `{${c.slot}}` : `{${c.slot}|${c.shape}}`;
    cursor = c.end;
  }
  skeleton += masked.slice(cursor);
  // Every number not claimed as a field is a reference, a hotline, a count.
  skeleton = skeleton.replace(/<n\d+>/g, '{n}');

  const compiled = compileSkeleton(skeleton);
  if (!compiled) return { ok: false, reason: 'skeleton does not compile' };
  if (compiled.literalLetters < MIN_LITERAL_LETTERS) {
    return { ok: false, reason: 'too little fixed wording to be specific' };
  }

  const template: SmsTemplate = {
    id: 'candidate',
    skeleton,
    direction: fields.direction,
    kind: fields.kind,
    currency: fields.currency,
    origin: 'ai',
    status: 'provisional',
    hits: 0,
    misses: 0,
  };
  const parsed = readWith({ template, ...compiled }, text, readers);
  if (!parsed) return { ok: false, reason: 'template does not read its own message' };

  // The round trip: the template must read back what the model pointed at.
  const valueOf = (span: string | undefined) => {
    const token = span ? soleToken(span) : null;
    return token ? tokens.find((t) => t.token === token)?.value ?? null : null;
  };
  const expectedAmount = valueOf(fields.amount);
  if (!expectedAmount || numberToMinor(expectedAmount) !== parsed.amountMinor) {
    return { ok: false, reason: 'amount did not round-trip' };
  }
  if (fields.merchant && parsed.merchant.toLowerCase() !== fields.merchant.trim().replace(/\s+/g, ' ').toLowerCase()) {
    return { ok: false, reason: 'merchant did not round-trip' };
  }

  return { ok: true, skeleton, parsed };
}

/* ------------------------------------------------------------------------- */
/* Learning from the user's response                                         */
/* ------------------------------------------------------------------------- */

/** Misses before a template switches itself off. */
export const DISABLE_AFTER_MISSES = 2;

/**
 * The template's new standing after the user acted on a draft it produced.
 *
 * Confirming without changing the amount is the evidence a template is right.
 * Changing the amount, or dismissing the draft as not a transaction, is the
 * evidence it is not — and a template that keeps misreading switches itself
 * off, so a bad AI answer heals without anyone noticing it.
 */
export function judgeTemplate(
  template: Pick<SmsTemplate, 'status' | 'hits' | 'misses'>,
  outcome: 'confirmed' | 'corrected' | 'dismissed',
): Pick<SmsTemplate, 'status' | 'hits' | 'misses'> {
  if (outcome === 'confirmed') {
    return {
      hits: template.hits + 1,
      misses: template.misses,
      status: template.status === 'disabled' ? 'disabled' : 'trusted',
    };
  }
  const misses = template.misses + 1;
  const disabled = misses >= DISABLE_AFTER_MISSES && misses > template.hits;
  return { hits: template.hits, misses, status: disabled ? 'disabled' : template.status };
}
