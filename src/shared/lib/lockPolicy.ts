/**
 * When the app should ask to be unlocked.
 *
 * The lock used to re-arm on every trip to the background, which meant glancing
 * at a notification, copying a figure from another app, or answering a message
 * cost a Face ID prompt each time. That is the behaviour the user reported as
 * "prompted too frequently": the check stopped reading as security and started
 * reading as friction, which is how people end up turning a lock off entirely.
 *
 * The rule here is the one every banking app settles on — lock on a *cold start*
 * and after a *meaningful* absence, not on every blur:
 *
 *   - first launch of the process: always locked;
 *   - returned within the grace period: stay unlocked;
 *   - away longer than the grace period: lock;
 *   - an explicit re-lock (erasing data, the user's own request): lock.
 *
 * Pure and clock-injected so every boundary is testable without waiting.
 */

/**
 * How long the app may sit in the background before it re-locks.
 *
 * Five minutes is the figure the user asked for, and it is the right order of
 * magnitude: long enough to cover checking a bank SMS, a calculator, or a
 * message and coming back, short enough that a phone left on a table is not
 * left open indefinitely.
 */
export const IDLE_LOCK_MS = 5 * 60 * 1000;

/** What the gate knows about the current session. */
export interface LockState {
  /** Whether App Lock is switched on at all. */
  enabled: boolean;
  /** True once the user has satisfied the lock in this session. */
  unlocked: boolean;
  /**
   * When the app last went to the background, or null if it has not since the
   * last unlock. Null while in the foreground is the normal resting state.
   */
  backgroundedAt: number | null;
}

/**
 * Whether the lock screen should be showing right now.
 *
 * Deliberately not "should we prompt": presenting the gate and firing the
 * biometric prompt are separate decisions, because the gate must also be up
 * while the user is typing a PIN or has dismissed a prompt.
 */
export function isLocked(state: LockState): boolean {
  if (!state.enabled) return false;
  return !state.unlocked;
}

/**
 * Whether returning to the foreground should re-lock the app.
 *
 * `backgroundedAt` of null means the app never actually left (iOS fires
 * `inactive` for the app switcher, a notification banner, and — critically —
 * for the biometric prompt itself; treating those as an absence is what created
 * the prompt loop this function exists to avoid).
 */
export function shouldRelockOnResume(
  backgroundedAt: number | null,
  now: number,
  idleMs: number = IDLE_LOCK_MS,
): boolean {
  if (backgroundedAt === null) return false;
  // A clock that moved backwards (manual time change, NTP correction) must fail
  // safe: treat it as an absence rather than as "no time has passed".
  if (now < backgroundedAt) return true;
  return now - backgroundedAt >= idleMs;
}

/**
 * Whether an AppState transition should be recorded as the user leaving.
 *
 * The subtlety this exists for: on iOS the system biometric sheet **backgrounds
 * the app**. Recording that as an absence means a Face ID prompt left sitting
 * longer than the idle window re-locks the app *underneath* the authentication
 * that is about to succeed — the user passes Face ID and lands on the lock
 * screen anyway. Neither half of the prompt's own background/active pair may
 * count, so the gate suppresses tracking entirely while a prompt is in flight.
 *
 * Separate from `shouldRelockOnResume` because they answer different questions:
 * this one is "did the user actually leave", that one is "were they gone long
 * enough". Both must be true to re-lock.
 */
export function shouldTrackAbsence(promptInFlight: boolean): boolean {
  return !promptInFlight;
}

/**
 * How long is left before the app re-locks, in ms. Zero once it is due.
 * Exposed for the settings copy so the timeout can be stated rather than
 * discovered.
 */
export function msUntilRelock(
  backgroundedAt: number | null,
  now: number,
  idleMs: number = IDLE_LOCK_MS,
): number {
  if (backgroundedAt === null) return idleMs;
  return Math.max(0, idleMs - (now - backgroundedAt));
}

