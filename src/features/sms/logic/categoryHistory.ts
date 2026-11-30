/**
 * Learn from what the user already filed: every confirmed message, and the line
 * they chose for it, is evidence for the next one.
 *
 * ## Why this exists alongside merchant rules
 *
 * A merchant rule is one fact — "KEELLS → Groceries" — keyed on an exact
 * merchant name. It knows nothing about money moving the other way, nothing
 * about amounts, and nothing at all about a message whose "merchant" is the
 * bank's own boilerplate. So the app kept making mistakes a person who had
 * watched the user file a hundred messages never would: a +15,000 arriving from
 * the user's own other account was offered as ATM cash, when every previous
 * +15,000 had gone on the same transfer line.
 *
 * This reads the whole confirmed history as examples and scores each line on
 * the same things a person would weigh:
 *
 *   - which way the money moved — a credit is only ever compared with credits;
 *   - the merchant's words, weighted so a rare word ("NAWALOKA") counts for
 *     far more than a common one ("PVT", "LTD");
 *   - the amount against what that line usually takes, so a 15,000 does not
 *     land on a line that only ever saw 300s;
 *   - the account the message was about, and the kind of transaction.
 *
 * It is derived, not stored: rebuilt from `sms_inbox` + the transactions each
 * confirmation wrote, so it needs no table of its own, travels in every backup
 * for free, and gets smarter with every confirm without any extra write.
 *
 * Pure: the store hands it the rows and a parser.
 */

import { isGenericTypeLabel } from './merchantRules';
import type { ParsedSms } from './smsParser';

/** One confirmed message, reduced to what scoring compares. */
interface Example {
  credit: boolean;
  kind: string;
  tokens: readonly string[];
  amountMinor: number;
  account: string;
  subcategoryId: string;
}

export interface CategoryHistory {
  examples: readonly Example[];
  /** Per line: how many examples, and the amounts they carried. */
  lines: ReadonlyMap<string, { count: number; credit: number; amounts: readonly number[] }>;
  /** In how many examples each token appears — the IDF denominator. */
  tokenFrequency: ReadonlyMap<string, number>;
}

/** A line's score from history, with what produced it. */
export interface HistoryVote {
  subcategoryId: string;
  score: number;
  reasons: string[];
}

export const EMPTY_HISTORY: CategoryHistory = {
  examples: [],
  lines: new Map(),
  tokenFrequency: new Map(),
};

/**
 * Words that appear in a merchant field without saying who was paid — the
 * bank's own wording and company suffixes. Kept out so two unrelated "PVT LTD"
 * merchants are not mistaken for the same payee.
 */
const NOISE = new Set([
  'the', 'and', 'for', 'from', 'with', 'via', 'ref', 'reason',
  'pvt', 'ltd', 'plc', 'inc', 'llc', 'company', 'co',
  'lkr', 'usd', 'rs', 'bank', 'branch', 'colombo',
  'transfer', 'transfers', 'payment', 'payments', 'deposit', 'withdrawal', 'credit', 'debit',
  'transaction', 'txn', 'pos', 'atm', 'cefts', 'slips', 'inward', 'outward', 'online', 'mobile',
  'internet', 'banking', 'fund', 'funds', 'own', 'account', 'acc', 'sms', 'alert',
]);

/** The merchant's identifying words: lower-case, letters only, no noise. */
export function merchantTokens(merchant: string): string[] {
  if (!merchant || isGenericTypeLabel(merchant)) return [];
  const words = merchant
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !NOISE.has(word));
  return [...new Set(words)];
}

/** The account's visible digits, or '' when too few to identify one. */
function accountTail(account: string): string {
  const digits = (account ?? '').replace(/\D/g, '');
  return digits.length >= 3 ? digits.slice(-4) : '';
}

