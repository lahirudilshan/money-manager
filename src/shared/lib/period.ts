/**
 * Periods as date spans — the language of the shared period picker
 * (~/shared/components/period). A span is [from, to): local midnights, `to`
 * exclusive. Pure, no React.
 */

export interface DateSpan {
  /** Inclusive, local midnight. */
  from: Date;
  /** Exclusive, local midnight of the day after the last day. */
  to: Date;
}

/** The span is exactly one calendar month. */
export function isWholeMonth(span: DateSpan): boolean {
  const { from, to } = span;
  return (
    from.getDate() === 1 &&
    to.getDate() === 1 &&
    (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth()) === 1
  );
}

/**
 * Step a span back (-1) or forward (+1) by its own length — the ‹ › arrows.
 * Whole months step by months (Nov → Oct, Q → Q) so a 31-day month does not
 * drift into the next; anything else steps by days.
 */
export function shiftSpan(span: DateSpan, dir: -1 | 1): DateSpan {
  const { from, to } = span;
  if (from.getDate() === 1 && to.getDate() === 1) {
    const months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
    if (months > 0) {
      return {
        from: new Date(from.getFullYear(), from.getMonth() + dir * months, 1),
        to: new Date(to.getFullYear(), to.getMonth() + dir * months, 1),
      };
    }
  }
  const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
  return {
    from: new Date(from.getFullYear(), from.getMonth(), from.getDate() + dir * days),
    to: new Date(to.getFullYear(), to.getMonth(), to.getDate() + dir * days),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "December", "2 Dec", "1 – 7 Dec", "2026", "Oct – Dec" — the span in words (year only when not this one). */
export function spanLabel(span: DateSpan, today: Date = new Date()): string {
  const { from } = span;
  const last = new Date(span.to.getTime() - 86_400_000);
  const year = (d: Date) => (d.getFullYear() !== today.getFullYear() ? ` ${d.getFullYear()}` : '');
  if (from.getTime() === new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime()) {
    return `${from.getDate()} ${MONTHS[from.getMonth()]}${year(from)}`;
  }
  if (from.getDate() === 1 && span.to.getDate() === 1) {
    if (from.getMonth() === 0 && span.to.getMonth() === 0 && span.to.getFullYear() === from.getFullYear() + 1) {
      return String(from.getFullYear());
    }
    if (from.getFullYear() === last.getFullYear() && from.getMonth() === last.getMonth()) {
      const long = from.toLocaleDateString('en-GB', { month: 'long' });
      return `${long}${year(from)}`;
    }
    return `${MONTHS[from.getMonth()]}${from.getFullYear() !== last.getFullYear() ? ` ${from.getFullYear()}` : ''} – ${MONTHS[last.getMonth()]}${year(last)}`;
  }
  if (from.getFullYear() === last.getFullYear() && from.getMonth() === last.getMonth()) {
    return `${from.getDate()} – ${last.getDate()} ${MONTHS[last.getMonth()]}${year(last)}`;
  }
  return `${from.getDate()} ${MONTHS[from.getMonth()]}${from.getFullYear() !== last.getFullYear() ? ` ${from.getFullYear()}` : ''} – ${last.getDate()} ${MONTHS[last.getMonth()]}${year(last)}`;
}

// ── Period scale ────────────────────────────────────────────────────────────

/** The unit the period bar steps in. 'custom' = any other span. */
export type PeriodScale = 'day' | 'week' | 'month' | 'year' | 'custom';

/** Which unit a span is exactly: one day, a Monday week, a calendar month or year. */
export function spanScale(span: DateSpan): PeriodScale {
  const { from, to } = span;
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  if (days === 1) return 'day';
  if (days === 7 && from.getDay() === 1) return 'week';
  if (isWholeMonth(span)) return 'month';
  if (from.getMonth() === 0 && from.getDate() === 1 && to.getMonth() === 0 && to.getDate() === 1 && to.getFullYear() === from.getFullYear() + 1) {
    return 'year';
  }
  return 'custom';
}

/** The day / week / month / year that contains `anchor`. */
export function scaleSpan(scale: Exclude<PeriodScale, 'custom'>, anchor: Date): DateSpan {
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  const d = anchor.getDate();
  switch (scale) {
    case 'day':
      return { from: new Date(y, m, d), to: new Date(y, m, d + 1) };
    case 'week': {
      const offset = (anchor.getDay() + 6) % 7;
      return { from: new Date(y, m, d - offset), to: new Date(y, m, d - offset + 7) };
    }
    case 'month':
      return { from: new Date(y, m, 1), to: new Date(y, m + 1, 1) };
    case 'year':
      return { from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1) };
  }
}

/** The span holds today. */
export function spanHoldsToday(span: DateSpan, now: Date = new Date()): boolean {
  return now.getTime() >= span.from.getTime() && now.getTime() < span.to.getTime();
}
