/**
 * Smart Detect learning — the glue between the AI teacher, local storage and
 * the shared catalog. See logic/aiTeacher.ts for the design.
 *
 * Everything here runs in the background and is safe to call at any time:
 * each entry point checks its own preconditions (switch on, AI ready, not
 * already running) and quietly does nothing otherwise.
 */

import { merchantRuleRepo, settingsRepo, SETTINGS_KEYS, smsLogRepo, smsTemplateRepo } from '~/db/repositories';
import {
  MESSAGES_PER_LESSON,
  bumpStats,
  merchantLessonCandidates,
  readAsked,
  readStats,
  rememberAsked,
  type DraftLike,
  type TeacherStats,
} from '~/features/sms/logic/aiTeacher';
import { SHIPPED_TEMPLATES } from '~/features/sms/logic/learnedCatalog';
import { billMatchesHint } from '~/features/sms/logic/smsCategoryHints';
import { merchantKey, matchMerchant, type MerchantRule } from '~/features/sms/logic/merchantRules';
import {
  extractDate,
  extractTime,
  learnedTemplateOf,
  looksTruncated,
  parseSms,
  parseSmsBuiltIn,
  type ParsedSms,
} from '~/features/sms/logic/smsParser';
import { fingerprintMessage } from '~/features/sms/logic/smsInbox';
import { FOREIGN_SKIP_REASON } from '~/features/sms/logic/accountMasks';
import { fieldsFromAnswer, type UserAnswer } from '~/features/sms/logic/userTeach';
import { buildTemplate, compileSkeleton, judgeTemplate, setLearnedTemplates } from '~/features/sms/logic/smsTemplates';
import { isCatalogConfigured, pullTemplates, pushTemplates } from '~/shared/lib/catalogApi';
import { getDeviceId } from '~/shared/lib/deviceId';

/**
 * The AI calls, loaded on first use. Importing them eagerly would pull the
 * Gemini client (and expo/fetch) into the store's import graph, which every
 * test and the app's first render would then pay for — learning only ever
 * runs later, in the background.
 */
const ai = () => import('./aiTeacher');

/** What the teacher needs from the store — kept narrow to avoid an import cycle. */
export interface LearnHost {
  smsDrafts: readonly DraftLike[];
  merchantRules: readonly MerchantRule[];
  loadSmsDrafts: () => void;
  refreshMerchantRules: () => void;
  ingestSmsText: (text: string) => string | 'duplicate' | null;
}

const READERS = { extractDate, extractTime };

export function isSmartLearnEnabled(): boolean {
  return settingsRepo.get(SETTINGS_KEYS.smartLearn) !== '0';
}

export function setSmartLearnEnabled(enabled: boolean): void {
  settingsRepo.set(SETTINGS_KEYS.smartLearn, enabled ? '1' : '0');
}

export function smartLearnStats(): TeacherStats {
  return readStats(settingsRepo.get(SETTINGS_KEYS.smartLearnStats) ?? null);
}

function bump(patch: Parameters<typeof bumpStats>[1]): void {
  settingsRepo.set(SETTINGS_KEYS.smartLearnStats, JSON.stringify(bumpStats(smartLearnStats(), patch)));
}

/** Load the stored templates into the parser. Call at launch and after any change. */
export function reloadTemplates(): void {
  setLearnedTemplates(smsTemplateRepo.all());
}

/**
 * Add the bank formats shipped in the app, then load everything. At launch,
 * before the queue is re-parsed, so a new install reads them from the start.
 */
export function seedAndReloadTemplates(): void {
  smsTemplateRepo.addShipped(SHIPPED_TEMPLATES);
  reloadTemplates();
}

/* ------------------------------------------------------------------------- */
/* The teaching pass                                                         */
/* ------------------------------------------------------------------------- */

let running = false;
let lastRunAt = 0;
/** Which pass owns `running`, so a stale pass finishing late cannot clear a newer one's flag. */
let runId = 0;
/** A pass at most this often, however many messages arrive. */
const MIN_INTERVAL_MS = 60_000;
/**
 * A pass still "running" after this long is treated as dead.
 *
 * A pass started while the app was woken in the background (the lock-screen
 * intent) can be frozen mid-request when iOS suspends the app. Its `await`
 * then resolves — or times out — whenever iOS lets it, and until then
 * `running` blocked every later pass: the message the user is looking at
 * waited for a request that would never come back in time.
 */
const STALE_RUN_MS = 45_000;

export interface TeachReport {
  formatsTaught: number;
  formatsRefused: number;
  recovered: number;
  merchantsTaught: number;
}

/**
 * One teaching pass: learn formats for unreadable messages, bring back the
 * ones that now parse, then learn hints for unknown merchants. Null when it
 * did not run.
 */
