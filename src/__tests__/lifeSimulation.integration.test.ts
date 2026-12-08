import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * LIFE SIMULATION — five different people, three months each, day by day.
 *
 * Each person sets the app up the way onboarding does (accounts, a plan with
 * income + bills + budgets, opening balances), then lives Sep–Nov 2026 the way
 * THEY use the app:
 *
 *   - Lahiru   — SMS for everything (NDB, NSB, DFCC LKR+USD, HNB); a USD salary
 *                landing anywhere from the 23rd to the 1st; two loans due the
 *                30th, one paid late; moves between his own accounts; interest.
 *   - Kasun    — 23, one Commercial Bank account (no SMS support): types every
 *                payment, ticks bills with the amount, salary for THIS month.
 *   - Nadeesha — family on HNB + NDB: two salaries for next month, rent paid
 *                early, a credit card she spends on and pays off.
 *   - Ravi     — freelancer on NSB: irregular income, one shop split in two.
 *   - Sumana   — 66, retired, BOC (no SMS support): pension one month late,
 *                ticks bills paid without typing amounts.
 *
 * A model keeps the TRUE balance of every account and the TRUE figure of every
 * budget line in the month the person MEANS. After EVERY day the app must
 * agree to the cent on every line in every month touched, and leave nothing
 * waiting in Smart Detect. At every month end: SPENT / INCOME / PLANNED on that
 * month's dashboard and every account balance. At the end: no unexplained
 * balance "snap", and each loan paid three more installments.
 *
 * When the app files an early/late payment it asks in NEEDS YOU; the person
 * answers with the month they mean, as they would on the phone.
 */

