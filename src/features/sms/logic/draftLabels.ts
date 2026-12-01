import { HINT_META } from '~/features/sms/logic/smsCategoryHints';
import { proposalKeyFor } from '~/features/sms/logic/hintCatalog';
import type { SmsDraft } from '~/features/sms/logic/smsReconcile';

/**
 * How a draft names itself, shared by the dashboard card (SmsDraftCard) and
 * the lock-screen card / "To review" widget (features/widgets), so the two
 * can never describe the same message differently.
 */

/** "Purchase", "ATM cash"… — the fallback title when there is no merchant. */
export function draftKindLabel(kind: SmsDraft['parsed']['kind'], isCredit: boolean): string {
  const labels: Record<SmsDraft['parsed']['kind'], string> = {
    purchase: 'Purchase',
    atm: 'ATM cash',
    transfer_out: 'Transfer out',
    transfer_in: 'Transfer in',
    // A charge being taken back. Normally cancelled against its original debit
    // before it ever reaches the UI (see `cancelReversals`), so this label only
    // shows for a reversal whose charge was not in the same batch.
    reversal: 'Refund',
    loan_payment: 'Loan payment',
    bill_payment: 'Bill paid',
    // Filed automatically onto the shared charges line, so this label is only
    // seen on a fee the user opened from history.
    bank_charge: 'Bank charge',
    utility: 'Bill due',
    other: isCredit ? 'Money in' : 'Paid out',
  };
  return labels[kind];
}

/**
 * The detected category's label and Ionicon.
 *
 * Bank interest carries the `income` hint, so the chip read "Income" — which
 * looks like salary. "Yes, log this" files it under "Interest / dividends"
 * (see `proposalKeyFor`), so the chip says so.
 */
export function draftHintMeta(draft: Pick<SmsDraft, 'hint' | 'guesses' | 'parsed'>): { label: string; icon: string } | null {
  if (proposalKeyFor(draft) === 'interest') return { label: 'Interest', icon: 'trending-up-outline' };
  return draft.hint ? HINT_META[draft.hint] : null;
}
