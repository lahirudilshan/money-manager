/**
 * /api/budget-styles — which kinds of spending people track without a budget.
 *
 * GET  `{ trackOnly: Hint[] }` — the hints enough devices track without a
 *      budget. A device uses it only to ASK its user ("most people track bank
 *      charges without a budget"), never to change a category by itself.
 * POST a device's answers, one per hint. `.strict()` and hint-only: the
 *      user's category names, amounts and lines have no field to travel in.
 */

import { contributeBudgetStylesSchema } from '@/lib/contract';
import { guard, json, preflight, readJson, requireAppKey } from '@/lib/http';
import { clientKey, rateLimit } from '@/lib/rateLimit';
import * as repo from '@/lib/repository';

const READ_LIMIT = 30;
const WRITE_LIMIT = 60;

export async function GET(request: Request) {
  const forbidden = requireAppKey(request);
  if (forbidden) return forbidden;

  const limited = rateLimit(`styles:${clientKey(request)}`, READ_LIMIT);
  if (!limited.ok) {
    return json({ error: 'too many requests' }, 429, { 'Retry-After': String(limited.retryAfter) });
  }
  return guard('budget-styles', async () => ({ trackOnly: await repo.trackOnlyHints() }), { trackOnly: [] });
}

export async function POST(request: Request) {
  const forbidden = requireAppKey(request);
  if (forbidden) return forbidden;

  const input = await readJson(request, contributeBudgetStylesSchema);
  if (!input.ok) return input.response;

  const { deviceId, votes } = input.data;
  const limit = rateLimit(`styles-w:${clientKey(request)}`, WRITE_LIMIT, votes.length);
  if (!limit.ok) {
    return json({ error: 'too many requests' }, 429, { 'Retry-After': String(limit.retryAfter) });
  }

  return guard('budget-styles-contribute', async () => {
    for (const vote of votes) await repo.castBudgetStyleVote(deviceId, vote.hint, vote.trackOnly);
    return { accepted: votes.length };
  });
}

export function OPTIONS() {
  return preflight();
}
