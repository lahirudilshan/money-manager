/**
 * Where the books and the bank part ways.
 *
 * The app's balance is the opening balance plus everything the user recorded —
 * it never follows the bank (see accountLedger.ts). So when it disagrees with
 * the bank, something was not recorded (a missed SMS, a payment never logged)
 * or was recorded wrongly. A single "you are 5,000 out" says nothing about
 * where; the bank's own balances, scattered through its alerts, say exactly
 * where.
 *
 * Between two consecutive bank balances the account changed by
 * `bank delta`; the books changed by the sum of recorded movements in that
 * window. Any difference happened INSIDE that window — between those two
 * alerts — which is usually a few hours and a handful of messages, small
 * enough to find the missing payment by eye.
 */

import type { Minor } from '~/shared/lib/money';

export interface ReconcileMovement {
  amountMinor: Minor;
  /** When it happened; undated movements are reported, never placed. */
  date: Date | string | null;
  label: string;
  kind: string;
}

export interface BankBalance {
  balanceMinor: Minor;
  at: Date | string | number;
  /** The alert's merchant / reference, to show the user which message it was. */
  note?: string | null;
}

export interface BankGap {
  /** The window the money went missing in: (from, to]. */
  from: Date;
  to: Date;
  bankFromMinor: Minor;
  bankToMinor: Minor;
  /** What the bank says changed in the window. */
  bankDeltaMinor: Minor;
  /** What the books recorded in the same window. */
  recordedDeltaMinor: Minor;
  /** bank − recorded: negative = money LEFT that was not recorded. */
  gapMinor: Minor;
  /** The bank alert that closes the window. */
  note: string | null;
  /** What was recorded in the window, to compare against. */
  recorded: ReconcileMovement[];
}

export interface BankReconciliation {
  gaps: BankGap[];
  /** Movements with no date — they cannot be placed in any window. */
  undated: ReconcileMovement[];
  /** Sum of every gap: how far the books drifted from the bank, first to last alert. */
  totalGapMinor: Minor;
}

const time = (value: Date | string | number) => new Date(value).getTime();

/**
 * Compare recorded movements against the bank's balances, window by window.
 *
 * Balances sharing a moment (a CEFTS transfer and its fee in one minute, or two
 * time-less DFCC alerts on one day) are read as ONE checkpoint — the bank's
 * figure at the end of that moment is the last balance reported for it — so the
 * pair never shows as +25 / −25.
 */
export function reconcileWithBank(
  movements: readonly ReconcileMovement[],
  balances: readonly BankBalance[],
  /** Differences this small are rounding, not money. */
  toleranceMinor: Minor = 1,
): BankReconciliation {
  const undated = movements.filter((m) => m.date == null);
  const dated = movements
    .filter((m) => m.date != null)
    .map((m) => ({ m, t: time(m.date!) }))
    .sort((a, b) => a.t - b.t);

  // One checkpoint per moment, keeping the last-reported balance of each.
  const byMoment = new Map<number, BankBalance>();
  for (const balance of [...balances].sort((a, b) => time(a.at) - time(b.at))) {
    byMoment.set(time(balance.at), balance);
  }
  const checkpoints = [...byMoment.entries()].sort((a, b) => a[0] - b[0]);

  const gaps: BankGap[] = [];
  let total = 0;
  let i = 0;
  for (let k = 1; k < checkpoints.length; k += 1) {
    const [fromT, from] = checkpoints[k - 1];
    const [toT, to] = checkpoints[k];
    while (i < dated.length && dated[i].t <= fromT) i += 1;
    const inWindow: ReconcileMovement[] = [];
    let recorded = 0;
    for (let j = i; j < dated.length && dated[j].t <= toT; j += 1) {
      inWindow.push(dated[j].m);
      recorded += dated[j].m.amountMinor;
    }
    const bankDelta = to.balanceMinor - from.balanceMinor;
    const gap = bankDelta - recorded;
    if (Math.abs(gap) > toleranceMinor) {
      total += gap;
      gaps.push({
        from: new Date(fromT),
        to: new Date(toT),
        bankFromMinor: from.balanceMinor,
        bankToMinor: to.balanceMinor,
        bankDeltaMinor: bankDelta,
        recordedDeltaMinor: recorded,
        gapMinor: gap,
        note: to.note ?? null,
        recorded: inWindow,
      });
    }
  }
  return { gaps, undated, totalGapMinor: total };
}

/** A bank message the app holds, with what became of it. */
export interface StoredMessage {
  fingerprint: string;
  raw: string;
  /** 'pending' | 'confirmed' | 'dismissed' | a log outcome ('skipped', 'ignored'…). */
  status: string;
  /** When the money moved, from the message itself. */
  at: Date;
  /** Signed, in the account's currency: money out is negative. */
  amountMinor: Minor;
  label: string;
}

export interface GapExplanation {
  gap: BankGap;
  /** Messages in the window whose amounts make up the gap; empty when none do. */
  messages: StoredMessage[];
  /**
   * Money that ARRIVED unrecorded while the same card's foreign leg sent out a
   * conversion the user never recorded (dismissed or still waiting): the
   * rupees from that USD. Its amount cannot match — it is in another currency.
   */
  conversion?: StoredMessage;
}

/**
 * Which messages account for a gap — the payment the books are missing.
 *
 * Looks inside the gap's window only, at messages for this account, for one
 * whose amount IS the gap, or two that add up to it (an ATM withdrawal and its
 * 30-rupee fee, a transfer and its 25-rupee charge). Nothing found means no
 * message the app holds explains it: a payment the phone never forwarded.
 */
export function explainGaps(
  gaps: readonly BankGap[],
  messages: readonly StoredMessage[],
  toleranceMinor: Minor = 1,
): GapExplanation[] {
  return gaps.map((gap) => {
    const inWindow = messages.filter(
      (m) => m.at.getTime() > gap.from.getTime() && m.at.getTime() <= gap.to.getTime(),
    );
    const near = (sum: number) => Math.abs(sum - gap.gapMinor) <= toleranceMinor;
    const single = inWindow.find((m) => near(m.amountMinor));
    if (single) return { gap, messages: [single] };
    for (let a = 0; a < inWindow.length; a += 1) {
      for (let b = a + 1; b < inWindow.length; b += 1) {
        if (near(inWindow[a].amountMinor + inWindow[b].amountMinor)) {
          return { gap, messages: [inWindow[a], inWindow[b]] };
        }
      }
    }
    return { gap, messages: [] };
  });
}
