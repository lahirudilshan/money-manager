/**
 * How heavy the monthly loan installments are against the salary.
 *
 * The ratio is the debt-to-income share lenders use: everything the loans take
 * each month over everything that comes in. Bands follow the common guidance —
 * under a fifth is comfortable, up to two fifths needs watching, beyond that
 * the debt is crowding out the rest of the plan.
 */
export type LoanLoad = 'light' | 'watch' | 'heavy' | 'unknown';

export const LOAN_LOAD_THRESHOLDS = { watch: 20, heavy: 40 } as const;

export function loanLoad(params: { installmentsMinor: number; incomeMinor: number }): {
  load: LoanLoad;
  /** Whole-percent share of income, or null with no income on record. */
  pct: number | null;
} {
  const { installmentsMinor, incomeMinor } = params;
  if (incomeMinor <= 0) return { load: 'unknown', pct: null };

  const pct = Math.round((Math.max(0, installmentsMinor) / incomeMinor) * 100);
  if (pct >= LOAN_LOAD_THRESHOLDS.heavy) return { load: 'heavy', pct };
  if (pct >= LOAN_LOAD_THRESHOLDS.watch) return { load: 'watch', pct };
  return { load: 'light', pct };
}
