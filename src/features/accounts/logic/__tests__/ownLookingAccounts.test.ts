import { describe, expect, it } from 'vitest';
import { parseSms } from '~/features/sms/logic/smsParser';
import { accountFragmentOf } from '~/features/sms/logic/accountMasks';
import { ownLookingAccounts } from '../ownLookingAccounts';

const dfcc = (acct: string, dir: 'debited' | 'credited', amount: string, ref: string) =>
  `Your A/C No: ********${acct} is ${dir} with LKR${amount} on 30 NOV 2026 ref: ${ref}. Your bal is LKR1.00. If unauthorized call 0112350035`;

const run = (foreign: string[], owned: string[]) =>
  ownLookingAccounts({
    foreign: foreign.map((raw) => ({ raw })),
    owned: owned.map((raw) => ({ raw })),
    parse: parseSms,
    ownerOf: (sms) => (accountFragmentOf(sms).endsWith('5584') ? 'dfcc-5584' : null),
    tailOf: (sms) => accountFragmentOf(sms).replace(/\D/g, '').slice(-4) || null,
  });

describe('ownLookingAccounts', () => {
  it('money out of ...7068 that lands in the user\'s account, twice, is theirs', () => {
    const out = run(
      [dfcc('7068', 'debited', '158,347.00', 'Transfer Debit'), dfcc('7068', 'debited', '158,350.00', 'Transfer Debit')],
      [dfcc('5584', 'credited', '158,347.00', 'Transfer Credit-MobileBanking'), dfcc('5584', 'credited', '158,350.00', 'Transfer Credit-MobileBanking')],
    );
    expect(out).toEqual([{ tail: '7068', mirrors: 2, sameBankAs: 'dfcc-5584' }]);
  });
  it('one mirror is not proof', () => {
    expect(run([dfcc('7068', 'debited', '158,347.00', 'Transfer Debit')], [dfcc('5584', 'credited', '158,347.00', 'Transfer Credit')])).toEqual([]);
  });
});