export async function teachSmartDetect(
  host: () => LearnHost,
  options?: { force?: boolean; minIntervalMs?: number },
): Promise<TeachReport | null> {
  if (!isSmartLearnEnabled()) return null;
  if (running && Date.now() - lastRunAt < STALE_RUN_MS) return null;
  const interval = options?.force ? 0 : (options?.minIntervalMs ?? MIN_INTERVAL_MS);
  if (Date.now() - lastRunAt < interval) return null;
  running = true;
  lastRunAt = Date.now();
  const token = ++runId;
  const report: TeachReport = { formatsTaught: 0, formatsRefused: 0, recovered: 0, merchantsTaught: 0 };
  try {
    await teachFormats(host, report);
    await teachMerchants(host, report);
    bump({
      formatsTaught: report.formatsTaught,
      formatsRefused: report.formatsRefused,
      merchantsTaught: report.merchantsTaught,
      lastRunAt: Date.now(),
    });
    return report;
  } catch {
    return report;
  } finally {
    if (runId === token) running = false;
  }
}

async function teachFormats(host: () => LearnHost, report: TeachReport): Promise<void> {
  const asked = readAsked(settingsRepo.get(SETTINGS_KEYS.smartLearnAskedMessages) ?? null);
  const askedSet = new Set(asked);
  const candidates = smsLogRepo
    .recent(300, 'unreadable')
    .filter((row) => !askedSet.has(row.fingerprint) && !looksTruncated(row.raw) && !parseSms(row.raw))
    .slice(0, MESSAGES_PER_LESSON);
  if (candidates.length === 0) return;

  const answers = await (await ai()).askFormats(candidates.map((row) => row.raw));
  if (!answers) return; // AI could not run — ask again next time.

  candidates.forEach((row, index) => {
    const fields = answers[index];
    if (!fields) return;
    const built = buildTemplate(row.raw, fields, READERS);
    if (!built.ok) {
      report.formatsRefused++;
      return;
    }
    const added = smsTemplateRepo.add({
      skeleton: built.skeleton,
      direction: fields.direction,
      kind: fields.kind,
      currency: fields.currency,
      origin: 'ai',
      status: 'provisional',
    });
    if (added) report.formatsTaught++;
  });
  // Asked once, whatever the answer: "not a transaction" is an answer too.
  settingsRepo.set(
    SETTINGS_KEYS.smartLearnAskedMessages,
    rememberAsked(asked, candidates.map((row) => row.fingerprint)),
  );

  if (report.formatsTaught > 0) {
    reloadTemplates();
    report.recovered = recoverUnreadable(host);
  }
}

/** Whether the AI has already been asked about this message's format. */
export function wasFormatAsked(fingerprint: string): boolean {
  return readAsked(settingsRepo.get(SETTINGS_KEYS.smartLearnAskedMessages) ?? null).includes(fingerprint);
}

/** Let the AI be asked about this message again — the user tapped "Try again". */
export function forgetFormatAsked(fingerprint: string): void {
  const asked = readAsked(settingsRepo.get(SETTINGS_KEYS.smartLearnAskedMessages) ?? null);
  settingsRepo.set(SETTINGS_KEYS.smartLearnAskedMessages, JSON.stringify(asked.filter((f) => f !== fingerprint)));
}

/**
 * Bring back logged-unreadable messages a template now reads — including ones
 * the user received before the format was learned. Returns how many.
 */
export function recoverUnreadable(host: () => LearnHost): number {
  let recovered = 0;
  for (const row of smsLogRepo.recent(1000, 'unreadable')) {
    const parsed = parseSms(row.raw);
    if (!parsed) continue;
    const result = host().ingestSmsText(row.raw);
    if (result === null || result === 'duplicate') continue;
    smsLogRepo.record({
      raw: row.raw,
      fingerprint: fingerprintMessage(row.raw),
      outcome: 'queued',
      reason: 'Brought back — Smart Detect learned this message format',
      amountMinor: parsed.amountMinor,
      merchant: parsed.merchant,
      kind: parsed.kind,
      occurredOn: parsed.date,
    });
    recovered++;
  }
  if (recovered > 0) host().loadSmsDrafts();
  return recovered;
}

/**
 * Bill notices an older build hid as "Not one of your accounts" — the filter
 * for other people's bank accounts read the UTILITY account on a reminder as
 * a stranger's. Re-ingested once so the notice is made; the queue then retires
 * the draft as a bill notice. Returns how many came back.
 */
export function recoverSkippedBills(host: () => LearnHost): number {
  let recovered = 0;
  for (const row of smsLogRepo.recent(300, 'skipped')) {
    if (row.reason !== FOREIGN_SKIP_REASON) continue;
    const parsed = parseSms(row.raw);
    if (!parsed || parsed.kind !== 'utility') continue;
    const result = host().ingestSmsText(row.raw);
    if (result === null) continue;
    smsLogRepo.setOutcome(row.fingerprint, 'skipped', 'Bill notice — not a payment');
    recovered++;
  }
  return recovered;
}

async function teachMerchants(host: () => LearnHost, report: TeachReport): Promise<void> {
  const asked = readAsked(settingsRepo.get(SETTINGS_KEYS.smartLearnAskedMerchants) ?? null);
  const candidates = merchantLessonCandidates(host().smsDrafts, host().merchantRules, new Set(asked));
  if (candidates.length === 0) return;

  const hints = await (await ai()).askMerchants(candidates);
  if (!hints) return;

  report.merchantsTaught = merchantRuleRepo.insertAiHints(hints);
  settingsRepo.set(
    SETTINGS_KEYS.smartLearnAskedMerchants,
    rememberAsked(asked, candidates.map((c) => c.key)),
  );
  if (report.merchantsTaught > 0) {
    host().refreshMerchantRules();
    host().loadSmsDrafts();
  }
}

