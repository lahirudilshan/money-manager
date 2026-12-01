import { type InterestMethod } from '~/features/loans/logic/amortization';
import { formatAmountInput, parseAmount } from '~/shared/lib/money';
import { bankById } from '~/shared/data/banks';
import type { NewLoan } from '~/db/schema';

/** The loan form's state and its pure conversions — kept out of the component so tests can use them. */

export const LOAN_KINDS = [
  { key: 'personal', label: 'Personal', icon: 'person-outline' as const },
  { key: 'lease', label: 'Lease', icon: 'car-outline' as const },
  { key: 'mortgage', label: 'Mortgage', icon: 'home-outline' as const },
  { key: 'other', label: 'Other', icon: 'ellipsis-horizontal' as const },
];

export type LoanKind = 'personal' | 'lease' | 'mortgage' | 'other';

/** Everything the form collects, ready to hand to `addLoan`. */
export interface LoanDraft {
  name: string;
  kind: LoanKind;
  bankId: string | null;
  amount: string;
  rate: string;
  /**
   * How the lender charges the rate — see `InterestMethod`.
   *
   * Defaults to `flat` for every loan type (see `emptyLoanDraft`), and the loan
   * type never changes it: only the user does, through the toggle.
   */
  interestMethod: InterestMethod;
  years: string;
  /** How many installments have already been paid (0 = brand new loan). */
  paidInstallments: string;
  /**
   * Day of the month the installment is taken — 1st, 30th… It is the board
   * line's due day (a day past a short month's end means its last day), and the
   * day the back-dated start lands on so the schedule's dates agree with it.
   */
  payDay: number;
}

export const emptyLoanDraft: LoanDraft = {
  name: '',
  kind: 'personal',
  bankId: null,
  amount: '',
  rate: '',
  /*
   * Flat by default, for every loan type.
   *
   * This is a deliberate bias toward the more expensive reading: a flat loan
   * entered as reducing understates what leaves the account each month, and the
   * user only finds out when the money is short. The reverse error is visible
   * immediately and harmlessly — the plan simply looks a little pessimistic
   * until they flip the toggle.
   */
  interestMethod: 'flat',
  years: '5',
  paidInstallments: '0',
  // The Debt category's day, which every loan line followed before it had its own.
  payDay: 1,
};

/**
 * A loan's suggested name from its lender and kind — "HNB Lease", "BOC
 * Personal loan". Saves typing the obvious thing, while staying editable.
 */
export function suggestLoanName(bankId: string | null, kind: LoanKind): string {
  const brand = bankById(bankId);
  if (!brand) return '';
  const kindLabel =
    kind === 'personal'
      ? 'Personal loan'
      : kind === 'lease'
        ? 'Lease'
        : kind === 'mortgage'
          ? 'Mortgage'
          : 'Loan';
  return `${brand.shortName} ${kindLabel}`;
}

/** True once the draft has everything `addLoan` needs. */
export function isLoanDraftValid(draft: LoanDraft): boolean {
  const principal = parseAmount(draft.amount);
  const rate = Number.parseFloat(draft.rate);
  const years = Number.parseFloat(draft.years);
  return Boolean(
    draft.name.trim() &&
      principal &&
      principal > 0 &&
      Number.isFinite(rate) &&
      Number.isFinite(years) &&
      years > 0,
  );
}

/**
 * Rebuild the form state from a saved loan, so it can be edited rather than
 * deleted and re-entered.
 *
 * The amount is grouped on the way in for the same reason the subcategory
 * editor does it: a stored figure that only gains its separators after the
 * first keystroke looks like a different control than the one you typed into.
 *
 * `paidInstallments` comes from the stored column rather than being re-derived
 * from the start date — the loan may have been created before that column
 * existed, and 0 is the honest answer there.
 */
export function loanDraftFrom(loan: {
  name: string;
  kind: string;
  bankId: string | null;
  principalMinor: number;
  annualRatePct: number;
  termMonths: number;
  paidInstallments: number;
  interestMethod?: InterestMethod;
}, payDay?: number | null): LoanDraft {
  return {
    name: loan.name,
    kind: (loan.kind as LoanKind) ?? 'personal',
    bankId: loan.bankId,
    amount: formatAmountInput(String(loan.principalMinor / 100)),
    rate: String(loan.annualRatePct),
    interestMethod: loan.interestMethod ?? 'emi',
    // Kept as years, which is what the form's presets and field speak in. A
    // term that is not a whole number of years still round-trips, because
    // `loanDraftToInput` multiplies back by 12 and rounds.
    years: String(loan.termMonths / 12),
    paidInstallments: String(loan.paidInstallments),
    payDay: payDay ?? 1,
  };
}

/** Convert a validated draft into the shape `addLoan` expects. */
export function loanDraftToInput(draft: LoanDraft, fallbackColor: string): Omit<NewLoan, 'id'> {
  const termMonths = Math.round(Number.parseFloat(draft.years) * 12);
  // Clamp paid count to [0, term]; a blank field means a brand-new loan.
  const paid = Math.max(0, Math.min(termMonths, Math.round(Number.parseFloat(draft.paidInstallments) || 0)));
  return {
    name: draft.name.trim(),
    kind: draft.kind,
    bankId: draft.bankId,
    principalMinor: parseAmount(draft.amount) ?? 0,
    annualRatePct: Number.parseFloat(draft.rate),
    interestMethod: draft.interestMethod,
    termMonths,
    // Back-date the start so "paid installments" months have already elapsed —
    // this keeps the schedule's paid/remaining split correct without a separate
    // per-installment ledger.
    //
    // Built from year/month/day rather than `setMonth` on today: on the 31st,
    // "one month back" overflowed into the wrong month, and that month is what
    // `paidSinceAdded` counts new payments from. The day is the pay day,
    // clamped to the month's length (the 30th in February is the 28th/29th).
    startDate: (() => {
      const today = new Date();
      const monthStart = new Date(today.getFullYear(), today.getMonth() - paid, 1);
      const lastDay = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
      const day = draft.payDay >= 1 ? Math.min(draft.payDay, lastDay) : Math.min(today.getDate(), lastDay);
      return new Date(monthStart.getFullYear(), monthStart.getMonth(), day, 12);
    })(),
    paidInstallments: paid,
    color: fallbackColor,
    isActive: true,
  };
}
