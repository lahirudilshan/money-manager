/**
 * The two AI calls behind Smart Detect learning — see logic/aiTeacher.ts.
 *
 * Both are background, silent and optional: no AI, no consent, no network, or
 * a bad answer all resolve to "nothing learned", and detection carries on
 * exactly as it would have. Nothing here is ever awaited by SMS intake.
 */

import {
  FORMAT_INSTRUCTION,
  FORMAT_SCHEMA,
  MERCHANT_INSTRUCTION,
  MERCHANT_SCHEMA,
  formatPrompt,
  merchantPrompt,
  readFormatAnswer,
  readMerchantAnswer,
} from '~/features/sms/logic/aiTeacher';
import type { CategoryHint } from '~/features/sms/logic/smsCategoryHints';
import type { LocatedFields } from '~/features/sms/logic/smsTemplates';
import { aiReady } from '~/features/ai/services/aiFill';
import { generateAnalysisJson } from '~/features/health/services/firebaseAi';

/** Ask what kind of shop each merchant is. Null when AI could not run. */
export async function askMerchants(
  merchants: readonly { key: string; name: string }[],
): Promise<{ pattern: string; hint: CategoryHint }[] | null> {
  if (merchants.length === 0 || (await aiReady())) return null;
  const result = await generateAnalysisJson({
    task: 'extract',
    schema: MERCHANT_SCHEMA as unknown as Record<string, unknown>,
    files: [],
    systemInstruction: MERCHANT_INSTRUCTION,
    prompt: merchantPrompt(merchants.map((m) => m.name)),
  });
  return result.ok ? readMerchantAnswer(result.data, merchants) : null;
}

/**
 * Ask where each field sits in messages the parser could not read. The texts
 * go out with every number tokenised (see `formatPrompt`). Null when AI could
 * not run.
 */
export async function askFormats(texts: readonly string[]): Promise<(LocatedFields | null)[] | null> {
  if (texts.length === 0 || (await aiReady())) return null;
  const result = await generateAnalysisJson({
    task: 'extract',
    schema: FORMAT_SCHEMA as unknown as Record<string, unknown>,
    files: [],
    systemInstruction: FORMAT_INSTRUCTION,
    prompt: formatPrompt(texts),
  });
  return result.ok ? readFormatAnswer(result.data, texts.length) : null;
}
