/**
 * What every phone has learned, shipped inside the app.
 *
 * The shared catalog (server/) collects templates and merchant hints from all
 * devices, but a phone only gets them after it syncs. `yarn learned:export`
 * (in server/) snapshots what the crowd agreed on into
 * `src/shared/data/learnedCatalog.json` and `server/learned/learned.sql`, and
 * both are committed. So a new install reads those bank formats and knows
 * those shops on first launch, offline, with AI switched off.
 *
 * The git diff is the review step: nothing reaches this file without a person
 * reading it in a commit. That makes a shipped entry trusted on arrival, where
 * a template pulled straight from the server starts provisional.
 *
 * The JSON is still validated here: a template that does not compile, or that
 * holds a digit, is dropped rather than trusted because it was committed.
 */

import catalog from '~/shared/data/learnedCatalog.json';
import { merchantKey } from './merchantRules';
import { HINT_META, type CategoryHint } from './smsCategoryHints';
import { compileSkeleton, type SmsTemplate } from './smsTemplates';

export type ShippedTemplate = Pick<SmsTemplate, 'skeleton' | 'direction' | 'kind' | 'currency'>;

const DIRECTIONS = new Set(['debit', 'credit', 'bill']);

function readTemplates(rows: unknown): ShippedTemplate[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is ShippedTemplate => {
    const t = row as Partial<ShippedTemplate> | null;
    return (
      !!t &&
      typeof t.skeleton === 'string' &&
      !/\d/.test(t.skeleton) &&
      DIRECTIONS.has(t.direction as string) &&
      typeof t.kind === 'string' &&
      (t.currency === null || typeof t.currency === 'string') &&
      compileSkeleton(t.skeleton) !== null
    );
  });
}

function readMerchants(rows: unknown): [CategoryHint, string][] {
  if (!Array.isArray(rows)) return [];
  const hints = new Set<string>(Object.keys(HINT_META));
  const out: [CategoryHint, string][] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || typeof row[1] !== 'string') continue;
    const key = merchantKey(row[0]);
    if (key && hints.has(row[1])) out.push([row[1] as CategoryHint, key]);
  }
  return out;
}

export const SHIPPED_TEMPLATES: readonly ShippedTemplate[] = readTemplates(catalog.templates);

/** [hint, merchant key] pairs, seeded like the built-in merchant list. */
export const SHIPPED_MERCHANTS: readonly [CategoryHint, string][] = readMerchants(catalog.merchants);

export { readMerchants as readShippedMerchants, readTemplates as readShippedTemplates };
