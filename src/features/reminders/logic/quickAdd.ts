/**
 * Quick add: one line in plain words → a reminder.
 *
 *   "Pay electricity bill tomorrow 6pm"
 *   "Call mum every Sunday at 7"
 *   "Drink water every 2 hours from 9am to 5pm"
 *   "Pick up the kids between 2 and 3:30pm"
 *   "Take the cake out in 25 min"
 *   "Wake me at 5:30 alarm"
 *
 * Offline and deterministic — nothing is sent anywhere. What it recognises is
 * cut out of the text, and what is left is the title. Anything it does not
 * understand stays in the title, where the user can see it, rather than being
 * guessed into a time.
 */

import type { AlertStyle, RepeatKind } from './reminders';

export interface QuickAddResult {
  title: string;
  startsAt: number | null;
  endsAt: number | null;
  repeat: RepeatKind;
  repeatDays: number[];
  everyMin: number | null;
  alert: AlertStyle | null;
  /** The phrases that were understood, for the "We read:" chips. */
  understood: string[];
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const DAY_WORD = `(?:${Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|')})`;
const MONTH_WORD = `(?:${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})`;

/** Named times of day. */
const PARTS: Record<string, [number, number]> = {
  noon: [12, 0],
  midday: [12, 0],
  midnight: [23, 59],
  morning: [9, 0],
  afternoon: [14, 0],
  evening: [18, 0],
  tonight: [20, 0],
  night: [21, 0],
};

const TIME = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?`;

interface Clock {
  h: number;
  m: number;
  /** am/pm was written, so the hour is certain. */
  explicit: boolean;
}

function toClock(hRaw: string, mRaw: string | undefined, ap: string | undefined): Clock | null {
  let h = Number(hRaw);
  const m = mRaw ? Number(mRaw) : 0;
  if (!Number.isFinite(h) || h > 23 || m > 59) return null;
  const mer = ap?.replace(/\./g, '');
  if (mer) {
    if (h < 1 || h > 12) return null;
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    return { h, m, explicit: true };
  }
  // "18:00" is certain; a bare "7" is not — see `guessMeridiem`.
  return { h, m, explicit: h >= 13 || h === 0 || Boolean(mRaw && hRaw.length === 2 && h >= 10) };
}

/**
 * A bare hour like "at 7" means the next sensible 7: 1–6 are afternoon/
 * evening (nobody sets "call mum at 3" for 3 AM), 7–11 morning unless that is
 * already past today and the evening one is not.
 */
function guessMeridiem(c: Clock, reference: Date, sameDay: boolean): Clock {
  if (c.explicit) return c;
  if (c.h >= 1 && c.h <= 6) return { ...c, h: c.h + 12, explicit: true };
  if (c.h >= 7 && c.h <= 11 && sameDay) {
    const morning = new Date(reference);
    morning.setHours(c.h, c.m, 0, 0);
    if (morning.getTime() <= reference.getTime()) return { ...c, h: c.h + 12, explicit: true };
  }
  return c;
}

export function parseQuickAdd(input: string, now: number = Date.now()): QuickAddResult {
  let text = ` ${input.replace(/\s+/g, ' ').trim()} `;
  const understood: string[] = [];
  const ref = new Date(now);

  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = text.match(re);
    if (!m) return null;
    understood.push(m[0].trim());
    text = text.replace(m[0], ' ');
    return m;
  };

  // Alert style.
  let alert: AlertStyle | null = null;
  if (take(/\s(?:as an? |with an? )?(?:alarm|wake me(?: up)?)(?=[\s,.!]|$)/i)) alert = 'alarm';
  else if (take(/\s(?:keep reminding(?: me)?|nag(?: me)?|until i see it)(?=[\s,.!]|$)/i)) alert = 'nag';

  // Repeat.
  let repeat: RepeatKind = 'none';
  let repeatDays: number[] = [];
  let everyMin: number | null = null;

  const every = take(/\severy\s+(\d+)?\s*(min(?:ute)?s?|h(?:ou)?rs?|hours?)(?=[\s,.]|$)/i);
  if (every) {
    const n = Number(every[1] ?? 1);
    everyMin = /^h/i.test(every[2]) ? n * 60 : n;
  } else if (take(/\severy hour(?=[\s,.]|$)/i)) everyMin = 60;

  if (take(/\s(?:every ?day|daily|each day)(?=[\s,.]|$)/i)) repeat = 'daily';
  else if (take(/\s(?:every )?week ?days(?=[\s,.]|$)/i)) repeat = 'weekdays';
  else if (take(/\s(?:every|each) month|\smonthly(?=[\s,.]|$)/i)) repeat = 'monthly';
  else if (take(/\s(?:every|each) year|\syearly|\sannually(?=[\s,.]|$)/i)) repeat = 'yearly';
  else {
    const days = take(new RegExp(String.raw`\s(?:every|each|on)\s+(${DAY_WORD}s?(?:\s*(?:,|and|&)\s*${DAY_WORD}s?)*)(?=[\s,.]|$)`, 'i'));
    if (days && /every|each/i.test(days[0])) {
      repeat = 'weekly';
      repeatDays = [...new Set(days[1].toLowerCase().split(/\s*(?:,|and|&)\s*/).map((d) => WEEKDAYS[d.replace(/s$/, '')] ?? WEEKDAYS[d]))]
        .filter((d) => d != null)
        .sort();
    } else if (days) {
      // "on Monday" — one day, not a repeat. Put it back for the day parser.
      understood.pop();
      text = ` ${days[0]} ${text}`;
    } else if (take(/\s(?:every|each) week|\sweekly(?=[\s,.]|$)/i)) repeat = 'weekly';
  }

  // Relative: "in 25 min", "in 2 hours", "in 3 days".
  let startsAt: number | null = null;
  let endsAt: number | null = null;
  const rel = take(/\sin\s+(\d+|an?|half an?)\s*(min(?:ute)?s?|h(?:ou)?rs?|hours?|days?|weeks?)(?=[\s,.]|$)/i);
  if (rel) {
    const raw = rel[1].toLowerCase();
    const n = raw.startsWith('half') ? 0.5 : raw === 'a' || raw === 'an' ? 1 : Number(raw);
    const unit = rel[2].toLowerCase();
    const ms = unit.startsWith('d') ? 86_400_000 : unit.startsWith('w') ? 7 * 86_400_000 : unit.startsWith('h') ? 3_600_000 : 60_000;
    startsAt = Math.round((now + n * ms) / 60_000) * 60_000;
    if (unit.startsWith('d') || unit.startsWith('w')) {
      // "in 3 days" without a time keeps the clock at 9 AM.
      const d = new Date(startsAt);
      d.setHours(9, 0, 0, 0);
      startsAt = d.getTime();
    }
  }

  // Day.
  let day: Date | null = null;
  let dayIsToday = false;
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (take(/\sday after tomorrow(?=[\s,.]|$)/i)) day = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 2);
  else if (take(/\s(?:tomorrow|tmrw|tmr)(?=[\s,.]|$)/i)) day = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
  else if (take(/\stoday(?=[\s,.]|$)/i)) {
    day = startOf(ref);
    dayIsToday = true;
  } else {
    const wd = take(new RegExp(String.raw`\s(?:on\s+)?(next\s+|this\s+)?(${DAY_WORD})(?=[\s,.]|$)`, 'i'));
    if (wd) {
      const target = WEEKDAYS[wd[2].toLowerCase()];
      let ahead = (target - ref.getDay() + 7) % 7;
      if (wd[1] && /next/i.test(wd[1]) && ahead === 0) ahead = 7;
      day = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + ahead);
      dayIsToday = ahead === 0;
    } else {
      const dm =
        take(new RegExp(String.raw`\s(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTH_WORD})(?:\s+(\d{4}))?(?=[\s,.]|$)`, 'i')) ??
        null;
      const md = dm ? null : take(new RegExp(String.raw`\s(?:on\s+)?(${MONTH_WORD})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?=[\s,.]|$)`, 'i'));
      const slash = dm || md ? null : take(/\s(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=[\s,.]|$)/);
      let y: number | undefined;
      let mo: number | undefined;
      let dd: number | undefined;
      if (dm) [dd, mo, y] = [Number(dm[1]), MONTHS[dm[2].toLowerCase()], dm[3] ? Number(dm[3]) : undefined];
      else if (md) [mo, dd, y] = [MONTHS[md[1].toLowerCase()], Number(md[2]), md[3] ? Number(md[3]) : undefined];
      // Day first: 15/12 is the 15th of December, as written in Sri Lanka.
      else if (slash) [dd, mo, y] = [Number(slash[1]), Number(slash[2]) - 1, slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : undefined];
      if (dd != null && mo != null && mo >= 0 && mo <= 11 && dd >= 1 && dd <= 31) {
        day = new Date(y ?? ref.getFullYear(), mo, dd);
        if (y == null && day.getTime() < startOf(ref).getTime()) day = new Date(ref.getFullYear() + 1, mo, dd);
      }
    }
  }

  // Window: "between 2 and 5pm", "from 9am to 5pm", "2-5pm", "9 to 5".
  let fromClock: Clock | null = null;
  let toClockV: Clock | null = null;
  const range =
    take(new RegExp(String.raw`\s(?:between|from)\s+${TIME}\s*(?:and|to|till|until|-|–)\s*${TIME}(?=[\s,.]|$)`, 'i')) ??
    take(new RegExp(String.raw`\s(?:at\s+)?${TIME}\s*(?:-|–|to)\s*${TIME}(?=[\s,.]|$)`, 'i'));
  if (range) {
    fromClock = toClock(range[1], range[2], range[3] ?? undefined);
    toClockV = toClock(range[4], range[5], range[6] ?? undefined);
    // "2 and 5pm": the first half borrows the second's pm when it fits.
    if (fromClock && toClockV && !fromClock.explicit && range[6]) {
      const borrowed = toClock(range[1], range[2], range[6]);
      if (borrowed && borrowed.h * 60 + borrowed.m < toClockV.h * 60 + toClockV.m) fromClock = borrowed;
    }
    if (fromClock && toClockV && !toClockV.explicit && fromClock.h * 60 + fromClock.m >= toClockV.h * 60 + toClockV.m) {
      toClockV = { ...toClockV, h: toClockV.h + 12, explicit: true };
    }
  }

  // A single time: "at 6pm", "6:30", "18:00", "at 7", "noon".
  let single: Clock | null = null;
  if (!range && !rel) {
    const t =
      take(new RegExp(String.raw`\s(?:at|@)\s*${TIME}(?=[\s,.]|$)`, 'i')) ??
      take(new RegExp(String.raw`\s(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=[\s,.]|$)`, 'i')) ??
      take(/\s(\d{1,2})[:.](\d{2})()(?=[\s,.]|$)/);
    if (t) single = toClock(t[1], t[2], t[3] || undefined);
    if (!single) {
      const part = take(new RegExp(String.raw`\s(?:in the |this |at )?(${Object.keys(PARTS).join('|')})(?=[\s,.]|$)`, 'i'));
      if (part) {
        const [h, m] = PARTS[part[1].toLowerCase()];
        single = { h, m, explicit: true };
        if (/tonight/i.test(part[1]) && !day) {
          day = startOf(ref);
          dayIsToday = true;
        }
      }
    }
  }

  // Put day and clock together.
  const at = (base: Date, c: Clock) => {
    const d = new Date(base);
    d.setHours(c.h, c.m, 0, 0);
    return d.getTime();
  };

  if (!rel && (day || single || fromClock)) {
    const sameDay = !day || dayIsToday;
    const base = day ?? startOf(ref);
    if (fromClock && toClockV) {
      const f = guessMeridiem(fromClock, ref, false);
      startsAt = at(base, f);
      endsAt = at(base, toClockV);
      if (endsAt <= startsAt) endsAt += 86_400_000;
      // A window already over today, with no day named, means tomorrow.
      if (!day && endsAt <= now && repeat === 'none') {
        startsAt += 86_400_000;
        endsAt += 86_400_000;
      }
    } else {
      const clock = single ? guessMeridiem(single, ref, sameDay) : { h: 9, m: 0, explicit: true };
      startsAt = at(base, clock);
      if (!day && startsAt <= now) startsAt += 86_400_000;
    }
  }

  // A weekly repeat with no explicit day starts on the first matching day.
  if (repeat === 'weekly' && repeatDays.length && startsAt != null && !day) {
    const d = new Date(startsAt);
    for (let i = 0; i < 7 && !repeatDays.includes(d.getDay()); i++) d.setDate(d.getDate() + 1);
    if (d.getTime() <= now) d.setDate(d.getDate() + 7);
    startsAt = d.getTime();
  } else if (repeat === 'weekly' && repeatDays.length && startsAt == null) {
    const d = new Date(ref);
    d.setHours(9, 0, 0, 0);
    for (let i = 0; i < 8 && (!repeatDays.includes(d.getDay()) || d.getTime() <= now); i++) d.setDate(d.getDate() + 1);
    startsAt = d.getTime();
  } else if (repeat !== 'none' && startsAt == null) {
    const d = new Date(ref);
    d.setHours(9, 0, 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    startsAt = d.getTime();
  }

  // "every 2 hours, 9 to 5" with no day named is a daily habit.
  if (everyMin != null && endsAt != null && repeat === 'none' && !day) repeat = 'daily';

  // "every 2 hours" only means something inside a window.
  if (everyMin != null && endsAt == null) {
    if (startsAt == null) startsAt = now + everyMin * 60_000;
    // Default window: from the start until 9 PM that day (or 12 h if later).
    const end = new Date(startsAt);
    end.setHours(21, 0, 0, 0);
    endsAt = end.getTime() > startsAt ? end.getTime() : startsAt + 12 * 3_600_000;
    if (repeat === 'none') repeat = 'daily';
  }

  const title = cleanTitle(text);
  return { title, startsAt, endsAt, repeat, repeatDays, everyMin, alert, understood };
}

/** What is left, without the "remind me to" lead-in and stray joiners. */
export function cleanTitle(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:please\s+)?(?:remind me|reminder|remember|don'?t forget)\s*(?:to|that|about)?\s+/i, '');
  t = t.replace(/(?:\s+(?:at|on|by|from|for|and|,|-))+$/i, '').replace(/^(?:to|at|on)\s+/i, '');
  t = t.replace(/\s+([,.])/g, '$1').replace(/[,.\s]+$/, '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}
