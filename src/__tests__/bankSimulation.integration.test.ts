import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A model bank against the real app.
 *
 * Each seed plays a month of the user's real banking — the message formats are
 * the user's own NDB, NSB, DFCC (LKR + USD) and HNB alerts — while a model bank
 * keeps the TRUE balance of every account. Messages arrive through the real
 * Shortcuts inbox in batches, sometimes out of order, sometimes twice; the user
 * confirms every draft the app shows (the app's suggestion when it has one).
 *
 * Then, for every seed:
 *   - every account in the app equals the model bank, to the cent;
 *   - the app's OWN arithmetic got there: no "per bank" adjustment was needed
 *     at any balance alert (a non-zero one means a payment was missed, doubled
 *     or put on the wrong account, and the alert papered over it);
 *   - spending is every real debit except moves between the user's accounts,
 *     less the fees the bank refunded;
 *   - income is the interest and salary credits, never a transfer in;
 *   - nothing is left waiting for review.
 */

const SEEDS = Number(process.env.SIM_SEEDS ?? 40);
const rs = (rupees: number) => Math.round(rupees * 100);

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

const money = (minor: number) =>
  (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
type When = { day: number; hour: number; minute: number };
const ndbDate = (w: When) => `${pad(w.day)} Nov 2026 ${pad(w.hour)}:${pad(w.minute)}`;
const nsbDate = (w: When) => `${pad(w.day)}/11/2026 at ${pad(w.hour)}:${pad(w.minute)}`;
const dfccDate = (w: When) => `${pad(w.day)} ${MON[10].toUpperCase()} 2026`;

type Leg = 'online' | 'savings' | 'salary' | 'usd';
interface Msg {
  text: string;
  /** Spending (+) or refund (−) this message represents, home currency; 0 for moves and money in. */
  spend: number;
  /** Interest / salary credited, in the message's own currency (USD for the USD leg). */
  income: { minor: number; usd: boolean } | null;
}

/** One month of events for one seed, with the bank's true running balances. */
function month(seed: number) {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const amount = (lo: number, hi: number) => rs(lo + Math.floor(r() * (hi - lo) * 100) / 100);
  const bal: Record<Leg, number> = { online: rs(250_000), savings: rs(300_000), salary: rs(1_000), usd: rs(5_000) };
  const opening = { ...bal };
  const events: Msg[][] = []; // groups that belong together (a payment and its fee)
  let minuteOfMonth = 0;
  const tick = (): When => {
    minuteOfMonth += 60 + Math.floor(r() * 600);
    const day = Math.min(28, 1 + Math.floor(minuteOfMonth / 1440));
    return { day, hour: Math.floor((minuteOfMonth % 1440) / 60), minute: minuteOfMonth % 60 };
  };
  const ndb = (body: string) => `${body} Call 94112448888 for info`;
  const nsb = (body: string) => `Dear MR M N LAHIRU DILSHAN,${body}Thank you for banking with us.Call Centre 1972.`;
  const dfcc = (body: string) => `${body} If unauthorized call 0112350035.`;
  const SHOPS = ['KEELLS SUPER . SINHARAMULKELANIYA', 'CARGILLS FOODCITY KELANIYA', 'Dialog Axiata PLC Colombo 02', 'PRISCA STORES KIRIBATHGO', 'U P CO KELANIYA'];
  const NSB_SHOPS = ['NOLIMIT KIRIBATHGODA', 'CFC HEALTH CARE - MAKOLA MAKOLA', 'THILAKAWARDHANA TEXTILES KIRIBATHGODA'];
  let pendingReversal: { fee: number } | null = null;

  const N = 14 + Math.floor(r() * 10);
  for (let n = 0; n < N; n += 1) {
    const w = tick();
    const kind = pick(['ndbPos', 'ndbPos', 'ndbAtm', 'ndbCefts', 'ndbIn', 'ndbInterest', 'nsbPos', 'nsbAtm', 'nsbDeposit', 'dfccInterest', 'usdInterest', 'swift', 'move', 'reversal'] as const);
    if (kind === 'ndbPos') {
      const a = amount(100, 15_000);
      bal.online -= a;
      events.push([{ text: ndb(`LKR ${money(a)} debited from AC XXXXXXXX6796 as POS TXN on ${ndbDate(w)} at ${pick(SHOPS)}. Avl Bal ${money(bal.online)}`), spend: a, income: null }]);
    } else if (kind === 'ndbAtm') {
      // Withdrawal and its fee in the same minute, BOTH reporting the balance after both.
      const a = rs(1_000 * (1 + Math.floor(r() * 10)));
      bal.online -= a + rs(30);
      events.push([
        { text: ndb(`LKR ${money(a)} debited from AC XXXXXXXX6796 as ATM TXN on ${ndbDate(w)} at LANKAPAY PAYABLES Hatton National B.Avl Bal ${money(bal.online)}`), spend: a, income: null },
        { text: ndb(`LKR 30.00 debited from AC XXXXXXXX6796 on ${ndbDate(w)} as ATM Withdrawal Fee. Avl Bal ${money(bal.online)}`), spend: rs(30), income: null },
      ]);
    } else if (kind === 'ndbCefts') {
      const a = amount(500, 20_000);
      bal.online -= a;
      const first = ndb(`LKR ${money(a)} debited from AC XXXXXXXX6796 on ${ndbDate(w)} as CEFTS Outward Transfer. Avl Bal ${money(bal.online)}`);
      bal.online -= rs(25);
      const fee = ndb(`LKR 25.00 debited from AC XXXXXXXX6796 on ${ndbDate(w)} as CEFTS Transfer Charges. Avl Bal ${money(bal.online)}`);
      events.push([{ text: first, spend: a, income: null }, { text: fee, spend: rs(25), income: null }]);
      if (r() < 0.4) pendingReversal = { fee: rs(25) };
    } else if (kind === 'reversal' && pendingReversal) {
      bal.online += pendingReversal.fee;
      events.push([{ text: ndb(`A reversal for CEFTS Transfer Charges of LKR 25.00 credited to AC XXXXXXXX6796 on ${ndbDate(w)}. Avl Bal ${money(bal.online)}`), spend: -pendingReversal.fee, income: null }]);
      pendingReversal = null;
    } else if (kind === 'ndbIn') {
      const a = amount(1_000, 50_000);
      bal.online += a;
      events.push([{ text: ndb(`LKR ${money(a)} credited to AC XXXXXXXX6796 on ${ndbDate(w)} as CEFTS Inward Transfer. Avl Bal ${money(bal.online)}`), spend: 0, income: null }]);
    } else if (kind === 'ndbInterest') {
      const a = amount(10, 500);
      bal.online += a;
      events.push([{ text: ndb(`LKR ${money(a)} credited to AC XXXXXXXX6796 on ${ndbDate(w)} as Interest - Capitalise. Avl Bal ${money(bal.online)}`), spend: 0, income: { minor: a, usd: false } }]);
    } else if (kind === 'nsbPos') {
      const a = amount(100, 9_000);
      bal.savings -= a;
      events.push([{ text: nsb(`LKR ${money(a)} Debited from your A/c XXXXXXXX5891 on ${nsbDate(w)}.AvlBal LKR ${money(bal.savings)}. @ ${pick(NSB_SHOPS)}. ATM POS Transaction.`), spend: a, income: null }]);
    } else if (kind === 'nsbAtm') {
      const a = rs(1_000 * (1 + Math.floor(r() * 10)));
      bal.savings -= a;
      events.push([{ text: nsb(`LKR ${money(a)} Debited from your A/c XXXXXXXX5891 on ${nsbDate(w)}.AvlBal LKR ${money(bal.savings)}. @ HELA TEXTILE RM KELANIYA. ATM LankaPay Cash Withdrawal.`), spend: a, income: null }]);
    } else if (kind === 'nsbDeposit') {
      const a = rs(1_000 * (1 + Math.floor(r() * 20)));
      bal.savings += a;
      events.push([{ text: nsb(`LKR ${money(a)} Credited to your A/c XXXXXXXX5891 on ${nsbDate(w)}.AvlBal LKR ${money(bal.savings)}.Transaction ATM Cash Deposit.`), spend: 0, income: null }]);
    } else if (kind === 'dfccInterest') {
      const a = amount(1, 50);
      bal.salary += a;
      events.push([{ text: dfcc(`Your A/C No: ********5584 is credited with LKR${money(a)} on ${dfccDate(w)} ref: Interest Capitalise. Your bal is LKR${money(bal.salary)}.`), spend: 0, income: { minor: a, usd: false } }]);
    } else if (kind === 'usdInterest') {
      const a = amount(1, 20);
      bal.usd += a;
      events.push([{ text: dfcc(`Your A/C No: ********7427 is credited with USD${money(a)} on ${dfccDate(w)} ref: Interest Capitalise. Your bal is USD${money(bal.usd)}.`), spend: 0, income: { minor: a, usd: true } }]);
    } else if (kind === 'swift') {
      const a = rs(2_500);
      bal.usd += a;
      events.push([{ text: dfcc(`Your A/C No: ********7427 is credited with USD${money(a)} on ${dfccDate(w)} ref: Inward SWIFT Payment. Your bal is USD${money(bal.usd)}.`), spend: 0, income: { minor: a, usd: true } }]);
    } else if (kind === 'move') {
      // NDB → DFCC rupee account: two halves, either order, maybe in separate batches.
      const a = amount(1_000, Math.max(1_001, Math.min(100_000, bal.online / 100 - 1_000)));
      bal.online -= a;
      const out = ndb(`LKR ${money(a)} debited from AC XXXXXXXX6796 on ${ndbDate(w)} as CEFTS Outward Transfer. Avl Bal ${money(bal.online)}`);
      bal.salary += a;
      const into = dfcc(`Your A/C No: ********5584 is credited with LKR${money(a)} on ${dfccDate(w)} ref: Transfer Credit-MobileBanking. Your bal is LKR${money(bal.salary)}.`);
      events.push(r() < 0.5 ? [{ text: out, spend: 0, income: null }, { text: into, spend: 0, income: null }] : [{ text: into, spend: 0, income: null }, { text: out, spend: 0, income: null }]);
    }
  }
  return { opening, final: bal, events, r };
}

let store: typeof import('~/store/useAppStore');
let selectors: typeof import('~/store/selectors');
let client: typeof import('~/db/client');
let INBOX: string;
const S = () => store.useAppStore.getState();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  client = await import('~/db/client');
  client.initialiseDatabase();
  store = await import('~/store/useAppStore');
  selectors = await import('~/store/selectors');
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
});

