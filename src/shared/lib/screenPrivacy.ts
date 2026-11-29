/**
 * Keep the screen's contents out of places they should not end up.
 *
 *  - App switcher: iOS photographs the app as it leaves the foreground and
 *    shows that picture in the switcher — balances, a revealed card number.
 *    `enableAppSwitcherProtection` blurs it natively, at the moment iOS takes
 *    the snapshot (a JS overlay would be both late and underneath the native
 *    modal sheets).
 *  - Screen recording / mirroring: while card details are revealed, the
 *    content is hidden from captures (`preventScreenCapture`).
 *
 * Loaded through the native-module registry first: a build without the
 * module must keep working, and a try/catch around `require` does not catch
 * an Expo module missing at module scope (see the native-modules note).
 */

type ScreenCapture = typeof import('expo-screen-capture');

let loaded: ScreenCapture | null | undefined;

function screenCapture(): ScreenCapture | null {
  if (loaded !== undefined) return loaded;
  const registry = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
  if (!registry?.ExpoScreenCapture) {
    loaded = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('expo-screen-capture') as ScreenCapture;
  } catch {
    loaded = null;
  }
  return loaded;
}

/** Blur the app in the iOS app switcher. Call once at startup. */
export function enableAppSwitcherProtection(): void {
  screenCapture()
    ?.enableAppSwitcherProtectionAsync(0.9)
    .catch(() => undefined);
}

/** Hide the screen from recordings while `key` holds it; pair with {@link allowScreenCapture}. */
export function preventScreenCapture(key: string): void {
  screenCapture()
    ?.preventScreenCaptureAsync(key)
    .catch(() => undefined);
}

export function allowScreenCapture(key: string): void {
  screenCapture()
    ?.allowScreenCaptureAsync(key)
    .catch(() => undefined);
}