function exampleFrom(parsed: ParsedSms, subcategoryId: string): Example {
  return {
    credit: parsed.direction === 'credit',
    kind: parsed.kind,
    tokens: merchantTokens(parsed.merchant),
    amountMinor: parsed.amountMinor,
    account: accountTail(parsed.account),
    subcategoryId,
  };
}

/**
 * Build the model from confirmed messages.
 *
 * Rows whose line is unknown or no longer exists are skipped — a deleted line
 * cannot be suggested, and its examples would only skew the frequencies.
 */
export function buildCategoryHistory(
  rows: readonly { raw: string; subcategoryId: string | null }[],
  parse: (raw: string) => ParsedSms | null,
  liveLineIds?: ReadonlySet<string>,
): CategoryHistory {
  const examples: Example[] = [];
  for (const row of rows) {
    if (!row.subcategoryId) continue;
    if (liveLineIds && !liveLineIds.has(row.subcategoryId)) continue;
    const parsed = parse(row.raw);
    if (!parsed || parsed.amountMinor <= 0) continue;
    examples.push(exampleFrom(parsed, row.subcategoryId));
  }
  return indexExamples(examples);
}

function indexExamples(examples: Example[]): CategoryHistory {
  const lines = new Map<string, { count: number; credit: number; amounts: number[] }>();
  const tokenFrequency = new Map<string, number>();
  for (const example of examples) {
    const entry = lines.get(example.subcategoryId) ?? { count: 0, credit: 0, amounts: [] };
    entry.count += 1;
    if (example.credit) entry.credit += 1;
    entry.amounts.push(example.amountMinor);
    lines.set(example.subcategoryId, entry);
    for (const token of example.tokens) tokenFrequency.set(token, (tokenFrequency.get(token) ?? 0) + 1);
  }
  return { examples, lines, tokenFrequency };
}

/** How much a token says: rare words a lot, ubiquitous words little. */
function idf(history: CategoryHistory, token: string): number {
  const seen = history.tokenFrequency.get(token) ?? 0;
  return Math.log(1 + (history.examples.length + 1) / (seen + 1));
}

/**
 * Weighted overlap of two token sets, 0–1.
 *
 * Measured against the SMALLER set, so "KEELLS" matches "KEELLS SUPER
 * NUGEGODA" fully — banks truncate and decorate merchant names inconsistently,
 * and the shorter form is usually the one that identifies the payee.
 */
function tokenSimilarity(history: CategoryHistory, a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const token of a) if (setB.has(token)) shared += idf(history, token);
  if (shared === 0) return 0;
  const weight = (tokens: readonly string[]) => tokens.reduce((sum, t) => sum + idf(history, t), 0);
  return Math.min(1, shared / Math.min(weight(a), weight(b)));
}

/**
 * How well an amount fits a line, from the amounts it has taken before.
 *
 * Two readings, the better one wins: closeness to the NEAREST past amount (a
 * fixed 15,000 top-up repeats exactly), and lying inside the line's usual
 * range once it has seen enough to have one (groceries vary, but not from
 * 300 to 300,000).
 */
export function amountFit(amountMinor: number, amounts: readonly number[]): number {
  if (amountMinor <= 0 || amounts.length === 0) return 0;

  let nearest = 0;
  for (const past of amounts) {
    const ratio = Math.min(past, amountMinor) / Math.max(past, amountMinor);
    if (ratio > nearest) nearest = ratio;
  }
  const exact = nearest >= 0.995 ? 1 : nearest >= 0.9 ? 0.7 : nearest >= 0.75 ? 0.4 : nearest >= 0.5 ? 0.15 : 0;

  let range = 0;
  if (amounts.length >= 3) {
    const low = Math.min(...amounts);
    const high = Math.max(...amounts);
    if (amountMinor >= low * 0.8 && amountMinor <= high * 1.25) range = 0.5;
  }
  return Math.max(exact, range);
}