/** Human wording for the grace period, for settings copy. */
export function describeIdleTimeout(idleMs: number = IDLE_LOCK_MS): string {
  const minutes = Math.round(idleMs / 60_000);
  if (minutes < 1) return 'immediately';
  return `after ${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/** How this device can satisfy the lock. */
export type UnlockMethod = 'biometric' | 'pin' | 'unsatisfiable';

/**
 * Which method a device must use, given what it actually has.
 *
 * `unsatisfiable` is the case that matters: `app_lock` lives in SQLite but the
 * PIN lives in the keychain, and the keychain is NOT part of a backup. A
 * restored database — or one copied from another device — therefore arrives
 * with the lock switched on and no secret behind it. `verifyPin` answers false
 * when nothing is stored, so a keypad shown in that state rejects all ten
 * thousand possible PINs with no way past it.
 *
 * Reporting it as its own state rather than falling through to `pin` is what
 * lets the gate open instead of stranding the user. It does not weaken a real
 * lock: enabling one in settings still requires setting a PIN first, so a
 * configured lock always has a secret to check against.
 */
export function unlockMethod(canScan: boolean, pinStored: boolean): UnlockMethod {
  if (canScan) return 'biometric';
  return pinStored ? 'pin' : 'unsatisfiable';
}

/*
 * ─── What the lock covers ────────────────────────────────────────────────────
 *
 * The user picks how much of the app the lock guards:
 *
 *   - `all`     — the whole app, asked for on launch (the original behaviour);
 *   - `private` — only the areas holding the most personal records (health,
 *                 periods, documents), so the money board opens freely;
 *   - `custom`  — exactly the areas the user ticks.
 *
 * One unlock opens every locked area for the session; the same idle rules above
 * decide when it closes again.
 */

/** How much of the app the lock guards. */
export type LockScope = 'all' | 'private' | 'custom';

/** A part of the app a lock can be put on. Mini-app ids double as areas. */
export type LockArea =
  | 'money'
  | 'settings'
  | 'fuel'
  | 'buddyloans'
  | 'trackers'
  | 'documents'
  | 'links'
  | 'trips'
  | 'health'
  | 'cycle';

export const LOCK_AREAS: readonly LockArea[] = [
  'money',
  'settings',
  'health',
  'cycle',
  'documents',
  'buddyloans',
  'fuel',
  'trackers',
  'links',
  'trips',
];

/** What the `private` preset locks: medical, cycle and personal files. */
export const PRIVATE_AREAS: readonly LockArea[] = ['health', 'cycle', 'documents'];

export function parseLockScope(raw: string | null | undefined): LockScope {
  return raw === 'private' || raw === 'custom' ? raw : 'all';
}

/** Stored as a comma list; unknown ids (a removed add-on) are dropped. */
export function parseLockAreas(raw: string | null | undefined): LockArea[] {
  if (!raw) return [];
  const known = new Set<string>(LOCK_AREAS);
  return [...new Set(raw.split(',').map((s) => s.trim()))].filter((s): s is LockArea =>
    known.has(s),
  );
}

export function serializeLockAreas(areas: readonly LockArea[]): string {
  return LOCK_AREAS.filter((a) => areas.includes(a)).join(',');
}

/**
 * Which area a route belongs to, from its navigator route name
 * (`mini/health/index`, `settings/backup`, a tab name like `cards`).
 * Null for routes that are never locked: onboarding, and the tab navigator's
 * own wrapper (its tabs are judged one by one).
 */
export function areaForRoute(routeName: string): LockArea | null {
  const name = routeName.replace(/^\/+/, '');
  if (name === '(tabs)' || name.startsWith('onboarding')) return null;
  const mini = /^mini\/([^/]+)/.exec(name);
  if (mini) {
    const id = mini[1];
    return (LOCK_AREAS as readonly string[]).includes(id) ? (id as LockArea) : 'money';
  }
  if (name === 'settings' || name.startsWith('settings/')) return 'settings';
  // Share-sheet intake lands in the add-on it saves into.
  if (name.startsWith('save-file')) return 'documents';
  if (name.startsWith('save-link')) return 'links';
  return 'money';
}

/** The full set of areas a scope locks. `all` locks every area. */
export function lockedAreas(scope: LockScope, custom: readonly LockArea[]): LockArea[] {
  if (scope === 'all') return [...LOCK_AREAS];
  if (scope === 'private') return [...PRIVATE_AREAS];
  return LOCK_AREAS.filter((a) => custom.includes(a));
}

/** Whether a route's area sits behind the lock. */
export function isAreaLocked(
  scope: LockScope,
  custom: readonly LockArea[],
  area: LockArea | null,
): boolean {
  if (area === null) return false;
  return lockedAreas(scope, custom).includes(area);
}

/**
 * Whether moving from one lock setting to another takes protection away from
 * any area — the change that must be confirmed with Face ID / the PIN first,
 * exactly like turning the lock off. Adding protection never needs it.
 */
export function weakensLock(
  from: { scope: LockScope; areas: readonly LockArea[] },
  to: { scope: LockScope; areas: readonly LockArea[] },
): boolean {
  // Leaving `all` drops the launch lock itself, even if every area stays ticked.
  if (from.scope === 'all' && to.scope !== 'all') return true;
  const next = new Set(lockedAreas(to.scope, to.areas));
  return lockedAreas(from.scope, from.areas).some((a) => !next.has(a));
}