const rs = (rupees: number) => Math.round(rupees * 100);
const money = (minor: number) =>
  (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = (n: number) => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pk = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const shift = (period: string, n: number) => {
  const [y, m] = period.split('-').map(Number);
  return pk(new Date(y, m - 1 + n, 1));
};
const MONTHS = ['2026-09', '2026-10', '2026-11'] as const;
const USD_RATE = 300;

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Bank message formats (real ones the parser knows) ──────────────────────
const ndbAt = (d: Date) => `${pad(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const nsbAt = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dfccAt = (d: Date) => `${pad(d.getDate())} ${MON[d.getMonth()].toUpperCase()} ${d.getFullYear()}`;
const hnbAt = (d: Date) => `Date:${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)},Time:${pad(d.getHours())}:${pad(d.getMinutes())}`;
const NDB = {
  pos: (a: number, d: Date, shop: string, bal: number) => `LKR ${money(a)} debited from AC XXXXXXXX6796 as POS TXN on ${ndbAt(d)} at ${shop}. Avl Bal ${money(bal)} Call 94112448888 for info`,
  out: (a: number, d: Date, bal: number) => `LKR ${money(a)} debited from AC XXXXXXXX6796 on ${ndbAt(d)} as CEFTS Outward Transfer. Avl Bal ${money(bal)} Call 94112448888 for info`,
  fee: (d: Date, bal: number) => `LKR 25.00 debited from AC XXXXXXXX6796 on ${ndbAt(d)} as CEFTS Transfer Charges. Avl Bal ${money(bal)} Call 94112448888 for info`,
  in: (a: number, d: Date, bal: number) => `LKR ${money(a)} credited to AC XXXXXXXX6796 on ${ndbAt(d)} as CEFTS Inward Transfer. Avl Bal ${money(bal)} Call 94112448888 for info`,
  interest: (a: number, d: Date, bal: number) => `LKR ${money(a)} credited to AC XXXXXXXX6796 on ${ndbAt(d)} as Interest - Capitalise. Avl Bal ${money(bal)} Call 94112448888 for info`,
};
const nsb = (body: string) => `Dear MR M N LAHIRU DILSHAN,${body}Thank you for banking with us.Call Centre 1972.`;
const NSB = {
  pos: (a: number, d: Date, shop: string, bal: number) => nsb(`LKR ${money(a)} Debited from your A/c XXXXXXXX5891 on ${nsbAt(d)}.AvlBal LKR ${money(bal)}. @ ${shop}. ATM POS Transaction.`),
  deposit: (a: number, d: Date, bal: number) => nsb(`LKR ${money(a)} Credited to your A/c XXXXXXXX5891 on ${nsbAt(d)}.AvlBal LKR ${money(bal)}.Transaction ATM Cash Deposit.`),
};
const DFCC = {
  lkrIn: (a: number, d: Date, bal: number) => `Your A/C No: ********5584 is credited with LKR${money(a)} on ${dfccAt(d)} ref: Transfer Credit-MobileBanking. Your bal is LKR${money(bal)}. If unauthorized call 0112350035`,
  swift: (usd: number, d: Date, bal: number) => `Your A/C No: ********7427 is credited with USD${money(usd)} on ${dfccAt(d)} ref: Inward SWIFT Payment. Your bal is USD${money(bal)}. If unauthorized call 0112350035`,
};
const HNB = {
  purchase: (a: number, d: Date, shop: string, bal: number) => `HNB SMS ALERT: PURCHASE, Debit account:1380***4150,Location:${shop}, LK,Amount(Approx.):${(a / 100).toFixed(2)} LKR,Av.Bal:${(bal / 100).toFixed(2)} LKR,${hnbAt(d)}, Hot Line:0112462462`,
};

// ── The app ────────────────────────────────────────────────────────────────
let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let client: typeof import('~/db/client');
let monthCheck: typeof import('~/features/budget/logic/monthCheck');
let INBOX: string;
const S = () => store.useAppStore.getState();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-31T08:00:00'));
  client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  monthCheck = await import('~/features/budget/logic/monthCheck');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
});

function wipe() {
  const rows = client.expoDb.getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  for (const { name } of rows) {
    if (name === 'settings' || name.startsWith('__')) continue;
    try {
      client.expoDb.execSync(`DELETE FROM "${name}"`);
    } catch {
      /* not a plain table */
    }
  }
  S().refresh();
}

// ── The model ─────────────────────────────────────────────────────────────
/** What the person means a message to be. */
type Intent =
  | { kind: 'line'; line: string; period: string }
  | { kind: 'split'; parts: { line: string; minor: number }[] }
  | { kind: 'move'; from: string; to: string; minor: number; half: 'out' | 'in' };

interface Day {
  at: Date;
  sms: { text: string; intent: Intent; acct: string; homeMinor: number | null }[];
  manual: (() => void)[];
}

class Model {
  private cursor = new Date('2026-08-31T08:00:00');
  bankLog: { acct: string; minor: number; at: Date }[] = [];
  boardLog: { line: string; period: string; minor: number; at: Date }[] = [];
  days: Day[] = [];
  intents = new Map<string, Intent>();
  /** Everything after this happens at `at`. */
  on(at: Date) {
    this.cursor = at;
    return this;
  }
  credit(acct: string, minor: number) {
    this.bankLog.push({ acct, minor, at: this.cursor });
  }
  book(line: string, period: string, minor: number) {
    this.boardLog.push({ line, period, minor, at: this.cursor });
  }
  private pending: { day: Day; render: (bal: number) => string; acct: string; at: Date; upTo: number; intent: Intent; homeMinor: number | null }[] = [];
  /**
   * A bank message now. Its "Avl Bal" is filled in by `finish()` from EVERY
   * event up to this minute — events are planned out of date order, so the
   * balance can only be known once the whole plan exists. Same-minute events
   * count only if planned before this message (a payment, then its fee).
   */
  sms(acct: string, render: (bal: number) => string, intent: Intent, homeMinor?: number) {
    this.pending.push({ day: this.day(this.cursor), render, acct, at: this.cursor, upTo: this.bankLog.length, intent, homeMinor: homeMinor ?? null });
    if (
      intent.kind === 'line' &&
      homeMinor != null &&
      !S().subcategories.find((line) => line.name === intent.line)?.paysCardId
    ) {
      this.book(intent.line, intent.period, homeMinor);
    }
    if (intent.kind === 'split') for (const p of intent.parts) this.book(p.line, pk(this.cursor), p.minor);
  }
  finish() {
    for (const p of this.pending) {
      const bal = this.bankLog
        .filter((e, i) => e.acct === p.acct && (e.at < p.at || (e.at.getTime() === p.at.getTime() && i < p.upTo)))
        .reduce((sum, e) => sum + e.minor, 0);
      const text = p.render(bal);
      p.day.sms.push({ text, intent: p.intent, acct: p.acct, homeMinor: p.homeMinor });
      this.intents.set(text, p.intent);
    }
  }
  manual(act: () => void) {
    this.day(this.cursor).manual.push(act);
  }
  day(at: Date): Day {
    let d = this.days.find((x) => x.at.getTime() === at.getTime());
    if (!d) {
      d = { at, sms: [], manual: [] };
      this.days.push(d);
    }
    return d;
  }
  bankAsOf(acct: string, asOf: Date) {
    return this.bankLog.filter((e) => e.acct === acct && e.at <= asOf).reduce((s, e) => s + e.minor, 0);
  }
  boardAsOf(line: string, period: string, asOf: Date): number | null {
    const rows = this.boardLog.filter((e) => e.line === line && e.period === period);
    if (rows.length === 0) return null;
    return rows.filter((e) => e.at <= asOf).reduce((s, e) => s + e.minor, 0);
  }
  accounts() {
    return [...new Set(this.bankLog.map((e) => e.acct))];
  }
}

interface Persona {
  name: string;
  setup: () => void;
  plan: (m: Model) => void;
  loans?: { line: string; paidBefore: number }[];
}

const card = (nickname: string) => {
  const c = S().cards.find((x) => x.nickname === nickname);
  if (!c) throw new Error(`no account ${nickname}`);
  return c;
};
const lineId = (name: string) => {
  const l = S().subcategories.find((s) => s.name === name);
  if (!l) throw new Error(`no line ${name}`);
  return l.id;
};
const CREATED = new Date('2026-08-31T08:00:00');
function account(nickname: string, bankId: string, bankName: string, extra: Record<string, unknown> = {}) {
  S().addCard({ nickname, bankId, bankName, isCard: false, sortOrder: S().cards.length, createdAt: CREATED, ...extra } as never);
}
function category(name: string, cardNickname: string | null) {
  return S().addCategory({ name, cardId: cardNickname ? card(cardNickname).id : null, icon: 'albums-outline', dueDay: 1 } as never).id;
}
function line(categoryId: string, name: string, plannedRupees: number, opts: Record<string, unknown> = {}) {
  S().addSubcategory({ name, categoryId, plannedMinor: rs(plannedRupees), frequency: 'monthly', ...opts } as never);
}
const ymd = (period: string, day: number, h: number, min = 0) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, m - 1, day, h, min);
};
const lastDay = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, m, 0).getDate();
};

// ── People ────────────────────────────────────────────────────────────────

const lahiru: Persona = {
  name: 'Lahiru — SMS for everything, USD salary, two loans',
  setup() {
    account('Online', 'ndb', 'National Development Bank', { accountNumber: '106001916796', last4: '6796' });
    account('Savings', 'nsb', 'National Savings Bank', { last4: '5891' });
    account('Salary', 'dfcc', 'DFCC Bank', { accountNumber: '102060635584', last4: '5584', foreignAccountNumber: '102007417427', foreignLast4: '7427', foreignCurrency: 'USD' });
    account('Expenses', 'hnb', 'Hatton National Bank', { accountNumber: '138020174150', last4: '4150' });
    const income = category('Income', 'Salary');
    line(income, 'Salary', 2_500 * USD_RATE, { type: 'income', dueDay: 25, foreignAmountMinor: rs(2_500), foreignCurrency: 'USD' });
    line(income, 'Interest / dividends', 0, { type: 'income', frequency: 'ongoing' });
    const living = category('Living', 'Online');
    line(living, 'Groceries', 60_000, { frequency: 'ongoing' });
    line(living, 'Dining', 15_000, { frequency: 'ongoing' });
    const house = category('Household', 'Expenses');
    line(house, 'Household spend', 40_000, { frequency: 'ongoing' });
    const fees = category('Bank & fees', 'Online');
    line(fees, 'Bank charges', 0, { frequency: 'ongoing' });
    S().addLoan({ name: 'DFCC Personal loan', kind: 'personal', bankId: 'dfcc', principalMinor: rs(2_000_000), annualRatePct: 14, interestMethod: 'emi', termMonths: 60, startDate: new Date('2026-01-30T12:00:00'), paidInstallments: 8, color: '#000', isActive: true } as never, 30);
    S().addLoan({ name: 'NDB Lease', kind: 'lease', bankId: 'ndb', principalMinor: rs(3_000_000), annualRatePct: 12, interestMethod: 'flat', termMonths: 60, startDate: new Date('2026-06-30T12:00:00'), paidInstallments: 3, color: '#000', isActive: true } as never, 30);
    for (const name of ['DFCC Personal loan', 'NDB Lease']) S().updateSubcategory(lineId(name), { cardId: card('Online').id });
    S().setAccountBalance(card('Online').id, rs(400_000));
    S().setAccountBalance(card('Savings').id, rs(300_000));
    S().setAccountBalance(card('Salary').id, rs(5_000));
    S().setAccountBalance(card('Salary').id, rs(100), 'foreign');
    S().setAccountBalance(card('Expenses').id, rs(80_000));
  },
  plan(m) {
    const r = prng(11);
    m.on(CREATED);
    m.credit('Online', rs(400_000));
    m.credit('Savings', rs(300_000));
    m.credit('Salary', rs(5_000));
    m.credit('Salary:USD', rs(100));
    m.credit('Expenses', rs(80_000));
    // August's salary lands 1 Sep (late), Sept's on 30 Sep, Oct's on 23 Oct (early), Nov's on 26 Nov.
    for (const [at, forMonth] of [['2026-09-01T09:00', '2026-09'], ['2026-09-30T09:00', '2026-10'], ['2026-10-23T09:00', '2026-11'], ['2026-11-26T09:00', '2026-12']] as const) {
      m.on(new Date(at));
      m.credit('Salary:USD', rs(2_500));
      m.sms('Salary:USD', (bal) => DFCC.swift(rs(2_500), new Date(at), bal), { kind: 'line', line: 'Salary', period: forMonth }, rs(2_500 * USD_RATE));
    }
    const installment = (name: string) => S().subcategories.find((s) => s.name === name)!.plannedMinor;
    for (const month of MONTHS) {
      for (let day = 2; day <= 27; day += 1 + Math.floor(r() * 3)) {
        const d = ymd(month, day, 10 + Math.floor(r() * 9), Math.floor(r() * 60));
        const a = rs(500 + Math.floor(r() * 9_000));
        m.on(d);
        if (r() < 0.6) {
          const keells = r() < 0.7;
          m.credit('Online', -a);
          m.sms('Online', (bal) => NDB.pos(a, d, keells ? 'KEELLS SUPER . SINHARAMULKELANIYA' : 'PIZZA HUT KIRIBATHGODA', bal), { kind: 'line', line: keells ? 'Groceries' : 'Dining', period: month }, a);
        } else {
          m.credit('Expenses', -a);
          m.sms('Expenses', (bal) => HNB.purchase(a, d, 'CARGILLS FOOD CITY', bal), { kind: 'line', line: 'Household spend', period: month }, a);
        }
      }
      // Loans on the 30th; October's lease went on 1 Nov (late).
      for (const name of ['DFCC Personal loan', 'NDB Lease']) {
        const late = month === '2026-10' && name === 'NDB Lease';
        const d = late ? ymd(shift(month, 1), 1, 11, 5) : ymd(month, Math.min(30, lastDay(month)), 11, name === 'NDB Lease' ? 20 : 10);
        m.on(d);
        m.credit('Online', -installment(name));
        m.sms('Online', (bal) => NDB.out(installment(name), d, bal), { kind: 'line', line: name, period: month }, installment(name));
        m.credit('Online', -rs(25));
        m.sms('Online', (bal) => NDB.fee(d, bal), { kind: 'line', line: 'Bank charges', period: pk(d) }, rs(25));
      }
      // Converts USD 1,000 into NDB rupees on the 3rd — typed by hand (no SMS for it).
      const cd = ymd(month, 3, 9, 15);
      m.on(cd);
      m.credit('Salary:USD', -rs(1_000));
      m.credit('Online', rs(1_000 * USD_RATE));
      m.manual(() => S().moveMoney({ fromCardId: card('Salary').id, fromLeg: 'foreign', toCardId: card('Online').id, sentMinor: rs(1_000), receivedMinor: rs(1_000 * USD_RATE), at: cd }));
      // Moves 20,000 NDB → DFCC rupees on the 12th: both banks send an SMS.
      const mvd = ymd(month, 12, 14, 40);
      m.on(mvd);
      m.credit('Online', -rs(20_000));
      m.sms('Online', (bal) => NDB.out(rs(20_000), mvd, bal), { kind: 'move', from: 'Online', to: 'Salary', minor: rs(20_000), half: 'out' });
      m.credit('Salary', rs(20_000));
      m.sms('Salary', (bal) => DFCC.lkrIn(rs(20_000), mvd, bal), { kind: 'move', from: 'Online', to: 'Salary', minor: rs(20_000), half: 'in' });
      // NDB interest on the 28th.
      const id = ymd(month, 28, 23);
      const ia = rs(120 + Math.floor(r() * 300));
      m.on(id);
      m.credit('Online', ia);
      m.sms('Online', (bal) => NDB.interest(ia, id, bal), { kind: 'line', line: 'Interest / dividends', period: month }, ia);
    }
  },
  loans: [{ line: 'DFCC Personal loan', paidBefore: 8 }, { line: 'NDB Lease', paidBefore: 3 }],
};

const kasun: Persona = {
  name: 'Kasun, 23 — Commercial Bank, types everything',
  setup() {
    account('Main', 'commercial', 'Commercial Bank', { last4: '1234' });
    const income = category('Income', 'Main');
    line(income, 'Salary', 85_000, { type: 'income', dueDay: 25, fundsNextMonth: false });
    const home = category('Home', 'Main');
    line(home, 'Room rent', 22_000, { dueDay: 1 });
    line(home, 'Mobile', 2_500, { dueDay: 10 });
    line(home, 'Groceries', 15_000, { frequency: 'ongoing' });
    line(home, 'Send home', 10_000, { dueDay: 28 });
    S().setAccountBalance(card('Main').id, rs(12_000));
  },
  plan(m) {
    const r = prng(23);
    m.on(CREATED).credit('Main', rs(12_000));
    for (const month of MONTHS) {
      const tick = (name: string, day: number, a: number, sign = -1) => {
        const d = ymd(month, day, 19);
        m.on(d);
        m.credit('Main', sign * a);
        m.book(name, month, a);
        m.manual(() => S().logTransaction(lineId(name), { status: 'paid', actualMinor: a, date: d }));
      };
      tick('Room rent', 2, rs(22_000));
      tick('Mobile', 11, rs(2_350 + Math.floor(r() * 400)));
      for (let day = 3; day <= 27; day += 4) {
        const d = ymd(month, day, 18, 30);
        const a = rs(800 + Math.floor(r() * 2_500));
        m.on(d);
        m.credit('Main', -a);
        m.book('Groceries', month, a);
        m.manual(() => S().addTransaction({ subcategoryId: lineId('Groceries'), name: 'Groceries', amountMinor: a, date: d }));
      }
      tick('Salary', 25, rs(85_000), +1);
      if (month !== '2026-10') tick('Send home', 28, rs(10_000));
    }
  },
};

const nadeesha: Persona = {
  name: 'Nadeesha — family on HNB + NDB, two salaries, credit card',
  setup() {
    account('Household', 'hnb', 'Hatton National Bank', { accountNumber: '138020174150', last4: '4150' });
    account('Online', 'ndb', 'National Development Bank', { accountNumber: '106001916796', last4: '6796' });
    S().addCard({ nickname: 'Amex', bankId: 'nations-trust', bankName: 'Nations Trust Bank', isCard: true, cardNumber: '376657000003055', last4: '3055', sortOrder: 2, createdAt: CREATED } as never);
    const income = category('Income', 'Online');
    line(income, 'My salary', 180_000, { type: 'income', dueDay: 28, fundsNextMonth: true });
    line(income, 'Husband salary', 220_000, { type: 'income', dueDay: 25, fundsNextMonth: true });
    const house = category('House', 'Household');
    line(house, 'Rent', 65_000, { dueDay: 1, cardId: card('Online').id });
    line(house, 'Groceries', 70_000, { frequency: 'ongoing' });
    line(house, 'School van', 12_000, { dueDay: 5 });
    line(house, 'Tuition', 18_000, { dueDay: 1, cardId: card('Online').id });
    const fees = category('Bank & fees', 'Online');
    line(fees, 'Bank charges', 0, { frequency: 'ongoing' });
    const debt = category('Cards', 'Online');
    line(debt, 'Amex payment', 40_000, { dueDay: 20 });
    S().updateSubcategory(lineId('Amex payment'), { paysCardId: card('Amex').id });
    S().setAccountBalance(card('Household').id, rs(150_000));
    S().setAccountBalance(card('Online').id, rs(90_000));
    S().setAccountBalance(card('Amex').id, -rs(30_000));
  },
  plan(m) {
    const r = prng(38);
    m.on(CREATED);
    m.credit('Household', rs(150_000));
    m.credit('Online', rs(90_000));
    m.credit('Amex', -rs(30_000));
    for (const month of MONTHS) {
      for (const [name, a, day] of [['Husband salary', rs(220_000), 25], ['My salary', rs(180_000), 28]] as const) {
        const d = ymd(month, day, 9, name === 'My salary' ? 30 : 0);
        m.on(d);
        m.credit('Online', a);
        m.sms('Online', (bal) => NDB.in(a, d, bal), { kind: 'line', line: name, period: shift(month, 1) }, a);
      }
      // Rent: September's on 1 Sep; October's and November's paid EARLY on the 29th before.
      const rentAt = month === '2026-09' ? ymd(month, 1, 10) : ymd(shift(month, -1), 29, 10);
      m.on(rentAt);
      m.credit('Online', -rs(65_000));
      m.sms('Online', (bal) => NDB.out(rs(65_000), rentAt, bal), { kind: 'line', line: 'Rent', period: month }, rs(65_000));
      m.credit('Online', -rs(25));
      m.sms('Online', (bal) => NDB.fee(rentAt, bal), { kind: 'line', line: 'Bank charges', period: pk(rentAt) }, rs(25));
      for (let day = 2; day <= 27; day += 3) {
        const d = ymd(month, day, 17, Math.floor(r() * 60));
        const a = rs(2_000 + Math.floor(r() * 8_000));
        m.on(d);
        m.credit('Household', -a);
        m.sms('Household', (bal) => HNB.purchase(a, d, 'KEELLS SUPER NUGEGODA', bal), { kind: 'line', line: 'Groceries', period: month }, a);
      }
      // Tuition, due the 1st, by transfer. October's was paid LATE on 27 Oct —
      // which reads as November's paid early, so the app asks and she says October.
      const td = month === '2026-10' ? ymd(month, 27, 8) : ymd(month, month === '2026-11' ? 3 : 2, 8);
      m.on(td);
      m.credit('Online', -rs(18_000));
      m.sms('Online', (bal) => NDB.out(rs(18_000), td, bal), { kind: 'line', line: 'Tuition', period: month }, rs(18_000));
      m.credit('Online', -rs(25));
      m.sms('Online', (bal) => NDB.fee(td, bal), { kind: 'line', line: 'Bank charges', period: pk(td) }, rs(25));
      // Tops up the Household account from NDB on the 2nd — typed by hand.
      const hd = ymd(month, 2, 8, 30);
      m.on(hd);
      m.credit('Online', -rs(100_000));
      m.credit('Household', rs(100_000));
      m.manual(() => S().moveMoney({ fromCardId: card('Online').id, toCardId: card('Household').id, sentMinor: rs(100_000), receivedMinor: rs(100_000), at: hd }));
      const vd = ymd(month, 5, 7, 30);
      m.on(vd);
      m.credit('Household', -rs(12_000));
      m.book('School van', month, rs(12_000));
      m.manual(() => S().logTransaction(lineId('School van'), { status: 'paid', actualMinor: rs(12_000), date: vd }));
      for (const day of [6, 14, 22]) {
        const d = ymd(month, day, 20);
        const a = rs(3_000 + Math.floor(r() * 12_000));
        m.on(d);
        m.credit('Amex', -a);
        m.book('Groceries', month, a);
        m.manual(() => S().addTransaction({ subcategoryId: lineId('Groceries'), name: 'Supermarket (card)', amountMinor: a, date: d, cardId: card('Amex').id }));
      }
      const pd = ymd(month, 20, 19, 36);
      m.on(pd);
      m.credit('Online', -rs(40_000));
      m.credit('Amex', rs(40_000));
      m.book('Amex payment', month, rs(40_000));
      m.manual(() => S().logTransaction(lineId('Amex payment'), { status: 'paid', actualMinor: rs(40_000), date: pd }));
    }
  },
};

const ravi: Persona = {
  name: 'Ravi — freelancer on NSB, irregular income, split shop',
  setup() {
    account('Savings', 'nsb', 'National Savings Bank', { last4: '5891' });
    const income = category('Income', 'Savings');
    line(income, 'Client work', 150_000, { type: 'income', frequency: 'ongoing' });
    const life = category('Life', 'Savings');
    line(life, 'Groceries', 30_000, { frequency: 'ongoing' });
    line(life, 'Pet', 8_000, { frequency: 'ongoing' });
    line(life, 'Internet', 6_000, { dueDay: 15 });
    S().setAccountBalance(card('Savings').id, rs(60_000));
  },
  plan(m) {
    const r = prng(30);
    m.on(CREATED).credit('Savings', rs(60_000));
    for (const month of MONTHS) {
      const n = 1 + Math.floor(r() * 3);
      for (let i = 0; i < n; i += 1) {
        const d = ymd(month, 3 + Math.floor(r() * 24), 15, 10 + i);
        const a = rs(1_000 * (20 + Math.floor(r() * 90)));
        m.on(d);
        m.credit('Savings', a);
        m.sms('Savings', (bal) => NSB.deposit(a, d, bal), { kind: 'line', line: 'Client work', period: month }, a);
      }
      const sd = ymd(month, 9, 12);
      m.on(sd);
      m.credit('Savings', -rs(6_000));
      m.sms('Savings', (bal) => NSB.pos(rs(6_000), sd, 'PET WORLD KIRIBATHGODA', bal), { kind: 'split', parts: [{ line: 'Groceries', minor: rs(4_200) }, { line: 'Pet', minor: rs(1_800) }] });
      const id = ymd(month, 15, 10);
      m.on(id);
      m.credit('Savings', -rs(6_000));
      m.sms('Savings', (bal) => NSB.pos(rs(6_000), id, 'DIALOG AXIATA PLC COLOMBO 02', bal), { kind: 'line', line: 'Internet', period: month }, rs(6_000));
      for (let day = 4; day <= 26; day += 5) {
        const d = ymd(month, day, 18, 45);
        const a = rs(1_000 + Math.floor(r() * 4_000));
        m.on(d);
        m.credit('Savings', -a);
        m.sms('Savings', (bal) => NSB.pos(a, d, 'NOLIMIT KIRIBATHGODA', bal), { kind: 'line', line: 'Groceries', period: month }, a);
      }
    }
  },
};

const sumana: Persona = {
  name: 'Sumana, 66 — BOC, pension, ticks bills without amounts',
  setup() {
    account('Pension', 'boc', 'Bank of Ceylon', { last4: '7788' });
    const income = category('Income', 'Pension');
    line(income, 'Pension', 75_000, { type: 'income', dueDay: 1, fundsNextMonth: false });
    const home = category('Home', 'Pension');
    line(home, 'Electricity', 6_500, { dueDay: 12 });
    line(home, 'Water', 1_800, { dueDay: 12 });
    line(home, 'Medicine', 9_000, { dueDay: 5 });
    S().setAccountBalance(card('Pension').id, rs(220_000));
  },
  plan(m) {
    m.on(CREATED).credit('Pension', rs(220_000));
    for (const month of MONTHS) {
      const pd = ymd(month, month === '2026-10' ? 3 : 1, 11);
      m.on(pd);
      m.credit('Pension', rs(75_000));
      m.book('Pension', month, rs(75_000));
      m.manual(() => S().logTransaction(lineId('Pension'), { status: 'paid', actualMinor: rs(75_000), date: pd }));
      for (const [name, planned, day] of [['Medicine', rs(9_000), 6], ['Electricity', rs(6_500), 13], ['Water', rs(1_800), 13]] as const) {
        const d = ymd(month, day, 10);
        m.on(d);
        m.credit('Pension', -planned);
        m.book(name, month, planned);
        m.manual(() => {
          S().setPeriod(month);
          S().setStatus(lineId(name), 'paid');
        });
      }
    }
  },
};

// ── Living it ─────────────────────────────────────────────────────────────

/** What the board SHOWS for a line in a month (the figure on its row). */
function shown(name: string, period: string): number {
  const keep = S().period;
  if (keep !== period) S().setPeriod(period);
  const id = lineId(name);
  let figure = 0;
  for (const view of selectors.selectCategoryViews(S())) {
    const sub = view.subcategories.find((s) => s.id === id);
    if (!sub) continue;
    const st = S().states.get?.(id) as { status?: string } | undefined;
    figure = sub.actualMinor ?? (st?.status === 'paid' || sub.status === 'paid' ? sub.plannedMinor : 0);
  }
  if (keep !== period) S().setPeriod(keep);
  return figure;
}

function deliver(texts: string[]) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, texts.join('\n---\n') + '\n');
  S().syncSmsNow();
}

function intentOf(m: Model, raw: string): Intent | undefined {
  return m.intents.get(raw) ?? [...m.intents.entries()].find(([t]) => t.trim() === raw.trim() || t.startsWith(raw.slice(0, 70)))?.[1];
}

/**
 * The same payment, typed on the Add screen instead of confirmed from SMS —
 * exactly what app/transaction/new.tsx does: an entry for a spending budget,
 * a payment from another account or a foreign amount; otherwise the month's
 * paid figure.
 */
function enterByHand(entry: Day['sms'][number], at: Date, asked: Map<string, string>) {
  const intent = entry.intent;
  const [nick, leg] = entry.acct.split(':');
  const from = card(nick).id;
  const accountOf = (name: string) => {
    const sub = S().subcategories.find((x) => x.name === name)!;
    return sub.cardId ?? S().categories.find((c) => c.id === sub.categoryId)?.cardId ?? null;
  };
  if (intent.kind === 'move') {
    if (intent.half === 'out') {
      S().moveMoney({ fromCardId: card(intent.from).id, toCardId: card(intent.to).id, sentMinor: intent.minor, receivedMinor: intent.minor, at });
    }
    return;
  }
  if (intent.kind === 'split') {
    for (const part of intent.parts) {
      S().addTransaction({ subcategoryId: lineId(part.line), name: part.line, amountMinor: part.minor, date: at, cardId: from !== accountOf(part.line) ? from : null });
    }
    return;
  }
  const sub = S().subcategories.find((x) => x.name === intent.line)!;
  const home = entry.homeMinor!;
  const paymentCardId = from !== accountOf(intent.line) ? from : null;
  const foreign = leg === 'USD';
  asked.set(`${sub.id}|${home}|${at.getTime()}`, intent.period);
  if (sub.frequency === 'ongoing' || paymentCardId || foreign) {
    S().addTransaction({
      subcategoryId: sub.id,
      name: intent.line,
      amountMinor: home,
      date: at,
      cardId: paymentCardId,
      ...(foreign ? { foreignAmountMinor: Math.round(home / USD_RATE), foreignCurrency: 'USD', cardLeg: 'foreign' as const } : null),
    });
  } else {
    S().logTransaction(sub.id, { status: 'paid', actualMinor: home, date: at });
  }
}

function live(p: Persona, mode: 'sms' | 'manual' | 'both' = 'sms'): string[] {
  wipe();
  vi.setSystemTime(CREATED);
  p.setup();
  const m = new Model();
  p.plan(m);
  m.finish();
  const problems: string[] = [];
  const days = [...m.days].sort((a, b) => a.at.getTime() - b.at.getTime());

  for (let eod = new Date('2026-09-01T23:30:00'); eod <= new Date('2026-11-30T23:30:00'); eod = new Date(eod.getFullYear(), eod.getMonth(), eod.getDate() + 1, 23, 30)) {
    const tag = eod.toISOString().slice(0, 10);
    for (const d of days.filter((x) => x.at.toDateString() === eod.toDateString())) {
      vi.setSystemTime(new Date(d.at.getTime() + 60_000));
      for (const act of d.manual) act();
      if (d.sms.length === 0) continue;
      if (mode === 'manual' || mode === 'both') {
        const asked = new Map<string, string>();
        for (const entry of d.sms) enterByHand(entry, d.at, asked);
        for (const q of monthCheck.monthQuestions(S().history.transactions, S().subcategories)) {
          const t = S().history.transactions.find((x) => x.id === q.transactionId)!;
          S().settleMonthCheck(q.transactionId, asked.get(`${t.subcategoryId}|${t.amountMinor}|${new Date(t.date).getTime()}`) ?? q.period);
        }
        if (mode === 'manual') continue;
        // 'both': the bank's SMS for what was just typed arrives a few minutes later.
        vi.setSystemTime(new Date(d.at.getTime() + 10 * 60_000));
      }
      deliver(d.sms.map((s) => s.text));
      for (let guard = 0; guard < 40 && S().smsDrafts.length > 0; guard += 1) {
        const draft = S().smsDrafts[0];
        const intent = intentOf(m, draft.parsed.raw);
        if (!intent) {
          problems.push(`${tag} unknown draft: ${draft.parsed.raw.slice(0, 90)}`);
          S().dismissDraft(draft.id);
        } else if (intent.kind === 'move') S().resolveDraftAsMove(draft.id);
        else if (intent.kind === 'split') {
          S().confirmDraft(draft.id, { splits: intent.parts.map((x) => ({ subcategoryId: lineId(x.line), amountMinor: x.minor })) });
        } else S().confirmDraft(draft.id, { subcategoryId: lineId(intent.line) });
        if (S().smsDrafts.some((x) => x.id === draft.id)) {
          problems.push(`${tag} confirm did not resolve: ${draft.parsed.raw.slice(0, 80)}`);
          S().dismissDraft(draft.id);
        }
      }
      // NEEDS YOU "which month?" — answered with the month the person means.
      for (const q of monthCheck.monthQuestions(S().history.transactions, S().subcategories)) {
        const t = S().history.transactions.find((x) => x.id === q.transactionId)!;
        const intent = t.note ? intentOf(m, t.note) : undefined;
        S().settleMonthCheck(q.transactionId, intent?.kind === 'line' ? intent.period : q.period);
      }
    }
    vi.setSystemTime(eod);

    if (S().smsDrafts.length) problems.push(`${tag}: ${S().smsDrafts.length} left in Smart Detect`);

    // Every line, every month touched, as of tonight.
    const lines = [...new Set(m.boardLog.map((e) => e.line))];
    for (const month of [...MONTHS, '2026-12']) {
      for (const name of lines) {
        const expected = m.boardAsOf(name, month, eod);
        if (expected == null) continue;
        const got = shown(name, month);
        if (got !== expected) problems.push(`${tag} ${name} for ${month}: app ${got / 100} vs real ${expected / 100}`);
      }
    }

    const monthEnd = new Date(eod.getFullYear(), eod.getMonth(), eod.getDate() + 1).getDate() === 1;
    if (monthEnd) {
      const month = pk(eod);
      S().setPeriod(month);
      const totals = selectors.selectBoardTotals(S());
      const subs = S().subcategories.filter((s) => !s.archivedAt);
      const spent = subs
        .filter((s) => s.type !== 'income' && !s.paysCardId)
        .reduce((sum, s) => sum + (m.boardAsOf(s.name, month, eod) ?? 0), 0);
      if (totals.paidMinor !== spent) problems.push(`${month} SPENT: app ${totals.paidMinor / 100} vs real ${spent / 100}`);
      const income = subs
        .filter((s) => s.type === 'income' && !/\btransfers?\b/i.test(s.name))
        .reduce((sum, s) => sum + Math.max(s.plannedMinor, m.boardAsOf(s.name, month, eod) ?? 0), 0);
      const appIncome = selectors.selectTotalIncome(S());
      if (appIncome !== income) problems.push(`${month} INCOME: app ${appIncome / 100} vs real ${income / 100}`);
      // The plan's rule (planning.effectiveAmount): a paid bill counts at what it
      // cost; a spending budget at the larger of budget and spent.
      const planned = subs
        .filter((s) => s.type !== 'income' && !s.paysCardId)
        .reduce((sum, s) => {
          const real = m.boardAsOf(s.name, month, eod);
          if (s.frequency === 'ongoing') return sum + Math.max(s.plannedMinor, real ?? 0);
          return sum + (real ? real : s.plannedMinor);
        }, 0);
      if (totals.plannedMinor !== planned) problems.push(`${month} PLANNED: app ${totals.plannedMinor / 100} vs real ${planned / 100}`);
      // A copy of the whole database at each month end, to open in the real app.
      if (process.env.LIFE_EXPORT) {
        const file = `${process.env.LIFE_EXPORT}/${p.name.split(/[ ,—]/)[0].toLowerCase()}-${month}.db`;
        (require('node:fs') as typeof import('node:fs')).rmSync(file, { force: true });
        client.expoDb.execSync(`VACUUM INTO '${file}'`);
      }
      const views = selectors.selectCardViews(S());
      // "To pay from here" lists what it is made of: the rows must add
      // up to it exactly, each row a real line of this account, largest first.
      for (const v of views) {
        const rows = v.committedLines;
        const total = rows.reduce((t, l) => t + l.amountMinor, 0);
        if (total !== v.committedMinor) problems.push(`${month} ${v.card.nickname} still-to-pay rows ${total / 100} vs ${v.committedMinor / 100}`);
        if (rows.some((l, i) => l.amountMinor <= 0 || (i > 0 && l.amountMinor > rows[i - 1].amountMinor))) problems.push(`${month} ${v.card.nickname} still-to-pay rows unordered or empty`);
        if (rows.some((l) => !S().subcategories.some((s) => s.id === l.subcategoryId && s.type !== 'income'))) problems.push(`${month} ${v.card.nickname} still-to-pay row is not a bill line`);
        if (!v.card.isCard && v.shortMinor !== Math.max(0, v.committedMinor - v.balanceMinor)) problems.push(`${month} ${v.card.nickname} short ${v.shortMinor / 100} ≠ committed − balance`);
      }
      for (const acct of m.accounts()) {
        const [nick, leg] = acct.split(':');
        const v = views.find((x) => x.card.nickname === nick)!;
        const got = leg ? v.foreignLeg?.balanceMinor : v.balanceMinor;
        const real = m.bankAsOf(acct, eod);
        if (got !== real) problems.push(`${month} end balance ${acct}: app ${(got ?? NaN) / 100} vs bank ${real / 100}`);
      }
    }
  }

  for (const [id, l] of selectors.selectAccountLedgers(S())) {
    for (const mv of l.movements) {
      if (mv.kind === 'adjustment' && mv.amountMinor !== 0 && !/your balance/i.test(mv.label)) {
        problems.push(`snap on ${S().cards.find((c) => c.id === id.replace('::foreign', ''))?.nickname}${id.endsWith('::foreign') ? ' USD' : ''} ${mv.period}: ${mv.label} ${mv.amountMinor / 100}`);
      }
    }
  }
  if (process.env.LIFE_DUMP && p.name.startsWith(process.env.LIFE_WHO ?? '')) {
    const out = [...selectors.selectAccountLedgers(S()).entries()].map(([id, l]) => ({
      acct: (S().cards.find((c) => c.id === id.replace('::foreign', ''))?.nickname ?? id) + (id.endsWith('::foreign') ? ' USD' : ''),
      moves: [...l.movements].reverse().map((mv) => `${mv.date ? new Date(mv.date).toString().slice(4, 21) : mv.period} ${mv.kind} ${mv.label} ${mv.amountMinor / 100}`),
    }));
    const cps = client.expoDb.getAllSync('SELECT card_id, leg, balance_minor, at, source, note FROM balance_checkpoints ORDER BY at');
    const txns = client.expoDb.getAllSync("SELECT t.period, datetime(t.date/1000, 'unixepoch', 'localtime') d, t.name, t.amount_minor, t.card_id, s.name line FROM transactions t JOIN subcategories s ON s.id = t.subcategory_id ORDER BY t.date");
    const states = client.expoDb.getAllSync('SELECT st.period, st.status, st.actual_minor, s.name FROM subcategory_states st JOIN subcategories s ON s.id = st.subcategory_id');
    (require('node:fs') as typeof import('node:fs')).writeFileSync(process.env.LIFE_DUMP, JSON.stringify({ out, cps, txns, states, bank: m.bankLog.map((e) => [e.acct, e.minor / 100, e.at.toString().slice(4, 21)]) }, null, 1));
  }
  // "Coming up" is about today: the same list whichever month is on screen.
  const today = new Date('2026-11-30T23:30:00');
  const remindersOn = (period: string) => {
    S().setPeriod(period);
    return selectors.selectReminders(S(), today).map((x) => `${x.subcategory.name} ${x.amountMinor}`);
  };
  const current = remindersOn('2026-11');
  for (const period of ['2026-09', '2026-10']) {
    const other = remindersOn(period);
    if (other.join('|') !== current.join('|')) problems.push(`Coming up differs when browsing ${period}: ${other.join(', ')} vs ${current.join(', ')}`);
  }
  for (const loan of p.loans ?? []) {
    const loanId = S().subcategories.find((s) => s.name === loan.line)!.loanId;
    const view = selectors.selectLoanViews(S()).find((v) => v.loan.id === loanId)!;
    if (view.paidCount !== loan.paidBefore + 3) problems.push(`loan ${loan.line}: ${view.paidCount} paid, expected ${loan.paidBefore + 3}`);
  }
  return problems;
}

describe.each([lahiru, kasun, nadeesha, ravi, sumana])('$name', (persona) => {
  it('three months, every figure right every day', { timeout: 300_000 }, () => {
    const problems = live(persona);
    // De-duplicated so one bug that persists for weeks reads as one line.
    const unique = [...new Map(problems.map((x) => [x.replace(/^\d{4}-\d{2}-\d{2} /, ''), x])).values()];
    expect(unique.slice(0, 30)).toEqual([]);
  });
});

/*
 * The SAME lives, every payment typed by hand on the Add screen instead of
 * confirmed from SMS. The app must reach exactly the same figures: a user
 * whose bank sends no SMS gets the same app as one whose bank does.
 */
/*
 * Typed by hand AND then the bank's SMS for the same payment arrives — each
 * payment must still count ONCE: Smart Detect has to recognise what the user
 * already entered.
 */
describe.each([lahiru, nadeesha, ravi])('$name — typed, then the SMS arrives', (persona) => {
  it('every payment counted once', { timeout: 300_000 }, () => {
    const problems = live(persona, 'both');
    const unique = [...new Map(problems.map((x) => [x.replace(/^\d{4}-\d{2}-\d{2} /, ''), x])).values()];
    expect(unique.slice(0, 30)).toEqual([]);
  });
});

describe.each([lahiru, nadeesha, ravi])('$name — typed by hand', (persona) => {
  it('same figures as Smart Detect, every day', { timeout: 300_000 }, () => {
    const problems = live(persona, 'manual');
    // De-duplicated so one bug that persists for weeks reads as one line.
    const unique = [...new Map(problems.map((x) => [x.replace(/^\d{4}-\d{2}-\d{2} /, ''), x])).values()];
    expect(unique.slice(0, 30)).toEqual([]);
  });
});
