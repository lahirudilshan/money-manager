import { describe, expect, it } from 'vitest';
import { waitingFor } from '~/features/accounts/logic/waitingDrafts';
import { parseSms } from '~/features/sms/logic/smsParser';

/**
 * The user's Online account on 1 Dec: three NDB messages waiting in Smart
 * Detect, the bank's latest balance (16:53) 9,200 below Dayly's. Only the
 * Starlink bill is in THAT gap — the earlier two were already part of the
 * 06:05 balance.
 */
const online = { id: 'online', isCard: false, archivedAt: null, accountNumber: '106001916796', last4: '6796', foreignAccountNumber: null, foreignLast4: null } as never;
const drafts = [
  'LKR 25.83 debited from AC XXXXXXXX6796 on 30 Nov 2026 21:25 as Debit Arrangement. Avl Bal 295,606.23 Call 94112448888 for info',
  'LKR 122,867.00 debited from AC XXXXXXXX6796 on 01 Dec 2026 06:05 as Transfer Out. Avl Bal 137,714.23 Call 94112448888 for info',
  'LKR 9,200.00 debited from AC XXXXXXXX6796 as POS TXN on 01 Dec 2026 16:53 at STARLINK INTERNET.2DS 94. Avl Bal 128,514.23 Call 94112448888 for info',
].map((raw) => ({ parsed: parseSms(raw)! }));

describe('payments waiting in Smart Detect for an account', () => {
  it('counts only what falls inside the gap — since the previous bank balance', () => {
    const w = waitingFor(drafts, [online], 'online', null, 'LKR', new Date('2026-12-01T16:53:59'), new Date('2026-12-01T06:05:59'));
    expect(w.count).toBe(1);
    expect(w.minor).toBe(-920_000);
    expect(w.names.join(' ')).toMatch(/STARLINK/i);
  });

  it('nothing after the bank balance counts', () => {
    const w = waitingFor(drafts, [online], 'online', null, 'LKR', new Date('2026-12-01T06:05:59'), new Date('2026-11-30T22:19:59'));
    expect(w.minor).toBe(-12_286_700);
  });
});
