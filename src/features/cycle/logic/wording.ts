/**
 * Cycle add-on wording. One person is tracked — the user, or their wife or
 * girlfriend — and every sentence has to read right for both.
 */

import type { Goal } from './cycle';

export type Relation = 'partner' | 'self';

export interface Who {
  relation: Relation;
  name: string | null;
}

/** "Nimali's" / "her" / "your". */
export function possessive(who: Who): string {
  if (who.relation === 'self') return 'your';
  return who.name?.trim() ? `${who.name.trim()}'s` : 'her';
}

/** The same, capitalised for the start of a sentence. */
export function Possessive(who: Who): string {
  const p = possessive(who);
  return p.charAt(0).toUpperCase() + p.slice(1);
}

export const GOALS: readonly { key: Goal; title: string; line: string; icon: string }[] = [
  { key: 'conceive', title: 'Trying for a baby', line: 'See the best days to try', icon: 'heart-outline' },
  { key: 'avoid', title: 'Avoiding a pregnancy', line: 'See when to take extra care', icon: 'lock-closed-outline' },
  { key: 'track', title: 'Just keeping track', line: 'Know when the next period is coming', icon: 'calendar-outline' },
];
