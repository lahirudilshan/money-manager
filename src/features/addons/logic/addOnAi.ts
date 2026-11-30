/**
 * What AI is sent to suggest add-ons, and how its answer is read.
 *
 * Only the sentence the person typed and the public add-on list go out —
 * nothing from their data. The reply can only name ids from that list; any
 * other id is dropped, so AI can never invent an add-on.
 */

import { MINI_APPS, miniAppById, type MiniApp } from '~/shared/lib/miniApps';

export interface AddOnPick {
  app: MiniApp;
  why: string;
  /** The first thing to do once it is on — "Log your next fill-up". */
  start: string | null;
}

export const ADD_ON_AI_SCHEMA = {
  type: 'object',
  properties: {
    picks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', enum: MINI_APPS.map((a) => a.id) },
          why: { type: 'string', description: 'One short sentence, at most 14 words, how it helps with what they asked.' },
          start: { type: 'string', description: 'The first thing to do in it for their exact case, at most 10 words, starting with a verb.' },
        },
        required: ['id', 'why', 'start'],
      },
      description: 'The add-ons that genuinely help, best first. Empty if none do.',
    },
    tip: { type: 'string', description: 'If none fit, one sentence on what in the core app could help; empty otherwise.' },
  },
  required: ['picks', 'tip'],
} as const;

export const ADD_ON_AI_SYSTEM = [
  'You help a person pick optional add-ons in Dayly, a personal money and life app used in Sri Lanka.',
  'The core app already handles monthly bills, salary and income, credit cards, loans, budgets and bank SMS. Add-ons are extras.',
  'Pick only add-ons that clearly help with what they wrote. Usually 1–3. Never pad the list.',
  'They may write in English, Sinhala, Tamil or Singlish (Sinhala in Latin letters, e.g. "beheth", "naya"). Always answer in plain English.',
  'Plain words a 12-year-old understands. No emoji, no exclamation marks.',
].join('\n');

export function addOnAiPrompt(need: string, on: ReadonlySet<string> = new Set()): string {
  const list = MINI_APPS.map((a) => `- ${a.id}: ${a.name}${on.has(a.id) ? ' (already on)' : ''} — ${a.description}`).join('\n');
  return `Add-ons:\n${list}\n\nWhat they need: ${need.trim().slice(0, 400)}`;
}

export function readAddOnPicks(data: unknown): { picks: AddOnPick[]; tip: string | null } | null {
  if (!data || typeof data !== 'object') return null;
  const raw = (data as { picks?: unknown }).picks;
  const tipRaw = (data as { tip?: unknown }).tip;
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const picks: AddOnPick[] = [];
  for (const item of raw) {
    const id = typeof item?.id === 'string' ? item.id : '';
    const app = miniAppById(id);
    if (!app || seen.has(id)) continue;
    seen.add(id);
    const start = typeof item.start === 'string' && item.start.trim() ? item.start.trim() : null;
    picks.push({ app, why: typeof item.why === 'string' ? item.why.trim() : '', start });
  }
  const tip = typeof tipRaw === 'string' && tipRaw.trim() ? tipRaw.trim() : null;
  return { picks, tip };
}
