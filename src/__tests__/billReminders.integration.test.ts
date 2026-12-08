import './harness/nativeMocks';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The CEB "PAYMENT REMINDER" that landed as "Couldn't read this message"
 * (2026-12-06): now a bill notice under BILL REMINDERS and on the Electricity
 * line until it is paid — and an unknown reminder format, taught once by the
 * user, is read by itself the next month.
 */

const CEB =
  'PAYMENT REMINDER\r\n\r\nA/C No: 4818257605.\r\n\r\nDear Customer,\r\n\r\nOur records indicate an outstanding amount of Rs. 9,583.81 on your electricity account for the month of NOV 2026.\r\nPlease pay this amount before 2026-12-16 to avoid delay interest of Rs. 90.81.\r\n\r\nIf settled already, please ignore this message.';
const DIALOG_NOV =
  'Hi! Your Dialog Home bill for NOV is ready. Please pay Rs. 5,410.00 on or before 14/12/2026 to keep your connection. Acc 214153245. Ignore if paid.';
const DIALOG_DEC =
  'Hi! Your Dialog Home bill for DEC is ready. Please pay Rs. 4,980.50 on or before 14/01/2027 to keep your connection. Acc 214153245. Ignore if paid.';
const ODD_DEBIT = 'Txn Alert: LKR 2,500.00 moved out of A/C ****5584 on 03/12/2026 via GOLDCLUB POS. Ref 88123.';

let store: typeof import('~/store/useAppStore');
let INBOX: string;
let teach: typeof import('~/features/sms/logic/userTeach');
let fingerprintMessage: typeof import('~/features/sms/logic/smsInbox').fingerprintMessage;
const S = () => store.useAppStore.getState();
const open = () => store.selectOpenBillNotices(S());
const sub = (name: string) => S().subcategories.find((s) => s.name === name)!;
/** Put a message in the "Couldn't read" list, as the drain does. */
function park(raw: string) {
  store.useAppStore.setState({ smsLearning: [{ fingerprint: fingerprintMessage(raw), raw, status: 'unread' }] });
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-06T11:26:00'));
  (await import('~/db/client')).initialiseDatabase();
  store = await import('~/store/useAppStore');
  teach = await import('~/features/sms/logic/userTeach');
  fingerprintMessage = (await import('~/features/sms/logic/smsInbox')).fingerprintMessage;
  INBOX = `file:///app/Documents/${(await import('~/features/sms/logic/smsInbox')).INBOX_FILENAME}`;
  S().refresh();
  S().setPeriod('2026-12');
  S().addCard({ nickname: 'Online', bankId: 'ndb', bankName: 'National Development Bank', isCard: false, accountNumber: '106001916796', last4: '6796', sortOrder: 0, createdAt: new Date('2026-11-01') } as never);
  const card = S().cards[0].id;
  const living = S().addCategory({ name: 'Living', cardId: card, icon: 'albums-outline', dueDay: 1 } as never).id;
  S().addSubcategory({ name: 'Electricity bill', categoryId: living, plannedMinor: 800_000, frequency: 'monthly', dueDay: 18 } as never);
  S().addSubcategory({ name: 'Wifi bill', categoryId: living, plannedMinor: 1_000_000, frequency: 'monthly', dueDay: 30 } as never);
});

describe('the CEB payment reminder', () => {
  it('becomes a bill reminder on the Electricity line — not a draft, not unreadable', () => {
    S().ingestSmsText(CEB);
    S().pruneSmsQueue();
    expect(S().smsDrafts.some((d) => d.parsed.raw === CEB)).toBe(false);
    expect(open()).toHaveLength(1);
    expect(open()[0]).toMatchObject({ lineId: sub('Electricity bill').id, daysLeft: 10 });
    expect(open()[0].notice).toMatchObject({ amountMinor: 958_381, dueOn: '2026-12-16', period: '2026-11', accountNumber: '4818257605' });
  });

  it('the same reminder sent twice is still one', () => {
    S().ingestSmsText(CEB);
    expect(S().billNotices).toHaveLength(1);
  });

  it('a line the user picks sticks through a re-send', () => {
    const id = S().billNotices[0].id;
    S().setBillNoticeLine(id, sub('Wifi bill').id);
    S().ingestSmsText(CEB);
    expect(open()[0].lineId).toBe(sub('Wifi bill').id);
    S().setBillNoticeLine(id, sub('Electricity bill').id);
  });

  it('paying the bill settles it', () => {
    S().addTransaction({ subcategoryId: sub('Electricity bill').id, name: 'CEB', amountMinor: 958_381, date: new Date('2026-12-08T10:00:00'), period: '2026-12', monthChecked: true });
    expect(open()).toEqual([]);
  });
});