/**
 * Score every line the history knows, for one message. Best first; lines with
 * no evidence are absent.
 *
 * The weights say what matters most. A merchant the user has filed before is
 * the strongest evidence there is; when the message names nobody (a bare
 * "CEFTS Inward Transfer"), the amount, the account and the kind carry it —
 * but that reading is capped, because amount alone is how a scorer starts
 * guessing confidently and wrongly.
 */
export function historyVotes(
  parsed: Pick<ParsedSms, 'direction' | 'kind' | 'merchant' | 'amountMinor' | 'account'>,
  history: CategoryHistory,
): HistoryVote[] {
  if (history.examples.length === 0) return [];

  const probe = exampleFrom(parsed as ParsedSms, '');
  const byLine = new Map<string, Example[]>();
  for (const example of history.examples) {
    // Money moving the other way is not evidence: a credit is never a spend.
    if (example.credit !== probe.credit) continue;
    const list = byLine.get(example.subcategoryId);
    if (list) list.push(example);
    else byLine.set(example.subcategoryId, [example]);
  }

  const votes: HistoryVote[] = [];
  for (const [subcategoryId, examples] of byLine) {
    const amounts = examples.map((e) => e.amountMinor);
    const merchant = examples.reduce((best, e) => Math.max(best, tokenSimilarity(history, probe.tokens, e.tokens)), 0);
    const amount = amountFit(probe.amountMinor, amounts);
    const sameAccount = probe.account
      ? examples.filter((e) => e.account === probe.account).length / examples.length
      : 0;
    const sameKind = examples.filter((e) => e.kind === probe.kind).length / examples.length;
    /*
     * How much to trust this line's examples at all: one confirmation is a
     * hint, five are a habit.
     */
    const support = 1 - 1 / (examples.length + 1);

    let score: number;
    const reasons: string[] = [];
    if (merchant > 0) {
      score = (0.6 * merchant + 0.2 * amount + 0.1 * sameAccount + 0.1 * sameKind) * (0.6 + 0.4 * support);
      reasons.push('same merchant as before');
    } else if (probe.tokens.length === 0) {
      /*
       * A payee-less message ("CEFTS Outward Transfer"): only the shape of the
       * money can speak, and only an EXACT past amount says anything. The
       * user's bare transfers went to nine different lines; 10,000 sitting
       * "near" two 11,000s to Samadhi was offered as a likely Samadhi payment
       * when it was rent for the Kelaniya house. 35,000 → Rent still holds.
       */
      const exact = amounts.some((past) => Math.abs(past - probe.amountMinor) <= Math.max(1, past * 0.005));
      score = exact ? Math.min(0.7, (0.55 + 0.25 * sameAccount + 0.2 * sameKind) * support) : 0;
    } else {
      /*
       * The message names a merchant this line has never seen. The amount
       * fitting is weak evidence here — a new shop at a familiar price says
       * little — so it is heavily discounted.
       */
      score = 0.25 * amount * sameKind * support;
    }
    if (amount >= 0.7) reasons.push('usual amount for this line');
    if (sameAccount >= 0.5) reasons.push('same account');
    if (score > 0.02) votes.push({ subcategoryId, score: Math.min(1, score), reasons });
  }

  votes.sort((a, b) => b.score - a.score);
  /*
   * Two lines that took the same bare amount before (10,000 to Eating out AND
   * to Kelaniya home): the history cannot say which, so it says nothing.
   */
  if (probe.tokens.length === 0 && votes.length > 1 && votes[0].score - votes[1].score < 0.05) return [];
  return votes;
}

/**
 * Combine an independent piece of evidence with an existing score.
 *
 * Noisy-OR: two readings that agree reinforce each other (0.5 and 0.5 make
 * 0.75), and either alone keeps its own strength. Summing would overshoot;
 * taking the max would throw away agreement, which is the strongest sign of all.
 */
export function combineEvidence(a: number, b: number): number {
  return 1 - (1 - Math.max(0, Math.min(1, a))) * (1 - Math.max(0, Math.min(1, b)));
}
