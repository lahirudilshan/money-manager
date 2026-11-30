/**
 * How reminder times read on screen and on the lock screen. Plain words,
 * sentence case, no emoji (see the dayly-ui skill).
 */

import { DAY, MINUTE, type AlertStyle, type Occurrence, type RepeatKind, type ReminderSpec } from './reminders';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "9:05 AM" — 12-hour, the way Sri Lankan phones are usually set. */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "Today", "Tomorrow", "Yesterday", "Fri", "Fri 12 Dec", "12 Dec 2027". */
export function formatDay(ms: number, now: number): string {
  const diff = Math.round((startOfDay(ms) - startOfDay(now)) / DAY);
  const d = new Date(ms);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return WEEKDAY_LONG[d.getDay()];
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return `${WEEKDAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}${sameYear ? '' : ` ${d.getFullYear()}`}`;
}

/** "Today, 9:00 AM", "Tomorrow, 2:00 – 5:00 PM", "Fri 12 Dec, 6:00 PM". */
export function formatWhen(occ: Pick<Occurrence, 'at' | 'end'>, now: number): string {
  const day = formatDay(occ.at, now);
  if (occ.end == null) return `${day}, ${formatClock(occ.at)}`;
  const sameDay = startOfDay(occ.at) === startOfDay(occ.end);
  if (!sameDay) return `${day}, ${formatClock(occ.at)} → ${formatDay(occ.end, now)}, ${formatClock(occ.end)}`;
  const a = formatClock(occ.at);
  const b = formatClock(occ.end);
  // "2:00 – 5:00 PM" when both halves share AM/PM.
  const shared = a.slice(-2) === b.slice(-2);
  return `${day}, ${shared ? a.slice(0, -3) : a} – ${b}`;
}

/** "in 5 min", "in 2 h 10 min", "in 3 days", "5 min ago", "now". */
export function formatRelative(ms: number, now: number): string {
  const diff = ms - now;
  const abs = Math.abs(diff);
  const ago = diff < 0;
  if (abs < MINUTE) return 'now';
  let text: string;
  if (abs < 60 * MINUTE) text = `${Math.round(abs / MINUTE)} min`;
  else if (abs < DAY) {
    const h = Math.floor(abs / (60 * MINUTE));
    const m = Math.round((abs - h * 60 * MINUTE) / MINUTE);
    text = m && h < 10 ? `${h} h ${m} min` : `${h} h`;
  } else {
    const days = Math.round(abs / DAY);
    text = `${days} ${days === 1 ? 'day' : 'days'}`;
  }
  return ago ? `${text} ago` : `in ${text}`;
}

/** "A day before", "1 hour before", "15 min before". */
export function describeLead(min: number): string {
  if (min % (60 * 24 * 7) === 0) {
    const w = min / (60 * 24 * 7);
    return w === 1 ? 'A week before' : `${w} weeks before`;
  }
  if (min % (60 * 24) === 0) {
    const d = min / (60 * 24);
    return d === 1 ? 'A day before' : `${d} days before`;
  }
  if (min % 60 === 0) {
    const h = min / 60;
    return h === 1 ? '1 hour before' : `${h} hours before`;
  }
  return `${min} min before`;
}

export function describeEvery(min: number): string {
  if (min % 60 === 0) return min === 60 ? 'Every hour' : `Every ${min / 60} hours`;
  return `Every ${min} min`;
}

export const REPEAT_LABELS: Record<RepeatKind, string> = {
  none: 'Once',
  daily: 'Every day',
  weekdays: 'Weekdays',
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
};

/** "Every day", "Mon, Wed, Fri", "Monthly on the 15th", plus "every 2 hours". */
export function describeRepeat(spec: Pick<ReminderSpec, 'repeat' | 'repeatDays' | 'startsAt' | 'everyMin' | 'endsAt'>): string {
  const start = new Date(spec.startsAt);
  let text: string;
  switch (spec.repeat) {
    case 'weekly': {
      const days = spec.repeatDays.length ? spec.repeatDays : [start.getDay()];
      text = days.length === 7 ? 'Every day' : `Every ${days.map((d) => WEEKDAY_SHORT[d]).join(', ')}`;
      break;
    }
    case 'monthly':
      text = `Monthly on the ${ordinal(start.getDate())}`;
      break;
    case 'yearly':
      text = `Every year on ${start.getDate()} ${MONTH_SHORT[start.getMonth()]}`;
      break;
    default:
      text = REPEAT_LABELS[spec.repeat];
  }
  if (spec.everyMin && spec.endsAt != null) {
    const every = describeEvery(spec.everyMin).toLowerCase();
    text = spec.repeat === 'none' ? every.replace(/^e/, 'E') : `${text}, ${every}`;
  }
  return text;
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

export const ALERT_INFO: Record<AlertStyle, { label: string; line: string; icon: string }> = {
  alarm: {
    label: 'Alarm',
    line: 'Rings like an alarm until you tap Got it, even on silent.',
    icon: 'alarm-outline',
  },
  nag: {
    label: 'Keep reminding',
    line: 'A notification with sound that comes back until you tap Got it.',
    icon: 'repeat-outline',
  },
  gentle: {
    label: 'Once',
    line: 'One quiet notification, like the Reminders app.',
    icon: 'notifications-outline',
  },
};