/* ------------------------------------------------------------------------- */
/* Feedback from what the user does                                          */
/* ------------------------------------------------------------------------- */

/** Credit or blame the learned template that read this message, if any. */
export function templateFeedback(raw: string, outcome: 'confirmed' | 'corrected' | 'dismissed'): void {
  const template = learnedTemplateOf(raw);
  if (!template) return;
  smsTemplateRepo.judge(template.id, judgeTemplate(template, outcome));
  bump(outcome === 'confirmed' ? { templateHits: 1 } : { templateMisses: 1 });
  reloadTemplates();
}

/** The AI rule (if any) behind a draft's hint — read BEFORE the confirm rewrites rules. */
export function aiRuleBehind(parsed: Pick<ParsedSms, 'merchant'>, rules: readonly MerchantRule[]): MerchantRule | null {
  const rule = matchMerchant(parsed.merchant, rules).rule;
  return rule?.source === 'ai' && rule.hint ? rule : null;
}

/**
 * Score an AI hint against the line the user actually chose.
 *
 * Agreement is the evidence AI helps. Disagreement means the hint was wrong
 * for THIS user, so it is dropped from the rule the confirm just wrote — the
 * rule keeps the user's line, and no wrong hint is ever uploaded as a vote.
 */
export function aiHintFeedback(aiRule: MerchantRule, merchant: string, lineText: string): void {
  if (!aiRule.hint) return;
  if (billMatchesHint(aiRule.hint, lineText)) {
    bump({ hintAgreed: 1 });
    return;
  }
  bump({ hintOverruled: 1 });
  const key = merchantKey(merchant);
  for (const rule of merchantRuleRepo.all()) {
    if ((rule.id === aiRule.id || rule.pattern === key) && rule.hint === aiRule.hint) {
      merchantRuleRepo.setHint(rule.id, null);
    }
  }
}

/* ------------------------------------------------------------------------- */
/* Crowd templates                                                           */
/* ------------------------------------------------------------------------- */

/**
 * Pull published templates, and offer the ones this user confirmed.
 *
 * A pulled template arrives `provisional` and is judged locally like any other, so a bad one switches itself off. A
 * template already here (same skeleton) is left exactly as it is, which is
 * what stops the crowd re-enabling one this device disabled.
 */
export async function syncTemplates(): Promise<{ pulled: number; shared: number }> {
  if (!isCatalogConfigured()) return { pulled: 0, shared: 0 };
  let pulled = 0;
  for (const t of await pullTemplates()) {
    if (!compileSkeleton(t.skeleton)) continue;
    const added = smsTemplateRepo.add({
      skeleton: t.skeleton,
      direction: t.direction,
      kind: t.kind as Parameters<typeof smsTemplateRepo.add>[0]['kind'],
      currency: t.currency,
      origin: 'crowd',
      /*
       * Provisional, not trusted: device ids are self-issued, so the server's
       * two-device rule proves agreement, not honesty. A crowd template earns
       * trust here the same way an AI one does — by a draft this user confirms
       * — and loses to every trusted template meanwhile.
       */
      status: 'provisional',
    });
    if (added) pulled++;
  }
  if (pulled > 0) reloadTemplates();

  let shared = 0;
  const unshared = smsTemplateRepo.unshared();
  if (unshared.length > 0) {
    const deviceId = await getDeviceId();
    if (deviceId) {
      shared = await pushTemplates(deviceId, unshared);
      if (shared > 0) smsTemplateRepo.markShared(unshared.map((t) => t.skeleton));
    }
  }
  return { pulled, shared };
}

/** Whether the built-in parser alone reads this — exported for diagnostics. */
export { parseSmsBuiltIn };

/* ------------------------------------------------------------------------- */
/* Taught by the user                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Learn a format from what the user said a message is — see
 * features/sms/logic/userTeach. Offline: the answer is compiled into a
 * template on the phone and kept only if it re-reads its own message.
 *
 * Returns whether a template was learned. When it was not (too little fixed
 * wording, say), and AI teaching is on, the message is handed back to the AI
 * pass for another look — the user's answer still takes effect either way.
 */
export function teachFromUser(raw: string, answer: UserAnswer): boolean {
  const fields = fieldsFromAnswer(raw, answer);
  const built = fields ? buildTemplate(raw, fields, READERS) : null;
  if (fields && built?.ok) {
    smsTemplateRepo.add({
      skeleton: built.skeleton,
      direction: fields.direction,
      kind: fields.kind,
      currency: fields.currency,
      // The user checked it themselves: trusted at once, and never shared.
      origin: 'user',
      status: 'trusted',
    });
    reloadTemplates();
    if (parseSms(raw)) return true;
  }
  if (isSmartLearnEnabled()) forgetFormatAsked(fingerprintMessage(raw));
  return false;
}
