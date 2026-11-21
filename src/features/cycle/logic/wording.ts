/**
 * Cycle add-on wording. One person is tracked — the user, or their wife or
 * girlfriend — and every sentence has to read right for both.
 */

import type { Goal, Level, Phase } from './cycle';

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
  { key: 'conceive', title: 'Trying for a baby', line: 'Show the days with the best chance', icon: 'heart-outline' },
  { key: 'avoid', title: 'Avoiding a pregnancy', line: 'Show the days to take extra care', icon: 'shield-checkmark-outline' },
  { key: 'track', title: 'Just keeping track', line: 'Periods and the fertile window', icon: 'calendar-outline' },
];

export const LEVEL_WORD: Record<Level, string> = {
  low: 'Low chance',
  medium: 'Some chance',
  high: 'High chance',
  peak: 'Peak chance',
};

export const PHASE_WORD: Record<Phase, string> = {
  period: 'Period',
  'predicted-period': 'Period expected',
  fertile: 'Fertile window',
  ovulation: 'Ovulation day (estimated)',
  follicular: 'Before the fertile window',
  luteal: 'After ovulation',
};

/**
 * The one line under today's ring — what today means for this goal.
 *
 * For someone avoiding a pregnancy no day is ever called "safe": the calendar
 * can only say a chance is lower, and the copy says so.
 */
export function todayLine(goal: Goal, level: Level, caution: boolean, phase: Phase): string {
  if (goal === 'avoid') {
    if (caution) return 'Fertile time. Use protection or skip today.';
    if (phase === 'period' || phase === 'predicted-period') return 'Lower chance, not zero. Protection is still the sure way.';
    return 'Lower chance today, not zero.';
  }
  if (goal === 'conceive') {
    if (level === 'peak') return 'One of the best days to try.';
    if (level === 'high') return 'A good day to try.';
    if (level === 'medium') return 'Some chance. The best days are close.';
    return 'Low chance today. Rest and relax.';
  }
  if (phase === 'period') return 'Period day. Go gently.';
  if (level === 'peak' || level === 'high') return 'In the fertile window.';
  return LEVEL_WORD[level] + ' of pregnancy today.';
}
