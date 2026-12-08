import { describe, expect, it } from 'vitest';
import { amountChoices, dateChoices, fieldsFromAnswer } from '~/features/sms/logic/userTeach';
import { buildTemplate, compileSkeleton, matchLearnedTemplate, setLearnedTemplates, type SmsTemplate } from '~/features/sms/logic/smsTemplates';
import { extractDate, extractTime } from '~/features/sms/logic/smsParser';

const READERS = { extractDate, extractTime };

/** A reminder the built-in reader does NOT know — no owed-money label. */
const NOTICE =
  'Hi! Your Dialog Home bill for NOV is ready. Please pay Rs. 5,410.00 on or before 14/12/2026 to keep your connection. Acc 214153245. Ignore if paid.';
const NEXT_MONTH =
  'Hi! Your Dialog Home bill for DEC is ready. Please pay Rs. 4,980.50 on or before 14/01/2027 to keep your connection. Acc 214153245. Ignore if paid.';

describe('choices offered to the user', () => {
  it('lists the money figures only — not the account, not the date parts', () => {
    expect(amountChoices(NOTICE)).toEqual([{ index: 0, label: 'Rs. 5,410.00', amountMinor: 541_000 }]);
  });

  it('lists the dates, as printed', () => {
    expect(dateChoices(NOTICE).map((d) => [d.label, d.iso])).toEqual([['14/12/2026', '2026-12-14']]);
    expect(dateChoices('due 16th December 2026 or 2026-12-20').map((d) => d.iso)).toEqual(['2026-12-16', '2026-12-20']);
  });
});

describe('learning from the answer', () => {
  const answer = { what: 'bill' as const, amountIndex: 0, date: dateChoices(NOTICE)[0] };

  it('builds a template that re-reads its own message', () => {
    const fields = fieldsFromAnswer(NOTICE, answer)!;
    expect(fields).toMatchObject({ direction: 'bill', kind: 'utility', currency: 'LKR', amount: '<n1>', date: '<n2>/<n3>/<n4>' });
    const built = buildTemplate(NOTICE, fields, READERS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    // No digit in it — the account and every figure are slots.
    expect(built.skeleton).not.toMatch(/\d/);
    expect(built.parsed).toMatchObject({ amountMinor: 541_000, date: '2026-12-14' });
  });

  it('reads NEXT month’s message — new amount, date and month name', () => {
    const fields = fieldsFromAnswer(NOTICE, answer)!;
    const built = buildTemplate(NOTICE, fields, READERS);
    if (!built.ok) throw new Error(built.reason);
    const template: SmsTemplate = {
      id: 't', skeleton: built.skeleton, direction: 'bill', kind: 'utility', currency: 'LKR',
      origin: 'user', status: 'trusted', hits: 0, misses: 0,
    };
    expect(compileSkeleton(template.skeleton)).not.toBeNull();
    setLearnedTemplates([template]);
    const hit = matchLearnedTemplate(NEXT_MONTH, READERS);
    setLearnedTemplates([]);
    expect(hit?.parsed).toMatchObject({ direction: 'bill', kind: 'utility', amountMinor: 498_050, date: '2027-01-14' });
  });

  it('money moved becomes a debit or credit template', () => {
    const text = 'Txn Alert: LKR 2,500.00 moved out of A/C ****5584 on 03/12/2026 via GOLDCLUB POS. Ref 88123.';
    const fields = fieldsFromAnswer(text, { what: 'moved', direction: 'debit', amountIndex: 0, date: dateChoices(text)[0] })!;
    expect(fields).toMatchObject({ direction: 'debit', kind: 'other' });
    expect(buildTemplate(text, fields, READERS).ok).toBe(true);
  });

  it('refuses an answer that points at nothing', () => {
    expect(fieldsFromAnswer(NOTICE, { what: 'bill', amountIndex: 99, date: null })).toBeNull();
  });
});