/** Wipe every table the scenario touches, so each seed starts from a fresh install. */
function reset() {
  const tables = ['transactions', 'transaction_splits', 'subcategory_states', 'subcategories', 'categories', 'cards', 'balance_checkpoints', 'account_moves', 'account_transfers', 'sms_inbox', 'sms_log', 'merchant_rules', 'incomes', 'sync_deletions'];
  for (const t of tables) {
    try {
      client.expoDb.execSync(`DELETE FROM ${t}`);
    } catch {
      // Table absent in this schema: nothing to clear.
    }
  }
  S().refresh();
}

function deliver(messages: string[]) {
  const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
  files.set(INBOX, messages.join('\n---\n') + '\n');
  S().drainSmsInbox();
  S().pruneSmsQueue();
  S().loadSmsDrafts();
}

describe.each(process.env.SIM_SEED ? [Number(process.env.SIM_SEED)] : Array.from({ length: SEEDS }, (_, i) => i + 1))('bank simulation, seed %i', (seed) => {
  it('the app reproduces the bank exactly', { timeout: 60_000 }, () => {
    vi.setSystemTime(new Date('2026-10-31T06:00:00'));
    reset();
    const sim = month(seed);
    const r = sim.r;

    const createdAt = new Date('2026-10-01T08:00:00');
    S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt } as never);
    S().addCard({ nickname: 'Savings', bankId: 'nsb', bankName: 'National Savings Bank', isCard: false, last4: '5891', sortOrder: 1, createdAt } as never);
    S().addCard({
      nickname: 'Salary', bankId: 'dfcc', bankName: 'DFCC Bank', isCard: false,
      accountNumber: '102060635584', last4: '5584',
      foreignAccountNumber: '102007417427', foreignLast4: '7427', foreignCurrency: 'USD',
      sortOrder: 2, createdAt,
    } as never);
    const card = (nickname: string) => S().cards.find((c) => c.nickname === nickname)!;
    const lineId = (name: string) => S().subcategories.find((s) => s.name === name)!.id;
    const cat = (name: string, cardId: string | null) => S().addCategory({ name, cardId, icon: 'albums-outline', dueDay: 1 } as never).id;
    const income = cat('Income', null);
    for (const name of ['Salary', 'Interest / dividends', 'Bank transfers in']) {
      S().addSubcategory({ name, categoryId: income, plannedMinor: 0, frequency: 'ongoing', type: 'income' } as never);
    }
    const living = cat('Living', card('Online').id);
    S().addSubcategory({ name: 'Spending', categoryId: living, plannedMinor: 0, frequency: 'ongoing' } as never);
    const fees = cat('Bank & fees', null);
    S().addSubcategory({ name: 'Bank charges', categoryId: fees, plannedMinor: 0, frequency: 'ongoing' } as never);

    S().setAccountBalance(card('Online').id, sim.opening.online);
    S().setAccountBalance(card('Savings').id, sim.opening.savings);
    S().setAccountBalance(card('Salary').id, sim.opening.salary);
    S().setAccountBalance(card('Salary').id, sim.opening.usd, 'foreign');
    vi.setSystemTime(new Date('2026-11-29T22:00:00'));

    // What the user picks when the app has no suggestion.
    const choose = (raw: string, direction: string): string => {
      if (/SWIFT/i.test(raw)) return lineId('Salary');
      if (/interest/i.test(raw)) return lineId('Interest / dividends');
      if (/reversal|charges|fee/i.test(raw)) return lineId('Bank charges');
      return direction === 'credit' ? lineId('Bank transfers in') : lineId('Spending');
    };
    const confirmAll = () => {
      for (let guard = 0; guard < 50 && S().smsDrafts.length > 0; guard += 1) {
        const d = S().smsDrafts[0];
        const target = d.subcategoryId || choose(d.parsed.raw, d.parsed.direction);
        S().confirmDraft(d.id, { subcategoryId: target });
        if (S().smsDrafts.some((x) => x.id === d.id)) {
          throw new Error(`confirm did not resolve: ${d.parsed.raw.slice(0, 80)} → ${S().subcategories.find((x) => x.id === target)?.name ?? target} (suggested ${d.subcategoryId}, hint ${d.hint})`);
        }
      }
    };

    // Deliver: groups in order, split into batches; now and then a group is
    // held back a batch (out of order) or an earlier message is re-sent.
    const all = sim.events;
    const sent: string[] = [];
    const trace: unknown[] = [];
    let held: string[] = [];
    for (let i = 0; i < all.length; ) {
      const size = 1 + Math.floor(r() * 3);
      let batch = [...held];
      held = [];
      for (const group of all.slice(i, i + size)) {
        const texts = group.map((m) => m.text);
        if (texts.length === 2 && r() < 0.3) {
          batch.push(texts[0]);
          held.push(texts[1]); // second half next batch
        } else batch.push(...texts);
      }
      i += size;
      if (sent.length > 0 && r() < 0.2) batch.push(sent[Math.floor(r() * sent.length)]);
      deliver(batch);
      if (process.env.SIM_DUMP) trace.push({ batch: batch.map((t) => t.slice(0, 70)), drafts: S().smsDrafts.map((d) => `${d.parsed.raw.slice(0, 50)} → ${S().subcategories.find((x) => x.id === d.subcategoryId)?.name ?? d.hint}`) });
      sent.push(...batch);
      confirmAll();
    }
    if (held.length) {
      deliver(held);
      confirmAll();
    }

    S().setPeriod('2026-11');
    const views = selectors.selectCardViews(S());
    const view = (n: string) => views.find((v) => v.card.nickname === n)!;
    const context = { seed, messages: all.flat().map((m) => m.text.slice(0, 90)) };

    expect({ online: view('Online').balanceMinor, ...context }).toMatchObject({ online: sim.final.online });
    expect({ savings: view('Savings').balanceMinor }).toEqual({ savings: sim.final.savings });
    expect({ salary: view('Salary').balanceMinor }).toEqual({ salary: sim.final.salary });
    if (view('Salary').foreignLeg && sim.final.usd !== sim.opening.usd) {
      expect({ usd: view('Salary').foreignLeg!.balanceMinor }).toEqual({ usd: sim.final.usd });
    }

    /*
     * The one adjustment allowed: a fee and its reversal that arrived together
     * are cancelled as a pair (neither is spending), while the bank's alerts
     * still show the 25 leave and come back. Those must net to zero on the
     * account and match a refunded fee; anything else is a payment the app
     * missed, doubled or misplaced.
     */
    const refunded = new Set(all.flat().filter((m) => m.spend < 0).map((m) => -m.spend));
    const adjustments = [...selectors.selectAccountLedgers(S()).values()].flatMap((l) => {
      const adj = l.movements.filter(
        (m) => m.kind === 'adjustment' && m.amountMinor !== 0 && !/your balance/i.test(m.label) && m.period === '2026-11',
      );
      const net = adj.reduce((sum, m) => sum + m.amountMinor, 0);
      const explained = net === 0 && adj.every((m) => refunded.has(Math.abs(m.amountMinor)));
      return explained ? [] : adj.map((m) => `${l.cardId} ${m.label}: ${m.amountMinor / 100}`);
    });
    if (process.env.SIM_DUMP) {
      const dump = [...selectors.selectAccountLedgers(S()).entries()].map(([id, l]) => ({
        id: S().cards.find((c) => c.id === id.replace('::foreign', ''))?.nickname + (id.endsWith('::foreign') ? ' USD' : ''),
        moves: [...l.movements].reverse().map((m) => `${m.date ? new Date(m.date).toISOString().slice(5, 16) : m.period} ${m.kind} ${m.label} ${m.amountMinor / 100}`),
      }));
      const cps = client.expoDb.getAllSync('SELECT card_id, leg, balance_minor, at, source, note FROM balance_checkpoints ORDER BY at');
      const inbox = client.expoDb.getAllSync('SELECT status, kind, merchant, amount_minor FROM sms_inbox ORDER BY occurred_on, occurred_at');
      const log = client.expoDb.getAllSync('SELECT outcome, reason, merchant, amount_minor FROM sms_log');
      (require('node:fs') as typeof import('node:fs')).writeFileSync(process.env.SIM_DUMP, JSON.stringify({ dump, cps, inbox, log, drafts: S().smsDrafts.length, trace, txns: S().history.transactions.map((t) => [t.name, t.amountMinor, S().subcategories.find((x) => x.id === t.subcategoryId)?.name]), msgs: all.flat().map((m) => m.text) }, null, 1));
    }
    expect(adjustments).toEqual([]);

    const expectedSpend = all.flat().reduce((sum, m) => sum + m.spend, 0);
    expect(selectors.selectBoardTotals(S()).paidMinor).toBe(expectedSpend);

    const nov = S().history.transactions.filter((t) => t.period === '2026-11');
    const incomeLines = new Set([lineId('Salary'), lineId('Interest / dividends')]);
    const recordedIncome = nov.filter((t) => incomeLines.has(t.subcategoryId)).reduce((s, t) => s + t.amountMinor, 0);
    const incomeMessages = all.flat().filter((m) => m.income).length;
    expect(nov.filter((t) => incomeLines.has(t.subcategoryId)).length).toBe(incomeMessages);
    expect(selectors.selectTotalIncome(S())).toBe(recordedIncome);

    expect(S().smsDrafts).toHaveLength(0);
  });
});
