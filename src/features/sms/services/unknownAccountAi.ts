/**
 * "What is this account?" — asked of AI for an account the bank keeps texting
 * about that the parser could not place (see `UnknownAccount`).
 *
 * The parser already recognises card receipts and CEB/EDL statements, so this
 * is the fallback for everything it has not been taught. Nothing is written:
 * the answer pre-selects a choice in the sheet and the user taps to apply it.
 * Only the message text — long numbers masked to their last 4 digits — and
 * the user's bill-line NAMES go to the model (see the AI point in terms.ts).
 */

import { aiAnswerForm } from '~/features/ai/services/aiFill';
import { field } from '~/features/ai/logic/aiForm';
import { maskNumbers } from '~/features/sms/logic/maskNumbers';

export const ACCOUNT_KINDS = ['credit_card_bill', 'utility_bill', 'my_bank_account', 'someone_else', 'unclear'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export interface AccountReading {
  kind: AccountKind;
  /** "NTB Amex", "CEB Electricity" — null when the messages do not say. */
  biller: string | null;
  /** One of the line names offered, or null. */
  line: string | null;
  /** One plain sentence for the user. */
  why: string | null;
}

export async function readUnknownAccount(
  messages: readonly string[],
  lineNames: readonly string[],
): Promise<{ ok: true; reading: AccountReading } | { ok: false; error: string }> {
  const lines = lineNames.length ? lineNames : ['(none)'];
  const result = await aiAnswerForm({
    form: {
      kind: field.choice(
        'What the account number in these SMS messages is: a credit card the user pays off, a utility/biller account (electricity, water, phone), the user\'s own bank account, someone else\'s account, or unclear.',
        ACCOUNT_KINDS,
      ),
      biller: field.text('The card issuer or biller named, e.g. "NTB Amex" or "CEB Electricity". Null if not named.'),
      line: field.choice(
        'The user\'s budget line these payments belong on, picked from the list. Null if none fits.',
        lines,
      ),
      why: field.text('One short plain sentence explaining the answer to the user.'),
    },
    purpose:
      'The form classifies an account number that keeps appearing in bank/biller SMS messages in Sri Lanka, so a budgeting app knows which bill it belongs to.',
    rules: [
      '"Thank you for your payment ... made to Card #" is a credit card bill payment.',
      'A statement with Total Due / Outstanding, or "payment received to <biller> A/C", is a utility bill account.',
      'Pick the line only from the given list; never invent a name.',
    ],
    context: [
      `Budget lines: ${lines.join(' | ')}`,
      'Messages:',
      ...messages.slice(0, 6).map((m, i) => `${i + 1}. ${maskNumbers(m).slice(0, 500)}`),
    ].join('\n'),
  });
  if (!result.ok) return result;
  const v = result.values;
  return {
    ok: true,
    reading: {
      kind: (v.kind as AccountKind | null) ?? 'unclear',
      biller: v.biller ?? null,
      line: v.line && v.line !== '(none)' ? v.line : null,
      why: v.why ?? null,
    },
  };
}

