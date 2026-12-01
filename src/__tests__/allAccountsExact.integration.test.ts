import './harness/nativeMocks';
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Every account the user holds, to the cent, against an independent bank.
 *
 * Opening balances are typed into each account (rupee, the USD side of the
 * dual-currency Salary account, and what is OWED on the Amex card). Then two
 * months of real life go through the real store, the real Shortcuts inbox
 * drain and a real SQLite database: Smart Detect purchases, hand-typed cash,
 * LKR and USD interest, the tax on it, a USD SWIFT credit, freelance income,
 * an own-account transfer, bank fees, card purchases and paying the card (the
 * bank's debit AND the card issuer's "Thank you for your payment").
 *
 * Message formats are verbatim from the user's phone; only amounts, dates and
 * balances change. Each alert states the balance the BANK holds after it, so
 * the app's own arithmetic is checked twice per step:
 *
 *   1. every balance on the Accounts screen equals the bank's;
 *   2. the app never had to "snap" to a bank figure — no adjustment line in
 *      any statement. A wrong amount, a double count or a missed payment would
 *      be hidden by the bank's balance otherwise; this makes it fail.
 */

const rs = (rupees: number) => Math.round(rupees * 100);

let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let INBOX: string;
const S = () => store.useAppStore.getState();
const ids: Record<string, string> = {};

const BALANCES = ['Salary', 'Salary USD', 'Online', 'Expenses', 'Amex'] as const;
type Balance = (typeof BALANCES)[number];

/** The bank's own figures — the oracle. Minor units; Amex is negative when owed. */
const bank: Record<Balance, number> = { Salary: 0, 'Salary USD': 0, Online: 0, Expenses: 0, Amex: 0 };
const debit = (account: Balance, major: number) => (bank[account] -= rs(major));
const credit = (account: Balance, major: number) => (bank[account] += rs(major));

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
const grouped = (minor: number) =>
  (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The bank's balance for an account, as its alert prints it. */
const bal = (account: Balance) => grouped(bank[account]);

function appBalances(): Record<Balance, number> {
  const views = selectors.selectCardViews(S());
  const view = (nickname: string) => views.find((v) => v.card.nickname === nickname)!;
  return {
    Salary: view('Salary').balanceMinor,
    'Salary USD': view('Salary').foreignLeg!.balanceMinor,
    Online: view('Online').balanceMinor,
    Expenses: view('Expenses').balanceMinor,
    Amex: view('Amex').balanceMinor,
  };
}

/** Every adjustment the ledger booked that was not the user's typed opening. */
function snaps(): string[] {
  const out: string[] = [];
  for (const ledger of selectors.selectAccountLedgers(S()).values()) {
    for (const m of ledger.movements) {
      if (m.kind === 'adjustment' && m.label !== 'Set to your balance') {
        out.push(`${ledger.cardId}: ${m.label} ${m.amountMinor / 100}`);
      }
    }
  }
  return out;
}

/** What every step ends with. */
function exact(step: string) {
  const app = appBalances();
  if (process.env.MM_TRACE) appendFileSync(process.env.MM_TRACE, JSON.stringify({ step, app, bank }) + '\n');
  expect(app, step).toEqual(bank);
  expect(snaps(), `${step}: the app had to snap to the bank`).toEqual([]);
}

/** A bank SMS through the Shortcuts inbox, then the full detection cycle. */
function deliver(...messages: string[]) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, messages.join('\n---\n') + '\n');
  S().syncSmsNow();
}

function draft(fragment: string) {
  S().loadSmsDrafts();
  const found = S().smsDrafts.filter((d) => d.parsed.raw.includes(fragment));
  expect(found.length, `Smart Detect drafts containing "${fragment}"`).toBe(1);
  return found[0];
}
const noDraft = (fragment: string) => {
  S().loadSmsDrafts();
  expect(S().smsDrafts.filter((d) => d.parsed.raw.includes(fragment)), `"${fragment}" still in Smart Detect`).toEqual([]);
};

