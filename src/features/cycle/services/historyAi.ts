/**
 * Read past period dates from pasted text with AI. Text only: no images, no
 * files. Optional: the dates can always be entered by hand.
 *
 * Only dates come back (see PAST_PERIODS_FORM); cleaning and every length are
 * worked out on the phone in logic/history.ts.
 */

import { aiAnswerForm } from '~/features/ai/services/aiFill';
import { toIso } from '../logic/cycle';
import { fromAiRows, pastPeriodRules, PAST_PERIODS_FORM, PAST_PERIODS_PURPOSE, type PastPeriod } from '../logic/history';

type Result = { ok: true; periods: PastPeriod[] } | { ok: false; error: string };

export async function readPastPeriodsText(text: string, today: string): Promise<Result> {
  const result = await aiAnswerForm({
    form: PAST_PERIODS_FORM,
    purpose: PAST_PERIODS_PURPOSE,
    rules: [
      ...pastPeriodRules(today),
      'Read the dates ONLY from the notes below, written by the user. Use no outside knowledge. An empty list when they hold no period dates.',
    ],
    context: `Notes:\n${text.slice(0, 4000)}`,
  });
  if (!result.ok) return result;
  return { ok: true, periods: fromAiRows(result.values.periods, toIso) };
}
