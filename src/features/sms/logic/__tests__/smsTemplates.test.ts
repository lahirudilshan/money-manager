import { afterEach, describe, expect, it } from 'vitest';
import { extractDate, extractTime, learnedTemplateOf, parseSms, parseSmsBuiltIn } from '../smsParser';
import {
  buildTemplate,
  compileSkeleton,
  judgeTemplate,
  setLearnedTemplates,
  tokeniseNumbers,
  type LocatedFields,
  type SmsTemplate,
} from '../smsTemplates';

const readers = { extractDate, extractTime };

/** A format no built-in reader knows — a made-up bank's alert. */
const UNSEEN = 'Kandy Rural Bank: Purchase LKR 2,450.75 made at GREEN LEAF CAFE with card ending 8812 on 14/11/26 time 19:42. Thank you.';
const UNSEEN_NEXT = 'Kandy Rural Bank: Purchase LKR 980.00 made at CITY PHARMACY KANDY with card ending 8812 on 15/11/26 time 08:05. Thank you.';

/** What the model answers for UNSEEN — in tokens, never digits. */
function answerFor(text: string): LocatedFields {
  const { masked } = tokeniseNumbers(text);
  expect(masked).not.toMatch(/\d(?![^<]*>)/); // no bare digit survives
  return {
    direction: 'debit',
    kind: 'purchase',
    currency: 'LKR',
    amount: 'LKR <n1>',
    merchant: 'GREEN LEAF CAFE',
    account: '<n2>',
    date: '<n3>/<n4>/<n5>',
    time: '<n6>:<n7>',
  };
}

function templateFrom(text: string, status: SmsTemplate['status'] = 'provisional'): SmsTemplate {
  const built = buildTemplate(text, answerFor(text), readers);
  if (!built.ok) throw new Error(built.reason);
  return {
    id: 't1',
    skeleton: built.skeleton,
    direction: 'debit',
    kind: 'purchase',
    currency: 'LKR',
    origin: 'ai',
    status,
    hits: 0,
    misses: 0,
  };
}

afterEach(() => setLearnedTemplates([]));

describe('tokeniseNumbers', () => {
  it('replaces every number, so no digit reaches the model', () => {
    const { masked, tokens } = tokeniseNumbers('Rs 1,250.00 from A/C XXXX4150 on 24/07/26');
    expect(masked).toBe('Rs <n1> from A/C XXXX<n2> on <n3>/<n4>/<n5>');
    expect(tokens.map((t) => t.value)).toEqual(['1,250.00', '4150', '24', '07', '26']);
  });
});

describe('buildTemplate', () => {
  it('compiles a digit-free skeleton that reads its own message back', () => {
    const built = buildTemplate(UNSEEN, answerFor(UNSEEN), readers);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.skeleton).not.toMatch(/\d/);
    expect(built.skeleton).toContain('{amount}');
    expect(built.skeleton).toContain('{merchant}');
    expect(built.parsed.amountMinor).toBe(245075);
    expect(built.parsed.merchant).toBe('GREEN LEAF CAFE');
    expect(built.parsed.account).toBe('8812');
    expect(built.parsed.date).toBe('2026-11-14');
    expect(built.parsed.time).toBe('19:42');
  });

  it('refuses a span the model invented', () => {
    const built = buildTemplate(UNSEEN, { ...answerFor(UNSEEN), merchant: 'KEELLS SUPER' }, readers);
    expect(built.ok).toBe(false);
  });

  it('refuses an amount that is not exactly one number', () => {
    const built = buildTemplate(UNSEEN, { ...answerFor(UNSEEN), amount: '<n1> <n2>' }, readers);
    expect(built.ok).toBe(false);
  });

  it('refuses a template with too little fixed wording to be specific', () => {
    const built = buildTemplate(
      'LKR 500.00 ABC',
      { direction: 'debit', kind: 'purchase', currency: 'LKR', amount: '<n1>', merchant: 'ABC' },
      readers,
    );
    expect(built.ok).toBe(false);
  });

  it('refuses a merchant span that swallows a number', () => {
    const built = buildTemplate(
      UNSEEN,
      { ...answerFor(UNSEEN), merchant: 'GREEN LEAF CAFE with card ending <n2>', account: undefined },
      readers,
    );
    expect(built.ok).toBe(false);
  });
});

describe('learned templates in parseSms', () => {
  it('the built-in parser cannot read the unseen format', () => {
    expect(parseSmsBuiltIn(UNSEEN_NEXT)).toBeNull();
  });

  it('reads the NEXT message of the learned shape offline', () => {
    setLearnedTemplates([templateFrom(UNSEEN)]);
    const parsed = parseSms(UNSEEN_NEXT);
    expect(parsed).toMatchObject({
      direction: 'debit',
      kind: 'purchase',
      amountMinor: 98000,
      currency: 'LKR',
      merchant: 'CITY PHARMACY KANDY',
      account: '8812',
      date: '2026-11-15',
      time: '08:05',
    });
    expect(learnedTemplateOf(UNSEEN_NEXT)?.id).toBe('t1');
  });

  it('never re-reads a message the built-in parser already reads', () => {
    setLearnedTemplates([templateFrom(UNSEEN)]);
    const known = 'Your A/C XXXXXXXX6796 debited LKR 1,200.00 at KEELLS SUPER on 24/07/26';
    if (parseSmsBuiltIn(known)) expect(learnedTemplateOf(known)).toBeNull();
  });

  it('does not match a different message that only shares words', () => {
    setLearnedTemplates([templateFrom(UNSEEN)]);
    expect(
      parseSms('Kandy Rural Bank: Get 20% off at GREEN LEAF CAFE this weekend. T&C apply. Reply STOP to opt out'),
    ).toBeNull();
  });

  it('a disabled template is not used', () => {
    setLearnedTemplates([templateFrom(UNSEEN, 'disabled')]);
    expect(parseSms(UNSEEN_NEXT)).toBeNull();
  });
});

describe('compileSkeleton', () => {
  it('rejects a skeleton carrying digits — shared skeletons must not', () => {
    expect(compileSkeleton('Debited LKR {amount} from account 4150 at {merchant}')).toBeNull();
  });

  it('rejects an unknown slot and a skeleton with no amount', () => {
    expect(compileSkeleton('Debited LKR {amount} at {shop}')).toBeNull();
    expect(compileSkeleton('Debited at {merchant} today, thank you')).toBeNull();
  });

  it('rejects two free-text slots back to back', () => {
    expect(compileSkeleton('Debited LKR {amount} at {merchant}{any} thank you')).toBeNull();
  });
});

describe('judgeTemplate', () => {
  it('a confirmation trusts it; repeated misses switch it off', () => {
    const start = { status: 'provisional' as const, hits: 0, misses: 0 };
    expect(judgeTemplate(start, 'confirmed').status).toBe('trusted');
    const once = judgeTemplate(start, 'corrected');
    expect(once.status).toBe('provisional');
    expect(judgeTemplate(once, 'dismissed').status).toBe('disabled');
  });

  it('a well-proven template survives an occasional correction', () => {
    expect(judgeTemplate({ status: 'trusted', hits: 9, misses: 1 }, 'corrected').status).toBe('trusted');
  });
});