describe('a format Smart Detect does not know, taught by the user', () => {
  it('cannot be read before', () => {
    expect((S().ingestSmsText(DIALOG_NOV))).toBeNull();
  });

  it('“A bill to pay · Rs. 5,410.00 · 14/12/2026” makes it a reminder', () => {
    park(DIALOG_NOV);
    const amount = teach.amountChoices(DIALOG_NOV)[0];
    const date = teach.dateChoices(DIALOG_NOV)[0];
    expect(S().teachLearningSms(fingerprintMessage(DIALOG_NOV), { what: 'bill', amountIndex: amount.index, date })).toBe('learned');
    expect(S().smsLearning).toEqual([]);
    const dialog = open().find((o) => o.notice.amountMinor === 541_000)!;
    expect(dialog.notice.dueOn).toBe('2026-12-14');
    // "Dialog … bill" fits the Wifi line by name.
    expect(dialog.lineId).toBe(sub('Wifi bill').id);
  });

  it('next month’s message is read by itself', () => {
    vi.setSystemTime(new Date('2027-01-05T09:00:00'));
    S().ingestSmsText(DIALOG_DEC);
    const next = open().find((o) => o.notice.amountMinor === 498_050)!;
    expect(next.notice.dueOn).toBe('2027-01-14');
    // Same account, so it replaces November's.
    expect(next.notice.accountNumber).toBe('214153245');
    expect(open().filter((o) => o.notice.accountNumber === '214153245')).toHaveLength(1);
  });

  it('“Money went out” turns an unread alert into a draft to confirm', () => {
    park(ODD_DEBIT);
    const result = S().teachLearningSms(fingerprintMessage(ODD_DEBIT), {
      what: 'moved',
      direction: 'debit',
      amountIndex: teach.amountChoices(ODD_DEBIT)[0].index,
      date: teach.dateChoices(ODD_DEBIT)[0],
    });
    expect(result).toBe('learned');
    expect(S().smsDrafts.find((d) => d.parsed.raw === ODD_DEBIT)?.parsed).toMatchObject({ direction: 'debit', amountMinor: 250_000, date: '2026-12-03' });
  });

  it('hiding a reminder removes it', () => {
    const id = open()[0].notice.id;
    S().dismissBillNotice(id);
    expect(open().some((o) => o.notice.id === id)).toBe(false);
  });
});

describe('“Hide other people’s accounts” is on (the user’s setting)', () => {
  const LECO =
    'LECO: Outstanding balance LKR 3,120.50 for A/C 0123456789. Due date: 16 Jan 2027.';

  it('a reminder delivered by the Shortcut still becomes a notice — its account is the utility’s', async () => {
    const { settingsRepo, SETTINGS_KEYS } = await import('~/db/repositories');
    settingsRepo.set(SETTINGS_KEYS.hideForeignAccounts, 'true');
    const files = (globalThis as Record<string, unknown>).__mockFiles as Map<string, string>;
    files.set(INBOX, `${LECO}\n`);
    S().drainSmsInbox();
    S().pruneSmsQueue();
    expect(S().billNotices.some((n) => n.amountMinor === 312_050 && n.accountNumber === '0123456789')).toBe(true);
  });

  it('a reminder an older build hid as “Not one of your accounts” comes back once', async () => {
    const { smsLogRepo } = await import('~/db/repositories');
    const { recoverSkippedBills } = await import('~/features/sms/services/smartLearn');
    const OLD = CEB.replace('4818257605', '4818250000').replace('9,583.81', '7,001.00');
    smsLogRepo.record({ raw: OLD, fingerprint: fingerprintMessage(OLD), outcome: 'skipped', reason: 'Not one of your accounts', amountMinor: 700_100, merchant: 'Electricity bill', kind: 'utility', occurredOn: '2026-12-16' });
    expect(recoverSkippedBills(() => S())).toBe(1);
    expect(S().billNotices.some((n) => n.amountMinor === 700_100)).toBe(true);
    // Once: the log no longer says it was someone else's.
    expect(recoverSkippedBills(() => S())).toBe(0);
  });
});
