/**
 * Read past period dates with AI — from a screenshot (another period app, a
 * calendar) or from pasted notes. Optional: the dates can always be typed.
 *
 * Only dates come back (see PAST_PERIODS_FORM); cleaning and every length are
 * worked out on the phone in logic/history.ts.
 */

import { aiAnswerForm, aiFill } from '~/features/ai/services/aiFill';
import { toIso } from '../logic/cycle';
import {
  fromAiRows,
  pastPeriodRules,
  PAST_PERIODS_DOCUMENT,
  PAST_PERIODS_FORM,
  PAST_PERIODS_PURPOSE,
  type PastPeriod,
} from '../logic/history';

type Result = { ok: true; periods: PastPeriod[] } | { ok: false; error: string };

export async function readPastPeriodsPhoto(fileUri: string, today: string): Promise<Result> {
  const result = await aiFill({
    form: PAST_PERIODS_FORM,
    documentKind: PAST_PERIODS_DOCUMENT,
    purpose: PAST_PERIODS_PURPOSE,
    rules: pastPeriodRules(today),
    fileUri,
    // Discreet on the Lock Screen, like the add-on's private reminders.
    live: {
      title: 'Reading your dates',
      subtitle: 'Dayly',
      done: { title: 'Dates read', body: 'Open Dayly to check them.' },
      failed: { title: 'Could not read the dates', body: 'Open Dayly to try again or type them.' },
    },
  });
  if (!result.ok) return result;
  return { ok: true, periods: fromAiRows(result.values.periods, toIso) };
}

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
