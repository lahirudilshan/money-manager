/**
 * Was this account's balance typed in earlier the same day as a new entry?
 *
 * "Set to your balance" says "the account holds X right now, everything
 * included". An entry logged afterwards with today's date lands AFTER that
 * figure and is subtracted again — even when it is a catch-up for spending the
 * typed balance already reflected (Household, 1 Dec: balance set to 21,612.24
 * at 15:33, then the 28,387.76 of groceries that explained it logged at 19:25
 * → −6,775.52). The app cannot tell which it is, so the add screens ask; this
 * finds when to.
 */

export interface CheckpointLike {
  cardId: string;
  at: Date | number;
  source: string;
  leg: string | null;
  deletedAt?: Date | number | null;
}

function ms(value: Date | number): number {
  return value instanceof Date ? value.getTime() : value;
}

function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The latest hand-typed balance on `cardId` set on `date`'s day before `date`, or null. */
export function balanceSetEarlier<T extends CheckpointLike>(
  checkpoints: readonly T[],
  cardId: string | null | undefined,
  date: Date,
): T | null {
  if (!cardId) return null;
  let found: T | null = null;
  for (const c of checkpoints) {
    if (c.cardId !== cardId || c.source !== 'manual' || c.leg || c.deletedAt) continue;
    const at = ms(c.at);
    if (at >= date.getTime() || !sameLocalDay(new Date(at), date)) continue;
    if (!found || at > ms(found.at)) found = c;
  }
  return found;
}

/** A moment just before the balance was set, so the entry falls inside it. */
export function justBefore(checkpoint: CheckpointLike): Date {
  return new Date(ms(checkpoint.at) - 1000);
}
