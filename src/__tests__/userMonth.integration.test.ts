import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { bankCheck } from '~/features/accounts/logic/ledgerStatement';

/**
 * One month used the way the user really uses Dayly (2026-11-29 device data):
 * a $2,500 salary by SWIFT into DFCC USD, interest on three accounts, card
 * purchases, an ATM withdrawal and a cash deposit at NSB, CEFTS transfers with
 * their 25-rupee fees, a transfer in from someone else, and money moved from
 * NDB to DFCC to cover the loan. Every message is in the bank's own format,
 * delivered through the real Shortcuts inbox and confirmed the way the user
 * confirms it — including the choices the user actually made (the salary
 * filed under "Interest / dividends").
 *
 * At the end every account must equal what the bank last said, the month's
 * income must be the salary once plus interest, and spending must be exactly
 * the purchases, fees and cash — never a transfer between the user's own
 * accounts, never money coming in.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let INBOX: string;
const S = () => store.useAppStore.getState();
const ids: Record<string, string> = {};

const view = (nickname: string) => selectors.selectCardViews(S()).find((v) => v.card.nickname === nickname)!;
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const line = (id: string) =>
  selectors
    .selectCategoryViews(S())
    .flatMap((v) => v.subcategories)
    .find((l) => l.id === id);

function deliver(...messages: string[]) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, messages.join('\n---\n') + '\n');
  S().drainSmsInbox();
  S().pruneSmsQueue();
  S().loadSmsDrafts();
}
const draft = (fragment: string) => {
  const found = S().smsDrafts.filter((d) => d.parsed.raw.includes(fragment));
  return found[0];
};
/** Confirm the draft for a message, on the line the user picks (or what the app suggests). */
function confirm(fragment: string, subcategoryId?: string) {
  const d = draft(fragment);
  expect(d, `a draft for "${fragment}"`).toBeTruthy();
  S().confirmDraft(d.id, subcategoryId ? { subcategoryId } : undefined);
}

