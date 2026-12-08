/**
 * Is the Smart Detect automation actually running, and how should it be set up
 * on this iOS version?
 *
 * Setup depends on the iOS version, and "set up" is not the same as "working":
 *
 *   - iOS 27+: a shared shortcut can carry its own automation trigger, so the
 *     iCloud link installs the Message trigger and the action in one go.
 *   - iOS 17–26: the Message trigger exists, but a shared shortcut cannot carry
 *     it. The user builds the automation by hand and runs our action directly.
 *   - iOS 16: Shortcuts has no Message trigger at all. Nothing can run on
 *     arrival, so Paste SMS is the way in.
 *
 * Whether it works shows only after it runs: the native action writes a
 * heartbeat (times and counts, never a message) on every run. The heartbeat
 * comes from `DaylyIntakeHeartbeat` in plugins/ios/SendMessageToDaylyIntent.swift.
 */

export type SetupPath = 'link' | 'manual' | 'unsupported';

/** The first iOS whose shared shortcuts carry their automation trigger. */
export const LINK_SETUP_MIN_IOS = 27;
/** The first iOS with a Message trigger in Shortcuts automations. */
export const MESSAGE_TRIGGER_MIN_IOS = 17;

/** Major iOS version from `Platform.Version` ("27.2", or a number). Null if unreadable. */
export function iosMajor(version: string | number | null | undefined): number | null {
  const major = Number.parseInt(String(version ?? ''), 10);
  return Number.isFinite(major) ? major : null;
}

/** How this phone sets up the automation. An unreadable version gets the manual steps, which work everywhere the trigger exists. */
export function setupPathFor(major: number | null): SetupPath {
  if (major == null) return 'manual';
  if (major >= LINK_SETUP_MIN_IOS) return 'link';
  if (major >= MESSAGE_TRIGGER_MIN_IOS) return 'manual';
  return 'unsupported';
}

/** What the native action last recorded. All fields epoch ms / counts. */
export interface IntakeHeartbeat {
  lastRunAt?: number;
  lastKeptAt?: number;
  runs?: number;
  kept?: number;
  /** Whether the last run carried a Sender. False = an automation from before the field. */
  lastHadSender?: boolean;
}

/** The heartbeat file's JSON, tolerating a missing, partial or corrupt file. */
export function parseHeartbeat(json: string | null | undefined): IntakeHeartbeat | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const beat: IntakeHeartbeat = {
      lastRunAt: num(raw.lastRunAt),
      lastKeptAt: num(raw.lastKeptAt),
      runs: num(raw.runs),
      kept: num(raw.kept),
      lastHadSender: typeof raw.lastHadSender === 'boolean' ? raw.lastHadSender : undefined,
    };
    return beat.lastRunAt == null && beat.lastKeptAt == null ? null : beat;
  } catch {
    return null;
  }
}

export type IntakeTone = 'ok' | 'warn' | 'idle';

export interface IntakeStatus {
  tone: IntakeTone;
  title: string;
  detail: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(ms: number, now: number): string {
  const d = Math.max(0, now - ms);
  if (d < MINUTE) return 'just now';
  if (d < HOUR) return `${Math.floor(d / MINUTE)} min ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
  const days = Math.floor(d / DAY);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/**
 * Days with no run before the screen warns. The automation fires on EVERY
 * text (the "contains a" filter), so even a quiet phone gets a run every few
 * days; three days of silence almost always means it was switched off.
 */
export const SILENT_DAYS_WARNING = 3;

/** One line for the setup screen: is it running? */
export function intakeStatus(beat: IntakeHeartbeat | null, now: number): IntakeStatus {
  if (!beat || beat.lastRunAt == null) {
    return {
      tone: 'idle',
      title: 'Not run yet',
      detail: 'Once the automation is on, this shows when it last passed a message to Dayly.',
    };
  }
  const kept = beat.lastKeptAt != null ? ` Last bank message: ${ago(beat.lastKeptAt, now)}.` : '';
  if (now - beat.lastRunAt > SILENT_DAYS_WARNING * DAY) {
    return {
      tone: 'warn',
      title: `Last ran ${ago(beat.lastRunAt, now)}`,
      detail:
        `That is longer than usual. In Shortcuts → Automation, check the Message automation is still there and set to Run Immediately.${kept}`,
    };
  }
  /*
   * Running, but without Sender: an automation set up before the action had
   * the field. It still works — the message alone is read — so this is a
   * nudge, not a warning. Only said when the native side reported it
   * (`false`); an older build that never wrote the flag says nothing.
   */
  if (beat.lastHadSender === false) {
    return {
      tone: 'ok',
      title: `Working, last ran ${ago(beat.lastRunAt, now)}`,
      detail:
        `${kept.trim()} Re-add the shortcut (or set the action's Sender to Shortcut Input → Sender) so Dayly can tell banks from people.`.trim(),
    };
  }
  return { tone: 'ok', title: `Working, last ran ${ago(beat.lastRunAt, now)}`, detail: kept.trim() };
}
