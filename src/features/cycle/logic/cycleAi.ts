/**
 * What Ask AI is sent about a cycle, and how its answer is read.
 *
 * Numbers only: cycle lengths, today's cycle day, the windows the phone
 * already worked out, and test results. Never a name, never a note. The model
 * EXPLAINS the dates; it is told not to replace them, and its answer has no
 * field that could carry new ones.
 */

import { bestDays, cautionDays, fertileDays, type CycleModel, type Goal } from './cycle';
import { dayKind, KIND_WORD } from './guide';

export interface CycleInsight {
  headline: string;
  summary: string;
  tips: string[];
  /** Set when something in the numbers is worth a doctor's look. */
  doctor: string | null;
}

export const CYCLE_AI_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', description: 'One warm sentence, at most 12 words.' },
    summary: { type: 'string', description: '2–3 short sentences explaining the days, in plain words.' },
    tips: { type: 'array', items: { type: 'string' }, description: '3–4 practical tips for the goal, one sentence each.' },
    doctor: { type: 'string', description: 'When to see a doctor, if anything in the numbers suggests it; empty otherwise.' },
  },
  required: ['headline', 'summary', 'tips', 'doctor'],
} as const;

export const CYCLE_AI_SYSTEM = [
  'You explain a menstrual-cycle forecast to a couple, kindly and briefly, at a 12-year-old reading level.',
  'The dates were already computed from published fertility research and the logged cycles. Do not invent other dates or change them; explain them.',
  'Never call any day "safe". Calendar methods are not birth control: when the goal is avoiding pregnancy, say protection is the sure way.',
  'When trying to conceive: sex every 1–2 days in the fertile window, or every 2–3 days all cycle, folic acid 400 mcg daily; see a doctor after 12 months of trying (6 if 35 or older).',
  'Flag for a doctor: cycles under 21 or over 35 days, cycle lengths varying by more than 7 days, a period over 7 days, or a period late by 7+ days. A home pregnancy test is reliable from the first day of a missed period, or 21 days after sex if the date is not known.',
  'No emoji, no exclamation marks. Not medical advice.',
].join('\n');

export function cycleAiPrompt(model: CycleModel, goal: Goal, today: string): string {
  const s = model.stats;
  const t = model.today;
  const best = bestDays(model, today);
  const care = model.calendar.days && model.lateBy === 0 ? cautionDays(model, today) : null;
  const fertile = fertileDays(model, today);
  return [
    `Goal: ${goal === 'conceive' ? 'trying to conceive' : goal === 'avoid' ? 'avoiding pregnancy' : 'just tracking'}.`,
    `Logged cycle lengths (days, oldest first): ${s.lengths.length ? s.lengths.join(', ') : 'none yet — using a typical length'}.`,
    `Cycle length used: ${s.estimate} days. Period length: ${s.periodLength} days. Regular: ${s.regular === null ? 'not enough data' : s.regular ? 'yes' : 'no'}.`,
    `Today: cycle day ${t.cycleDay ?? 'unknown'}, shown as "${KIND_WORD[dayKind(model, goal, t)]}".`,
    model.lateBy > 0 ? `The period is ${model.lateBy} days late.` : `Next period expected ${model.nextPeriod ?? 'unknown'}.`,
    `Today is ${today}. Fertile days ahead: ${fertile ? `${fertile.from} to ${fertile.to}` : 'none found'}. Best days ahead: ${best ? `${best.from} to ${best.to}` : 'none found'}. For avoiding pregnancy: ${care ? `protection from ${care.from} to ${care.to}, other days lower but not zero` : 'protection every day, no day can be ruled out'}.`,
    `Ovulation estimate rests on: ${model.current?.source ?? 'nothing yet'}${model.current?.source === 'lh' ? ' (a positive LH test)' : ''}.`,
    'Explain what this means for the goal and give tips.',
  ].join('\n');
}

export function readCycleInsight(data: unknown): CycleInsight | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const headline = str(d.headline);
  const summary = str(d.summary);
  if (!headline && !summary) return null;
  const tips = Array.isArray(d.tips) ? d.tips.map(str).filter(Boolean).slice(0, 5) : [];
  return { headline, summary, tips, doctor: str(d.doctor) || null };
}
