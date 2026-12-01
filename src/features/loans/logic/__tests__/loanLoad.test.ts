import { describe, expect, it } from 'vitest';
import { loanLoad } from '~/features/loans/logic/loanLoad';

describe('loanLoad', () => {
  it('is unknown with no income', () => {
    expect(loanLoad({ installmentsMinor: 5000, incomeMinor: 0 })).toEqual({ load: 'unknown', pct: null });
  });

  it('grades by share of income', () => {
    expect(loanLoad({ installmentsMinor: 19_000, incomeMinor: 100_000 })).toEqual({ load: 'light', pct: 19 });
    expect(loanLoad({ installmentsMinor: 20_000, incomeMinor: 100_000 })).toEqual({ load: 'watch', pct: 20 });
    expect(loanLoad({ installmentsMinor: 39_000, incomeMinor: 100_000 })).toEqual({ load: 'watch', pct: 39 });
    expect(loanLoad({ installmentsMinor: 40_000, incomeMinor: 100_000 })).toEqual({ load: 'heavy', pct: 40 });
    expect(loanLoad({ installmentsMinor: 150_000, incomeMinor: 100_000 })).toEqual({ load: 'heavy', pct: 150 });
  });
});