const ndb = (body: string) => `${body} Call 94112448888 for info`;
const hnb = (amount: string, date: string, time: string, shop: string) =>
  `Dear MR M N LAHIRU DILSHAN,LKR ${amount} Debited from your A/c XXXXXXXX4150 on ${date} at ${time}.AvlBal LKR ${bal('Expenses')}. @ ${shop}. ATM POS Transaction.Thank you for banking with us.Call Centre 1972.`;
const dfcc = (tail: string, verb: 'credited' | 'debited', amount: string, date: string, ref: string, balance: string) =>
  `Your A/C No: ********${tail} is ${verb} with ${amount} on ${date} ref: ${ref}. Your bal is ${balance}. If unauthorized call 0112350035.`;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at('2026-11-01T08:00:00');
  const client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-11');

  const createdAt = new Date('2026-11-01T08:00:00');
  S().addCard({
    nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false,
    accountNumber: '102060635584', last4: '5584',
    foreignAccountNumber: '102007417427', foreignLast4: '7427', foreignCurrency: 'USD',
    sortOrder: 0, createdAt,
  } as never);
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 1, createdAt } as never);
  S().addCard({ nickname: 'Expenses', bankId: 'hnb', bankName: 'Hatton National Bank', isCard: false, accountNumber: '138020174150', last4: '4150', sortOrder: 2, createdAt } as never);
  S().addCard({ nickname: 'Amex', bankId: 'ntb', bankName: 'Nations Trust Bank', isCard: true, last4: '3055', sortOrder: 3, createdAt } as never);

  const category = (name: string, cardName: string | null) =>
    S().addCategory({ name, cardId: cardName ? card(cardName).id : null, icon: 'albums-outline', dueDay: 1 } as never).id;
  const add = (key: string, name: string, categoryId: string, planned: number, frequency: string, extra: Record<string, unknown> = {}) => {
    S().addSubcategory({ name, categoryId, plannedMinor: rs(planned), frequency, ...extra } as never);
    ids[key] = S().subcategories.find((s) => s.name === name)!.id;
  };
  const food = category('Food', 'Expenses');
  const debt = category('Debt', 'Online');
  const fees = category('Bank & fees', null);
  const income = category('Income', 'Online');
  add('groceries', 'Groceries', food, 60_000, 'ongoing');
  add('eating', 'Eating out & delivery', food, 15_000, 'ongoing');
  add('amex', 'Amex card', debt, 30_000, 'monthly');
  add('charges', 'Bank charges', fees, 0, 'ongoing');
  add('interest', 'Interest / dividends', income, 0, 'ongoing', { type: 'income' });
  add('freelance', 'Freelance', income, 0, 'ongoing', { type: 'income' });
});

afterAll(() => vi.useRealTimers());

