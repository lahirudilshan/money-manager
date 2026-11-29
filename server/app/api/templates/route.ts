/**
 * /api/templates — message formats the crowd has confirmed.
 *
 * GET  every published template. Devices mirror these at sync time so a bank
 *      format someone else's phone learned (with AI) is read OFFLINE here, by
 *      a user who may have AI switched off entirely.
 * POST a device offers templates whose drafts its user confirmed.
 *
 * Privacy rests on two rules, both enforced here rather than trusted to the
 * client: a skeleton may hold no digit (`skeletonSchema`), and a template is
 * served only once several distinct devices sent the identical skeleton
 * (`MIN_TEMPLATE_DEVICES`) — so wording unique to one person never leaves
 * this table.
 */

import { revalidateTag } from 'next/cache';
import { CATALOG_TAG, getPublishedTemplates } from '@/lib/catalog';
import { contributeTemplatesSchema } from '@/lib/contract';
import { guard, json, preflight, readJson, requireAppKey } from '@/lib/http';
import { clientKey, rateLimit } from '@/lib/rateLimit';
import * as repo from '@/lib/repository';

/** Reads per minute per client — one per device sync. */
const READ_LIMIT = 60;

/** Templates offered per minute per client. */
const WRITE_LIMIT = 60;

export async function GET(request: Request) {
  const forbidden = requireAppKey(request);
  if (forbidden) return forbidden;

  const limited = rateLimit(clientKey(request), READ_LIMIT);
  if (!limited.ok) {
    return json({ error: 'too many requests' }, 429, { 'Retry-After': String(limited.retryAfter) });
  }

  return guard('templates', async () => ({ templates: await getPublishedTemplates() }));
}

export async function POST(request: Request) {
  const forbidden = requireAppKey(request);
  if (forbidden) return forbidden;

  const input = await readJson(request, contributeTemplatesSchema);
  if (!input.ok) return input.response;

  const { deviceId, templates } = input.data;
  const limit = rateLimit(clientKey(request), WRITE_LIMIT, templates.length);
  if (!limit.ok) {
    return json({ error: 'too many requests' }, 429, { 'Retry-After': String(limit.retryAfter) });
  }

  return guard('templates-contribute', async () => {
    let accepted = 0;
    for (const template of templates) {
      if (await repo.castTemplateVote(deviceId, template)) accepted++;
    }
    revalidateTag(CATALOG_TAG, 'max');
    return { accepted, skipped: templates.length - accepted };
  });
}

export function OPTIONS() {
  return preflight();
}