const ndb = (body: string) => `${body} Call 94112448888 for info`;
const nsb = (body: string) => `Dear MR M N LAHIRU DILSHAN,${body}Thank you for banking with us.Call Centre 1972.`;
const dfcc = (body: string) => `${body} If unauthorized call 0112350035.`;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-01T08:00:00'));
  const client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-11');

  const createdAt = new Date('2026-10-01T08:00:00');
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt } as never);
  S().addCard({ nickname: 'Savings', bankId: 'nsb', bankName: 'National Savings Bank', isCard: false, last4: '5891', sortOrder: 1, createdAt } as never);
  S().addCard({
    nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false,
    accountNumber: '102060635584', last4: '5584',
    foreignAccountNumber: '102007417427', foreignLast4: '7427', foreignCurrency: 'USD',
    sortOrder: 2, createdAt,
  } as never);

  // The salary as the user declared it: $2,500 at the planned rate of 300.
  S().addIncome({ name: 'Salary', amountMinor: rs(750_000), cardId: card('Salary').id, foreignAmount: 2500, foreignRate: 300, isActive: true, sortOrder: 0 } as never);

  const income = S().categories.find((c) => /income/i.test(c.name))?.id
    ?? S().addCategory({ name: 'Income', cardId: null, icon: 'albums-outline', dueDay: 1 } as never).id;
  const add = (key: string, name: string, categoryId: string, extra: Record<string, unknown> = {}) => {
    S().addSubcategory({ name, categoryId, plannedMinor: 0, frequency: 'ongoing', ...extra } as never);
    ids[key] = S().subcategories.find((s) => s.name === name)!.id;
  };
  add('interest', 'Interest / dividends', income, { type: 'income' });
  add('transfersIn', 'Bank transfers in', income, { type: 'income' });

  const living = S().addCategory({ name: 'Living', cardId: card('Online').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  add('mobile', 'Mobile / phone bill', living, { plannedMinor: rs(1_000), frequency: 'monthly' });
  add('groceries', 'Groceries (home food)', living);
  add('family', 'Family', living);
  // Clothing sits in a category paid from SALARY — the shape that sent a Savings purchase to the wrong account.
  const shopping = S().addCategory({ name: 'Shopping', cardId: card('Salary').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  add('clothing', 'Clothing', shopping);
  const cash = S().addCategory({ name: 'Cash', cardId: card('Savings').id, icon: 'albums-outline', dueDay: 1 } as never).id;
  add('cash', 'Cash / pocket money', cash);
  const fees = S().addCategory({ name: 'Bank & fees', cardId: null, icon: 'albums-outline', dueDay: 1 } as never).id;
  add('charges', 'Bank charges', fees);
  const debt = S().addCategory({ name: 'Debt', cardId: card('Salary').id, icon: 'albums-outline', dueDay: 30 } as never).id;
  add('loan', 'DFCC Personal loan', debt, { plannedMinor: rs(158_347), frequency: 'monthly', dueDay: 30 });

  // Opening balances, as the bank stated them on 1 November.
  S().setAccountBalance(card('Online').id, rs(200_000));
  S().setAccountBalance(card('Savings').id, rs(300_000));
  S().setAccountBalance(card('Salary').id, rs(1_000));
  // The USD leg's own opening — SMS balances no longer set it (2026-11-30).
  S().setAccountBalance(card('Salary').id, rs(5_912.67), 'foreign');
  vi.setSystemTime(new Date('2026-11-30T21:00:00'));
});

describe('a month of real use', () => {
  it('NDB: phone bill, groceries, a transfer out with its fee, money in, interest', () => {
    deliver(
      ndb('LKR 385.00 debited from AC XXXXXXXX6796 as POS TXN on 02 Nov 2026 04:49 at Dialog Axiata PLC Colombo 02. Avl Bal 199,615.00'),
      ndb('LKR 7,587.82 debited from AC XXXXXXXX6796 as POS TXN on 03 Nov 2026 11:50 at KEELLS SUPER . SINHARAMULKELANIYA. Avl Bal 192,027.18'),
      ndb('LKR 5,245.00 debited from AC XXXXXXXX6796 on 08 Nov 2026 18:45 as CEFTS Outward Transfer. Avl Bal 186,782.18'),
      ndb('LKR 25.00 debited from AC XXXXXXXX6796 on 08 Nov 2026 18:45 as CEFTS Transfer Charges. Avl Bal 186,757.18'),
      ndb('LKR 7,674.71 credited to AC XXXXXXXX6796 on 11 Nov 2026 15:21 as Slips Inward Transfer. Avl Bal 194,431.89'),
      ndb('LKR 306.54 credited to AC XXXXXXXX6796 on 29 Nov 2026 19:03 as Interest - Capitalise. Avl Bal 194,738.43'),
    );
    confirm('Dialog Axiata', ids.mobile);
    confirm('KEELLS SUPER', ids.groceries);
    confirm('5,245.00', ids.family);
    confirm('CEFTS Transfer Charges', ids.charges);
    confirm('Slips Inward', ids.transfersIn);
    confirm('Interest - Capitalise', ids.interest);
    expect(view('Online').balanceMinor).toBe(rs(194_738.43));
  });

  it('NSB: cash out, a cash deposit, a purchase on a line paid from another account', () => {
    deliver(
      nsb('LKR 4,900.00 Debited from your A/c XXXXXXXX5891 on 06/11/2026 at 10:45.AvlBal LKR 295,100.00. @ HELA TEXTILE RM KELANIYA. ATM LankaPay Cash Withdrawal.'),
      nsb('LKR 15,000.00 Credited to your A/c XXXXXXXX5891 on 11/11/2026 at 11:00.AvlBal LKR 310,100.00.Transaction ATM Cash Deposit.'),
      nsb('LKR 2,570.00 Debited from your A/c XXXXXXXX5891 on 14/11/2026 at 21:26.AvlBal LKR 307,530.00. @ NOLIMIT KIRIBATHGODA. ATM POS Transaction.'),
    );
    confirm('4,900.00', ids.cash);
    confirm('ATM Cash Deposit', ids.transfersIn);
    confirm('NOLIMIT', ids.clothing);
    expect(view('Savings').balanceMinor).toBe(rs(307_530));
    // The purchase must not touch Salary just because Clothing's category is paid from it.
    expect(view('Salary').balanceMinor).toBe(rs(1_000));
  });

  it('DFCC: the salary by SWIFT (filed under interest, as the user did), USD and LKR interest', () => {
    deliver(
      dfcc('Your A/C No: ********7427 is credited with USD2,500.00 on 26 NOV 2026 ref: Inward SWIFT Payment. Your bal is USD8,412.67.'),
      dfcc('Your A/C No: ********7427 is credited with USD6.47 on 27 NOV 2026 ref: Interest Capitalise. Your bal is USD8,419.14.'),
      dfcc('Your A/C No: ********5584 is credited with LKR3.27 on 27 NOV 2026 ref: Interest Capitalise. Your bal is LKR1,003.27.'),
    );
    confirm('Inward SWIFT', ids.interest);
    confirm('USD6.47', ids.interest);
    confirm('LKR3.27', ids.interest);
    expect(view('Salary').foreignLeg!.balanceMinor).toBe(rs(8_419.14));
    expect(view('Salary').balanceMinor).toBe(rs(1_003.27));
  });

  it('money moved NDB → DFCC to cover the loan, then the loan is paid', () => {
    deliver(
      ndb('LKR 157,309.00 debited from AC XXXXXXXX6796 on 29 Nov 2026 20:10 as CEFTS Outward Transfer. Avl Bal 37,429.43'),
      ndb('LKR 25.00 debited from AC XXXXXXXX6796 on 29 Nov 2026 20:10 as CEFTS Transfer Charges. Avl Bal 37,404.43'),
      dfcc('Your A/C No: ********5584 is credited with LKR157,309.00 on 29 NOV 2026 ref: Transfer Credit-MobileBanking. Your bal is LKR158,312.27.'),
    );
    // The two halves of the move pair up on their own; only the fee waits.
    expect(draft('157,309.00 debited')).toBeUndefined();
    expect(draft('LKR157,309.00')).toBeUndefined();
    confirm('29 Nov 2026 20:10 as CEFTS Transfer Charges', ids.charges);
    expect(view('Online').balanceMinor).toBe(rs(37_404.43));
    expect(view('Salary').balanceMinor).toBe(rs(158_312.27));

    deliver(dfcc('Your A/C No: ********5584 is debited with LKR157,308.38 on 30 NOV 2026 ref: Loan Repayment. Your bal is LKR1,003.89.'));
    confirm('Loan Repayment', ids.loan);
    expect(view('Salary').balanceMinor).toBe(rs(1_003.89));
  });

  it('a fee refunded, a message delivered twice, a transfer the user dismissed', () => {
    deliver(ndb('A reversal for CEFTS Transfer Charges of LKR 25.00 credited to AC XXXXXXXX6796 on 30 Nov 2026 10:00. Avl Bal 37,429.43'));
    confirm('A reversal', ids.charges);
    // The Shortcut re-sends an old message: nothing new to confirm, nothing counted twice.
    deliver(ndb('LKR 385.00 debited from AC XXXXXXXX6796 as POS TXN on 02 Nov 2026 04:49 at Dialog Axiata PLC Colombo 02. Avl Bal 199,615.00'));
    expect(draft('Dialog Axiata')).toBeUndefined();
    deliver(ndb('LKR 6,000.00 debited from AC XXXXXXXX6796 on 30 Nov 2026 12:00 as CEFTS Outward Transfer. Avl Bal 31,429.43'));
    S().dismissDraft(draft('6,000.00').id);
    // Dismissed = not recorded. Matched to the bank (the default), the balance
    // is the bank's 31,429.43 — and the check still names the 6,000 the
    // records are missing, so it is not silently absorbed.
    expect(view('Online').balanceMinor).toBe(rs(31_429.43));
    const online = S().cards.find((c) => c.nickname === 'Online')!;
    const check = bankCheck(
      selectors.selectAccountLedgers(S()).get(online.id)!,
      (S().history.checkpoints ?? []).filter((cp) => cp.cardId === online.id && !cp.leg),
    )!;
    expect(check.gapMinor).toBe(-rs(6_000));
  });

  it('every account ends where its recorded transactions put it', () => {
    // The bank says 31,429.43; matched, so that is the figure.
    expect(view('Online').balanceMinor).toBe(rs(31_429.43));
    expect(view('Savings').balanceMinor).toBe(rs(307_530));
    expect(view('Salary').balanceMinor).toBe(rs(1_003.89));
    expect(view('Salary').foreignLeg!.balanceMinor).toBe(rs(8_419.14));
    expect(S().smsDrafts).toHaveLength(0);
  });

  it('income is the salary once, plus interest — never money moved in', () => {
    S().setPeriod('2026-11');
    const nov = S().history.transactions.filter((t) => t.period === '2026-11');
    const swift = nov.find((t) => t.name.includes('SWIFT'))!.amountMinor;
    const interest = nov
      .filter((t) => t.subcategoryId === ids.interest && !t.name.includes('SWIFT'))
      .reduce((sum, t) => sum + t.amountMinor, 0);
    expect(selectors.selectTotalIncome(S())).toBe(Math.max(rs(750_000), swift) + interest);
  });

  it('spending is the purchases, fees (net of the refund), cash and the loan — never the move', () => {
    const spent =
      rs(385) + rs(7_587.82) + rs(5_245) + rs(25) + rs(25) - rs(25) + rs(4_900) + rs(2_570) + rs(157_308.38);
    expect(selectors.selectBoardTotals(S()).paidMinor).toBe(spent);
    expect(line(ids.clothing)?.actualMinor).toBe(rs(2_570));
    expect(line(ids.charges)?.actualMinor).toBe(rs(25));
  });
});
