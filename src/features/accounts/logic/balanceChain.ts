import type { Minor } from '~/shared/lib/money';

/*
 * ── Putting the bank's alerts in their real order ────────────────────────────
 *
 * Alerts do not reliably arrive, or even carry times, in the order the money
 * moved: NDB stamps to the minute (a transfer and its fee share 12:12), DFCC
 * prints no time at all (every alert that day reads 23:59:59), and SMS
 * delivery reorders them. Taking "the last one" then picks a balance from the
 * middle of the sequence, and the account is off by whatever came after it.
 *
 * Each alert states its amount AND the balance after it, so the balance
 * BEFORE it is known too (balance − amount). Alerts link where one's "before"
 * is another's "after" — a chain only the true order satisfies. That decides
 * ties and places an untimed alert between the timed ones it sits between.
 * When the arithmetic does not close (an amount unknown, a fee folded in), the
 * order is left exactly as the times give it.
 */

interface Chainable {
  balanceMinor: Minor;
  amountMinor?: Minor | null;
}

/** Above this, trying orders is not worth it — the arrival order is kept. */
const MAX_CHAIN = 8;

/**
 * The order in which these alerts' balances follow one another, or null when
 * no order makes the arithmetic close. `startBalance` (the balance just before
 * them, when known) is preferred as the chain's first "before".
 */
export function chainOrder<T extends Chainable>(alerts: readonly T[], startBalance?: Minor | null): T[] | null {
  if (alerts.length < 2) return [...alerts];
  if (alerts.length > MAX_CHAIN || alerts.some((a) => a.amountMinor == null)) return null;
  const before = (a: T) => a.balanceMinor - a.amountMinor!;
  const used = new Array<boolean>(alerts.length).fill(false);
  const path: T[] = [];
  const walk = (): boolean => {
    if (path.length === alerts.length) return true;
    const prev = path[path.length - 1];
    for (let i = 0; i < alerts.length; i += 1) {
      if (used[i]) continue;
      if (prev && before(alerts[i]) !== prev.balanceMinor) continue;
      used[i] = true;
      path.push(alerts[i]);
      if (walk()) return true;
      path.pop();
      used[i] = false;
    }
    return false;
  };
  // A chain that starts where the previous balance left off, first; then any.
  if (startBalance != null) {
    for (let i = 0; i < alerts.length; i += 1) {
      if (before(alerts[i]) !== startBalance) continue;
      used[i] = true;
      path.push(alerts[i]);
      if (walk()) return path;
      path.pop();
      used[i] = false;
    }
  }
  return walk() ? path : null;
}

interface Sequenceable extends Chainable {
  cardId: string;
  leg?: string | null;
  at: Date;
  source?: string | null;
}

/**
 * The checkpoints sorted by moment, with alerts that SHARE a moment (the same
 * minute, or a whole untimed day at 23:59:59) put in their chain order — so
 * "the last one" is the closing balance, not whichever SMS arrived last.
 * Times are never changed: an alert's transaction carries the same moment,
 * and pulling the two apart would book a false difference between them.
 */
export function sequenceCheckpoints<T extends Sequenceable>(checkpoints: readonly T[]): T[] {
  const sorted = checkpoints.slice().sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const out: T[] = [];
  const lastBalance = new Map<string, Minor>();
  for (let i = 0; i < sorted.length; ) {
    const at = new Date(sorted[i].at).getTime();
    let j = i;
    while (j < sorted.length && new Date(sorted[j].at).getTime() === at) j += 1;
    // Per account leg within the moment.
    const byLeg = new Map<string, T[]>();
    for (const cp of sorted.slice(i, j)) {
      const key = `${cp.cardId}|${cp.leg ?? ''}`;
      const list = byLeg.get(key);
      if (list) list.push(cp);
      else byLeg.set(key, [cp]);
    }
    for (const [key, group] of byLeg) {
      const sms = group.filter((cp) => cp.source !== 'manual');
      const ordered = sms.length > 1 ? (chainOrder(sms, lastBalance.get(key)) ?? sms) : sms;
      out.push(...group.filter((cp) => cp.source === 'manual'), ...ordered);
      const closing = ordered[ordered.length - 1] ?? group[group.length - 1];
      lastBalance.set(key, closing.balanceMinor);
    }
    i = j;
  }
  return out;
}