describe('November', () => {
  it('starts every balance at what the bank and the card statement show', () => {
    S().setAccountBalance(card('Salary').id, rs(120_000));
    S().setAccountBalance(card('Salary').id, rs(5_000), 'foreign');
    S().setAccountBalance(card('Online').id, rs(50_000));
    S().setAccountBalance(card('Expenses').id, rs(15_000));
    // The card form asks what is OWED; owing 20,000 is a −20,000 balance.
    S().setAccountBalance(card('Amex').id, -rs(20_000));
    credit('Salary', 120_000);
    credit('Salary USD', 5_000);
    credit('Online', 50_000);
    credit('Expenses', 15_000);
    debit('Amex', 20_000);
    exact('opening balances');
  });

  it('a Smart Detect grocery shop on the debit card', () => {
    at('2026-11-02T18:20:00');
    debit('Expenses', 4_250.75);
    deliver(hnb('4,250.75', '02/11/2026', '18:12', 'KEELLS SUPER KELANIYA'));
    S().confirmDraft(draft('4,250.75').id, { subcategoryId: ids.groceries });
    exact('Keells on Expenses');
  });

  it('cash lunch typed in by hand', () => {
    at('2026-11-03T13:00:00');
    S().addTransaction({ subcategoryId: ids.eating, name: 'Lunch', amountMinor: rs(1_800), date: new Date() });
    debit('Expenses', 1_800);
    exact('cash lunch');
  });

  it('two purchases on the Amex card raise what is owed', () => {
    at('2026-11-04T20:00:00');
    S().addTransaction({ subcategoryId: ids.groceries, name: 'Cargills', amountMinor: rs(6_400.5), date: new Date(), cardId: card('Amex').id });
    S().addTransaction({ subcategoryId: ids.eating, name: 'Pizza', amountMinor: rs(3_150), date: new Date(), cardId: card('Amex').id });
    debit('Amex', 6_400.5);
    debit('Amex', 3_150);
    exact('Amex purchases');
  });

  it('freelance income lands in Online', () => {
    at('2026-11-05T10:00:00');
    credit('Online', 85_000);
    deliver(ndb(`LKR 85,000.00 credited to AC XXXXXXXX6796 on 05 Nov 2026 09:58 as CEFTS Inward Transfer. Avl Bal ${bal('Online')}`));
    S().confirmDraft(draft('85,000.00').id, { subcategoryId: ids.freelance });
    exact('freelance');
  });

  it('a bank fee, recognised as Bank charges', () => {
    at('2026-11-06T11:00:00');
    debit('Online', 25);
    deliver(ndb(`LKR 25.00 debited from AC XXXXXXXX6796 on 06 Nov 2026 10:55 as CEFTS Transfer Charges. Avl Bal ${bal('Online')}`));
    const fee = draft('CEFTS Transfer Charges');
    expect(fee.subcategoryId).toBe(ids.charges);
    S().confirmDraft(fee.id);
    exact('fee');
  });

  it('LKR interest on Online, and the tax withheld on it', () => {
    at('2026-11-08T19:10:00');
    credit('Online', 306.54);
    deliver(ndb(`LKR 306.54 credited to AC XXXXXXXX6796 on 08 Nov 2026 19:03 as Interest - Capitalise. Avl Bal ${bal('Online')}`));
    const interest = draft('306.54');
    expect(interest.subcategoryId).toBe(ids.interest);
    S().confirmDraft(interest.id);
    debit('Online', 30.65);
    deliver(ndb(`LKR 30.65 debited from AC XXXXXXXX6796 on 08 Nov 2026 19:04 as Debit Arrangement. Avl Bal ${bal('Online')}`));
    const tax = draft('Debit Arrangement');
    expect(tax.subcategoryId).toBe(ids.interest);
    S().confirmDraft(tax.id);
    exact('LKR interest net of tax');
  });

  it('LKR interest on Salary (DFCC prints no time)', () => {
    at('2026-11-09T09:00:00');
    credit('Salary', 3.27);
    deliver(dfcc('5584', 'credited', 'LKR3.27', '08 NOV 2026', 'Interest Capitalise', `LKR${bal('Salary')}`));
    S().confirmDraft(draft('LKR3.27').id, { subcategoryId: ids.interest });
    exact('DFCC LKR interest');
  });

  it('USD interest stays USD, on the USD side only', () => {
    at('2026-11-10T09:00:00');
    credit('Salary USD', 5.51);
    deliver(dfcc('7427', 'credited', 'USD5.51', '09 NOV 2026', 'Interest Capitalise', `USD${bal('Salary USD')}`));
    S().confirmDraft(draft('USD5.51').id, { subcategoryId: ids.interest });
    exact('USD interest');
  });

  it('a USD SWIFT payment lands on the USD side', () => {
    at('2026-11-12T09:00:00');
    credit('Salary USD', 2_500);
    deliver(dfcc('7427', 'credited', 'USD2,500.00', '11 NOV 2026', 'Inward SWIFT Payment', `USD${bal('Salary USD')}`));
    S().confirmDraft(draft('USD2,500.00').id, { subcategoryId: ids.freelance });
    exact('USD SWIFT');
  });

  it('moving money between own accounts is a move, not spending or income', () => {
    at('2026-11-14T10:00:00');
    debit('Salary', 40_000);
    credit('Online', 40_000);
    deliver(
      dfcc('5584', 'debited', 'LKR40,000.00', '14 NOV 2026', 'Transfer Debit', `LKR${bal('Salary')}`),
      ndb(`LKR 40,000.00 credited to AC XXXXXXXX6796 on 14 Nov 2026 09:58 as CEFTS Inward Transfer. Avl Bal ${bal('Online')}`),
    );
    noDraft('40,000.00');
    exact('own transfer');
  });

  it('paying the Amex: the bank’s debit and the issuer’s receipt are ONE payment', () => {
    at('2026-11-25T20:00:00');
    debit('Online', 29_550.5);
    credit('Amex', 29_550.5);
    deliver(
      ndb(`LKR 29,550.50 debited from AC XXXXXXXX6796 on 25 Nov 2026 19:36 as CEFTS Outward Transfer. Avl Bal ${bal('Online')}`),
      'Thank you for your payment of LKR 29,550.50 made to Card # 376657*****3055 on 25-11-2026.',
    );
    // Only one of the two is left to log.
    S().loadSmsDrafts();
    const left = S().smsDrafts.filter((d) => d.parsed.raw.includes('29,550.50'));
    expect(left).toHaveLength(1);
    S().confirmDraft(left[0].id, { subcategoryId: ids.amex });
    // The line learned which card it pays.
    expect(S().subcategories.find((s) => s.id === ids.amex)!.paysCardId).toBe(card('Amex').id);
    exact('Amex paid');
  });
});

