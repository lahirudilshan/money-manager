/** Ask AI about a cycle — optional; the add-on works fully without it. */

import { aiFillBlocked, aiReady } from '~/features/ai/services/aiFill';
import { generateAnalysisJson } from '~/features/health/services/firebaseAi';
import type { CycleModel, Goal } from '../logic/cycle';
import { CYCLE_AI_SCHEMA, CYCLE_AI_SYSTEM, cycleAiPrompt, readCycleInsight, type CycleInsight } from '../logic/cycleAi';

export function cycleAiBlocked(blocked = aiFillBlocked()): string | null {
  return blocked?.replace('to fill this in from a photo', 'to ask about these days') ?? null;
}

export async function askCycleAi(
  model: CycleModel,
  goal: Goal,
  today: string,
): Promise<{ ok: true; insight: CycleInsight } | { ok: false; error: string }> {
  await aiReady();
  const blocked = cycleAiBlocked();
  if (blocked) return { ok: false, error: blocked };
  const result = await generateAnalysisJson({
    task: 'explain',
    schema: CYCLE_AI_SCHEMA as unknown as Record<string, unknown>,
    files: [],
    systemInstruction: CYCLE_AI_SYSTEM,
    prompt: cycleAiPrompt(model, goal, today),
  });
  if (!result.ok) return result;
  const insight = readCycleInsight(result.data);
  return insight ? { ok: true, insight } : { ok: false, error: 'The answer came back empty. Try again.' };
}
