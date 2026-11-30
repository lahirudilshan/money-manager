/** Ask AI which add-ons fit a sentence — optional; the on-device finder works without it. */

import { aiFillBlocked, aiReady } from '~/features/ai/services/aiFill';
import { generateAnalysisJson } from '~/features/health/services/firebaseAi';
import {
  ADD_ON_AI_SCHEMA,
  ADD_ON_AI_SYSTEM,
  addOnAiPrompt,
  readAddOnPicks,
  type AddOnPick,
} from '../logic/addOnAi';

export function addOnAiBlocked(blocked = aiFillBlocked()): string | null {
  return blocked?.replace('to fill this in from a photo', 'to get AI suggestions') ?? null;
}

type AddOnAiResult = { ok: true; picks: AddOnPick[]; tip: string | null } | { ok: false; error: string };

/** Same sentence, same answer: retyping or reopening the sheet costs no second read. */
const answered = new Map<string, AddOnAiResult & { ok: true }>();

export async function askAddOnAi(need: string, on: ReadonlySet<string> = new Set()): Promise<AddOnAiResult> {
  const key = need.trim().toLowerCase().replace(/\s+/g, ' ');
  const cached = answered.get(key);
  if (cached) return cached;
  await aiReady();
  const blocked = addOnAiBlocked();
  if (blocked) return { ok: false, error: blocked };
  const result = await generateAnalysisJson({
    task: 'explain',
    schema: ADD_ON_AI_SCHEMA as unknown as Record<string, unknown>,
    files: [],
    systemInstruction: ADD_ON_AI_SYSTEM,
    prompt: addOnAiPrompt(need, on),
  });
  if (!result.ok) return result;
  const read = readAddOnPicks(result.data);
  if (!read) return { ok: false, error: 'The answer came back empty. Try again.' };
  const ok = { ok: true as const, ...read };
  answered.set(key, ok);
  return ok;
}