describe('December', () => {
  it('another Amex purchase', () => {
    at('2026-12-03T19:00:00');
    S().setPeriod('2026-12');
    S().addTransaction({ subcategoryId: ids.groceries, name: 'Keells', amountMinor: rs(12_345.67), date: new Date(), cardId: card('Amex').id });
    debit('Amex', 12_345.67);
    exact('December Amex purchase');
  });

  it('the next card payment is logged on the Amex line by itself — no review needed', () => {
    at('2026-12-20T21:00:00');
    debit('Online', 20_000);
    credit('Amex', 20_000);
    deliver(
      'Thank you for your payment of LKR 20,000.00 made to Card # 376657*****3055 on 20-12-2026.',
      ndb(`LKR 20,000.00 debited from AC XXXXXXXX6796 on 20 Dec 2026 20:41 as CEFTS Outward Transfer. Avl Bal ${bal('Online')}`),
    );
    S().loadSmsDrafts();
    // The card's account is linked to the Amex line, so it is 95%+ sure: logged
    // without waiting in Smart Detect (see `autoConfirmSure`).
    expect(S().smsDrafts.filter((d) => d.parsed.raw.includes('20,000.00'))).toHaveLength(0);
    const logged = [...S().history.transactions, ...[]].filter(
      (t) => t.subcategoryId === ids.amex && t.deletedAt == null && t.amountMinor === rs(20_000) && t.period === '2026-12',
    );
    const ticked = S().history.states.filter((st) => st.subcategoryId === ids.amex && st.period === '2026-12' && st.status === 'paid');
    expect(logged.length + ticked.length).toBe(1);
    exact('December Amex paid');
  });

  it('a refund on the debit card comes back to Expenses', () => {
    at('2026-12-22T12:00:00');
    S().addTransaction({ subcategoryId: ids.groceries, name: 'Keells refund', amountMinor: -rs(1_250), date: new Date() });
    credit('Expenses', 1_250);
    exact('refund');
  });

  it('ends with every balance hand-computed', () => {
    // Worked out on paper from the steps above, independent of `bank`.
    expect(appBalances()).toEqual({
      Salary: rs(120_000 + 3.27 - 40_000), // 80,003.27
      'Salary USD': rs(5_000 + 5.51 + 2_500), // 7,505.51
      Online: rs(50_000 + 85_000 - 25 + 306.54 - 30.65 + 40_000 - 29_550.5 - 20_000), // 125,700.39
      Expenses: rs(15_000 - 4_250.75 - 1_800 + 1_250), // 10,199.25
      Amex: -rs(20_000 + 6_400.5 + 3_150 - 29_550.5 + 12_345.67 - 20_000), // owes 12,345.67
    });
    expect(snaps()).toEqual([]);
  });
});
