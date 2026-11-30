/**
 * Money the bank says ARRIVED in an account this month — what a "money moved"
 * tick should record instead of the plan.
 *
 * A tick used to put the PLANNED figure into the account on the day it was
 * ticked. On the user's board Online read +294,533.59 on 1 Nov while the bank's
 * real inward credit was +452,000 on 30 Sep, so the books and the bank never
 * agreed. When the bank has texted an inward transfer, its amount and moment
 * are the fact; the plan is only a fallback.
 */

import { accountFragmentOf, matchAccountLeg, type OwnedAccount } from '~/features/sms/logic/accountMasks';
import { creditHint } from '~/features/sms/logic/smsCategoryHints';
import { isInterestCredit } from '~/features/sms/logic/smsReconcile';
import type { ParsedSms } from '~/features/sms/logic/smsParser';
import { alertMoment } from './balanceCheckpoints';

export interface BankInflow {
  amountMinor: number;
  at: Date;
  label: string;
  fingerprint: string;
}

export function bankInflowsFor(options: {
  cardId: string;
  /** "YYYY-MM" of the month being ticked. */
  period: string;
  accounts: readonly OwnedAccount[];
  messages: readonly { fingerprint: string; raw: string; status: string }[];
  parse: (raw: string) => ParsedSms | null;
  /** Fingerprints already recorded as own-account moves — their money is counted. */
  movedFingerprints: ReadonlySet<string>;
  /** The figure the dashboard asked for, to put the closest credit first. */
  plannedMinor: number;
}): BankInflow[] {
  const out: BankInflow[] = [];
  const seen = new Set<string>();
  for (const message of options.messages) {
    if (seen.has(message.fingerprint)) continue;
    seen.add(message.fingerprint);
    // Confirmed as income, or already a recorded move: counted elsewhere.
    if (message.status === 'confirmed' || options.movedFingerprints.has(message.fingerprint)) continue;
    const parsed = options.parse(message.raw);
    if (!parsed || parsed.direction !== 'credit' || parsed.amountMinor <= 0) continue;
    if (parsed.kind === 'reversal' || isInterestCredit(parsed)) continue;
    // Earned money (a salary) is income, not funding moved in.
    if (creditHint(`${parsed.merchant} ${parsed.raw}`) === 'income') continue;
    const match = matchAccountLeg(options.accounts, accountFragmentOf(parsed));
    if (!match || match.account.id !== options.cardId || match.leg !== 'primary') continue;
    const at = alertMoment(parsed.date, parsed.time);
    if (!at) continue;
    const period = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;
    // This month, or the last days of the one before (funding sent early).
    if (period !== options.period && !(period < options.period && isLastWeekBefore(at, options.period))) continue;
    out.push({ amountMinor: parsed.amountMinor, at, label: parsed.merchant || 'Transfer in', fingerprint: message.fingerprint });
  }
  return out.sort(
    (a, b) => Math.abs(a.amountMinor - options.plannedMinor) - Math.abs(b.amountMinor - options.plannedMinor),
  );
}

function isLastWeekBefore(at: Date, period: string): boolean {
  const [y, m] = period.split('-').map(Number);
  const start = new Date(y, m - 1, 1).getTime();
  return at.getTime() < start && start - at.getTime() <= 7 * 86_400_000;
}
