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

export async function askAddOnAi(
  need: string,
): Promise<{ ok: true; picks: AddOnPick[]; tip: string | null } | { ok: false; error: string }> {
  await aiReady();
  const blocked = addOnAiBlocked();
  if (blocked) return { ok: false, error: blocked };
  const result = await generateAnalysisJson({
    task: 'explain',
    schema: ADD_ON_AI_SCHEMA as unknown as Record<string, unknown>,
    files: [],
    systemInstruction: ADD_ON_AI_SYSTEM,
    prompt: addOnAiPrompt(need),
  });
  if (!result.ok) return result;
  const read = readAddOnPicks(result.data);
  return read ? { ok: true, ...read } : { ok: false, error: 'The answer came back empty. Try again.' };
}
