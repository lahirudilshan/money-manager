/**
 * Google sign-in and Drive upload — the device half.
 *
 * The protocol lives in core/googleAuth.ts and core/driveSync.ts, both pure and
 * tested. This is the part that cannot be: opening a browser, catching the
 * redirect, keeping a refresh token, and performing HTTP.
 *
 * ## Native modules load LAZILY
 *
 * Matching services/appPin.ts and services/deviceId.ts. A top-level import of a
 * module that is not linked into the current binary throws at STARTUP, which
 * breaks every screen in the app rather than only this feature. Requiring them
 * inside a try/catch means a build without them degrades to "Drive backup
 * unavailable" while everything else keeps working.
 */

import {
  buildAuthUrl,
  buildTokenExchange,
  buildTokenRefresh,
  isTokenValid,
  parseAuthRedirect,
  isRefreshTokenDead,
  parseTokenResponse,
  redirectUriFor,
  type TokenSet,
} from '~/features/backup/logic/googleAuth';
import {
  accountRequest,
  createFolderRequest,
  findFolderRequest,
  findSharedFolderRequest,
  pickFolder,
  listPermissionsRequest,
  parsePermissions,
  revokePermissionRequest,
  shareFolderRequest,
  type FolderMember,
  deleteBackupRequest,
  downloadBackupRequest,
  listBackupsRequest,
  parseAccountEmail,
  parseFileList,
  parseFolderId,
  uploadBackupRequest,
  createChildFolderRequest,
  deleteImageRequest,
  downloadImageRequest,
  findChildFolderRequest,
  parseResumableUrl,
  parseUploadedFileId,
  startImageUploadRequest,
  type DriveFile,
  type DriveRequest,
} from '~/features/backup/logic/driveSync';
import { File, Paths } from 'expo-file-system';
import { cachedKeyFor, currentBackupKey } from '~/features/backup/logic/backupKey';
import { openBinary, readBinaryHeader, sealBinary } from '~/features/backup/logic/backupEnvelope';
import { cachedPathFor, ensureCacheDir } from '~/shared/lib/imageCache';

type WebBrowser = typeof import('expo-web-browser');
type SecureStore = typeof import('expo-secure-store');
type Crypto = typeof import('expo-crypto');

/**
 * Cached so the probe below runs once, not on every render.
 *
 * `undefined` means "not yet attempted"; `null` means "attempted and
 * unavailable". Collapsing the two would re-run a failing require on every
 * call, and Metro logs each failure.
 */
let webBrowserModule: WebBrowser | null | undefined;

function loadWebBrowser(): WebBrowser | null {
  if (webBrowserModule !== undefined) return webBrowserModule;

  /*
   * Probe for the NATIVE module before requiring the JS wrapper.
   *
   * `expo-web-browser`'s entry point calls `requireNativeModule('ExpoWebBrowser')`
   * at module scope, which throws when the binary predates the dependency —
   * and that throw does NOT reliably land in a try/catch around `require`,
   * because Metro evaluates and caches the failing module outside this call
   * stack. Observed directly: an uncaught "Cannot find native module
   * 'ExpoWebBrowser'" redbox on a simulator build, from inside a try/catch
   * written to prevent exactly that.
   *
   * `globalThis.expo.modules` is the registry the native side populates, so
   * checking it asks the question that actually matters — is the module in
   * this binary — without evaluating anything that can throw.
   */
  try {
    const registry = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo?.modules;
    if (!registry || !registry.ExpoWebBrowser) {
      webBrowserModule = null;
      return null;
    }

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    webBrowserModule = require('expo-web-browser') as WebBrowser;
  } catch {
    webBrowserModule = null;
  }

  return webBrowserModule;
}

function loadSecureStore(): SecureStore | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-secure-store') as SecureStore;
  } catch {
    return null;
  }
}

function loadCrypto(): Crypto | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-crypto') as Crypto;
  } catch {
    return null;
  }
}

/**
 * Where the refresh token lives.
 *
 * The KEYSTORE, not the database. A refresh token grants long-lived access to
 * the user's Drive folder, so it belongs in hardware-backed storage rather than
 * a SQLite file that is included in backups — writing it to the database would
 * put a live credential inside every backup file the user shares.
 */
const REFRESH_TOKEN_KEY = 'google_drive_refresh_token';
const ACCOUNT_LABEL_KEY = 'google_drive_account';
/**
 * Set when GOOGLE ended the connection (a dead refresh token), never when the
 * user disconnected. Holds the account it was, so the prompt can name it.
 * Device-local, like the token — a restored backup must not carry it.
 */
const RECONNECT_KEY = 'google_drive_reconnect_needed';

/** The OAuth client id, from app config. Not a secret — see core/googleAuth.ts. */
export function driveClientId(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants').default;
    const id = Constants?.expoConfig?.extra?.googleClientId;
    return typeof id === 'string' && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

/** Whether Drive backup can run on this build at all. */
export function isDriveAvailable(): boolean {
  return driveClientId() !== null && loadWebBrowser() !== null && loadSecureStore() !== null;
}

/**
 * WHY Drive is unavailable, so the UI can say something true.
 *
 * The two reasons need different actions from the reader — one is a config
 * change, the other a rebuild — and a single "not set up" message sent someone
 * to check a client id that was already correct.
 */
export type DriveBlocker = 'none' | 'no-client-id' | 'needs-rebuild';

export function driveBlocker(): DriveBlocker {
  if (driveClientId() === null) return 'no-client-id';
  // Configured, but the binary predates the dependency — see `loadWebBrowser`.
  if (loadWebBrowser() === null || loadSecureStore() === null) return 'needs-rebuild';
  return 'none';
}

/** Cached in memory for the session; the refresh token is what persists. */
let cachedToken: TokenSet | null = null;

/** Whether the user has connected an account. */
export async function isSignedIn(): Promise<boolean> {
  const store = loadSecureStore();
  if (!store) return false;

  try {
    return (await store.getItemAsync(REFRESH_TOKEN_KEY)) !== null;
  } catch {
    return false;
  }
}

/**
 * Google refused the saved sign-in: forget it, and remember that it was lost
 * rather than switched off, so the app can ask to sign in again.
 */
async function loseConnection(): Promise<void> {
  const store = loadSecureStore();
  let account: string | null = null;
  try {
    account = (await store?.getItemAsync(ACCOUNT_LABEL_KEY)) ?? null;
  } catch {
    // Unknown account — the prompt just does not name it.
  }
  await signOut();
  try {
    await store?.setItemAsync(RECONNECT_KEY, account ?? '');
  } catch {
    // Without the flag the user still sees "Not connected" in Settings.
  }
}

/**
 * Is Drive still connected?
 *
 *   - 'connected' — a working sign-in (refreshed now if it had to be).
 *   - 'lost'      — Google ended it (expired or revoked): ask to sign in again.
 *     `account` is the address it was, when known.
 *   - 'off'       — never connected, or the user disconnected: say nothing.
 *   - 'unknown'   — signed in, but Google could not be reached (offline).
 */
export async function checkDriveConnection(): Promise<{
  state: 'connected' | 'lost' | 'off' | 'unknown';
  account?: string | null;
}> {
  const store = loadSecureStore();
  if (!store) return { state: 'off' };
  const lost = async () => {
    try {
      return await store.getItemAsync(RECONNECT_KEY);
    } catch {
      return null;
    }
  };
  const before = await lost();
  if (before !== null) return { state: 'lost', account: before || null };
  if (!(await isSignedIn())) return { state: 'off' };
  if (await accessToken()) return { state: 'connected' };
  const after = await lost();
  return after !== null ? { state: 'lost', account: after || null } : { state: 'unknown' };
}

/** The user chose not to reconnect at all — stop asking. */
export async function forgetLostConnection(): Promise<void> {
  try {
    await loadSecureStore()?.deleteItemAsync(RECONNECT_KEY);
  } catch {
    // Already gone.
  }
}

/** Forget the connection. Does not revoke server-side — the user does that in
 *  their Google account settings, and saying so is the honest framing. */
export async function signOut(): Promise<void> {
  cachedToken = null;
  const store = loadSecureStore();
  if (!store) return;

  try {
    await store.deleteItemAsync(REFRESH_TOKEN_KEY);
    await store.deleteItemAsync(ACCOUNT_LABEL_KEY);
    // A deliberate disconnect is not a lost one (`loseConnection` sets it after this).
    await store.deleteItemAsync(RECONNECT_KEY);
  } catch {
    // Already gone.
  }
}

/** Random URL-safe string, for the PKCE verifier and the state parameter. */
async function randomString(bytes = 32): Promise<string> {
  const crypto = loadCrypto();
  if (!crypto) throw new Error('Crypto unavailable');

  const random = await crypto.getRandomBytesAsync(bytes);
  return Array.from(random)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Run the sign-in flow.
 *
 * Uses `openAuthSessionAsync`, which on iOS is `ASWebAuthenticationSession`: a
 * Safari view presented as a SHEET over this app, with a native Cancel button,
 * that dismisses itself when the redirect fires. Three properties matter, and
 * no other option has all three:
 *
 *   - it SHARES SAFARI'S COOKIES, so a user already signed into Google taps
 *     "Continue as …" once instead of typing a password;
 *   - the app stays on screen behind it, rather than iOS switching to Safari
 *     and back (which is what `Linking.openURL` did here before);
 *   - the browser is out-of-process, so this app cannot see the password —
 *     which is exactly why Google BLOCKS embedded WebViews for OAuth
 *     (`disallowed_useragent`). An in-app WebView is not an option, and would
 *     also have its own cookie jar, losing the existing-session convenience.
 *
 * It also returns the redirect URL directly. The previous implementation raced
 * a `Linking` listener against the browser opening, which resolved on whatever
 * deep link arrived NEXT — so backgrounding the app mid-sign-in and tapping an
 * SMS link could resolve the flow with an unrelated URL.
 *
 * Returns `ok: false` with a cancel message when the user backs out, which is
 * not an error and must not be reported as one.
 */
export async function signIn(): Promise<{ ok: boolean; error?: string }> {
  const clientId = driveClientId();
  const browser = loadWebBrowser();
  const crypto = loadCrypto();
  const store = loadSecureStore();

  if (!clientId) return { ok: false, error: 'Google backup is not configured in this build.' };
  if (!browser || !crypto || !store) return { ok: false, error: 'Google sign-in is unavailable.' };

  try {
    const verifier = await randomString();
    const state = await randomString(16);

    const digest = await crypto.digestStringAsync(
      crypto.CryptoDigestAlgorithm.SHA256,
      verifier,
      { encoding: crypto.CryptoEncoding.BASE64 },
    );
    // Base64 → base64url. Google rejects a challenge containing +, / or =.
    const challenge = digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const result = await browser.openAuthSessionAsync(
      buildAuthUrl({ clientId, challenge, state }),
      redirectUriFor(clientId),
      // Ask iOS NOT to use an ephemeral session: the whole point of the sheet
      // over an isolated WebView is that it reuses the user's existing Google
      // session, and an ephemeral one would throw those cookies away and force
      // a password every time.
      { preferEphemeralSession: false },
    );

    /*
     * Only a `success` carries a redirect URL. `cancel` (Cancel tapped) and
     * `dismiss` are the user backing out deliberately — reporting either as a
     * failure would put an error dialog in front of someone who just changed
     * their mind.
     */
    if (result.type !== 'success') return { ok: false, error: 'Sign-in was cancelled.' };

    const parsed = parseAuthRedirect(result.url);

    /*
     * The state check. An unmatched value means this redirect did not come from
     * the flow this app started, so the code must be discarded rather than
     * exchanged — that is what the parameter exists for.
     */
    if (parsed.state !== state) return { ok: false, error: 'Sign-in could not be verified.' };
    if (parsed.error) return { ok: false, error: `Google said: ${parsed.error}` };
    if (!parsed.code) return { ok: false, error: 'Sign-in was cancelled.' };

    const exchange = buildTokenExchange({ clientId, code: parsed.code, verifier });
    const response = await fetch(exchange.url, {
      method: 'POST',
      headers: exchange.headers,
      body: exchange.body,
    });

    const tokens = parseTokenResponse(await response.json());
    if (!tokens?.refreshToken) {
      return { ok: false, error: 'Google did not return a lasting sign-in. Try again.' };
    }

    await store.setItemAsync(REFRESH_TOKEN_KEY, tokens.refreshToken);
    cachedToken = tokens;
    // Connected again: the "sign in again" prompt has done its job.
    await store.deleteItemAsync(RECONNECT_KEY).catch(() => undefined);

    return { ok: true };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

/**
 * A usable access token, refreshing when the cached one has expired.
 *
 * Refreshes proactively rather than waiting for a 401: an expired token fails
 * in a way that is indistinguishable from a revoked one, and retrying after the
 * failure doubles every request's latency.
 */
async function accessToken(): Promise<string | null> {
  if (isTokenValid(cachedToken)) return cachedToken!.accessToken;

  const clientId = driveClientId();
  const store = loadSecureStore();
  if (!clientId || !store) return null;

  try {
    const refreshToken = await store.getItemAsync(REFRESH_TOKEN_KEY);
    if (!refreshToken) return null;

    const request = buildTokenRefresh({ clientId, refreshToken });
    const response = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
    });

    const payload = await response.json();
    const tokens = parseTokenResponse(payload);
    if (!tokens) {
      /*
       * A REVOKED or expired refresh token is permanent — no retry recovers
       * it. Forget the connection so the screen drops to "Not connected" and
       * offers a sign-in, instead of showing "Connected" beside an upload that
       * fails every time with no way to act on the message.
       *
       * Only on `invalid_grant`/`invalid_client`. A network drop or a Google
       * 500 must NOT sign the user out — they will work again on their own,
       * and clearing the token would turn a blip into a re-authentication.
       */
      if (isRefreshTokenDead(payload)) await loseConnection();
      return null;
    }

    // A refresh response carries no new refresh token; keep the stored one.
    cachedToken = { ...tokens, refreshToken: tokens.refreshToken ?? refreshToken };
    return cachedToken.accessToken;
  } catch {
    return null;
  }
}

/** Execute a prepared request and parse the JSON, or null on any failure. */
async function send(request: DriveRequest): Promise<unknown | null> {
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    });

    if (!response.ok) return null;
    if (response.status === 204) return {};

    return await response.json();
  } catch {
    return null;
  }
}

/**
 * The backup folder's id, creating it the first time.
 *
 * Find-then-create rather than create-always: Drive happily makes a second
 * folder with the same name, and a user whose backups were split across three
 * identically-named "Dayly" folders would have no way to tell which
 * held the newest one.
 */
async function folderId(token: string): Promise<string | null> {
  /*
   * A folder this account OWNS wins, because that is the ordinary case: the
   * person who set the app up first has their own backups here.
   */
  const own = pickFolder(await send(findFolderRequest(token)));
  if (own) return own.id;

  /*
   * Then one shared WITH this account — the invited phone.
   *
   * Checked before creating anything, and this order is the whole feature: the
   * shared folder is not in her own Drive, so the search above finds nothing.
   * Creating at that point would give her a second, empty `Dayly`
   * folder and sync into it — both phones would report success while sharing
   * nothing at all, which is the worst possible failure for a sync feature
   * because it looks exactly like it is working.
   */
  // Not renamed here: the folder belongs to the person who shared it, and
  // their phone migrates it.
  const shared = pickFolder(await send(findSharedFolderRequest(token)));
  if (shared) return shared.id;

  return parseFolderId(await send(createFolderRequest(token)));
}

/** What an upload produced, for the UI to report. */
export interface UploadResult {
  ok: boolean;
  /** ISO timestamp of the upload, for the "last backed up" line. */
  uploadedAt?: string;
  error?: string;
}

/**
 * Upload a snapshot to Drive.
 *
 * Every failure mode returns a message rather than throwing, because the caller
 * shows it to the user — and "backup failed" with no reason is exactly the kind
 * of thing that makes someone stop trusting a backup.
 */
export async function uploadBackup(
  filename: string,
  contents: string,
  /**
   * The user's own name for this backup, stored as the Drive file's
   * description so the restore list can show it without downloading the file.
   */
  label?: string,
): Promise<UploadResult> {
  const token = await accessToken();
  if (!token) return { ok: false, error: 'Sign in to Google again to back up.' };

  const folder = await folderId(token);
  if (!folder) return { ok: false, error: 'Could not open the Dayly folder in Drive.' };

  const result = await send(uploadBackupRequest(token, filename, contents, folder, label));
  if (!result) return { ok: false, error: 'The upload did not complete. Check your connection.' };

  return { ok: true, uploadedAt: new Date().toISOString() };
}

/**
 * The connected account's email, for the UI to name it.
 *
 * Cached in the secure store beside the refresh token so the label survives a
 * restart without a network round-trip — and is cleared by `signOut`, which
 * already deletes that key, so it can never outlive the connection it
 * describes.
 *
 * Returns null rather than throwing on any failure: a missing label is a
 * cosmetic loss, and a screen that cannot render because an optional string
 * did not arrive would be a far worse one.
 */
export async function connectedAccount(): Promise<string | null> {
  const store = loadSecureStore();
  if (!store) return null;

  try {
    const cached = await store.getItemAsync(ACCOUNT_LABEL_KEY);
    if (cached) return cached;

    const token = await accessToken();
    if (!token) return null;

    const email = parseAccountEmail(await send(accountRequest(token)));
    if (email) await store.setItemAsync(ACCOUNT_LABEL_KEY, email);
    return email;
  } catch {
    return null;
  }
}

/** What a listing produced — see `listDriveBackupsResult`. */
export interface ListResult {
  ok: boolean;
  files: DriveFile[];
  /** Why the listing failed, for the UI to show. */
  error?: string;
  /** True when the account is no longer connected and must sign in again. */
  signedOut?: boolean;
}

/**
 * The backups currently in Drive, newest first, WITH why an empty list is
 * empty.
 *
 * The distinction is the whole point. An empty array alone cannot say whether
 * the account genuinely has no backups or whether we simply could not look —
 * and those need opposite responses from the user. Reporting "no backups yet"
 * beside a connected account that holds nine days of them is how someone
 * concludes their data is gone.
 */
export async function listDriveBackupsResult(): Promise<ListResult> {
  const token = await accessToken();
  // `accessToken` clears the stored credentials when the refresh token is
  // dead, so a null here after a connected session means exactly that.
  if (!token) {
    return {
      ok: false,
      files: [],
      signedOut: true,
      error: 'Sign in to Google again to see your Drive backups.',
    };
  }

  const folder = await folderId(token);
  if (!folder) {
    return { ok: false, files: [], error: 'Could not open the Dayly folder in Drive.' };
  }

  const payload = await send(listBackupsRequest(token, folder));
  if (!payload) {
    return { ok: false, files: [], error: 'Could not reach Drive. Check your connection.' };
  }

  return { ok: true, files: parseFileList(payload) };
}

/** The backups currently in Drive, newest first. Empty on any failure. */
export async function listDriveBackups(): Promise<DriveFile[]> {
  return (await listDriveBackupsResult()).files;
}

/** What a download produced: the file's raw text, or why it failed. */
export interface DownloadResult {
  ok: boolean;
  /** The snapshot JSON exactly as stored, for the caller to parse. */
  contents?: string;
  error?: string;
}

/**
 * Download one backup's contents from Drive.
 *
 * Deliberately returns TEXT rather than going through `send`. That helper calls
 * `response.json()`, but this request uses `alt=media` and the caller needs the
 * bytes as written — parsing here and re-serialising would risk a snapshot that
 * no longer matches its own integrity check. Handing back the raw string lets
 * `parseSnapshot` and `validateSnapshot` see exactly what was uploaded, which is
 * the only way the restore gates mean anything.
 */
export async function downloadDriveBackup(fileId: string): Promise<DownloadResult> {
  const token = await accessToken();
  if (!token) return { ok: false, error: 'Sign in to Google again to restore.' };

  const request = downloadBackupRequest(token, fileId);

  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
    });

    if (!response.ok) {
      /*
       * Say WHY. "Check your connection" was shown for every failure, which
       * sent people checking Wi-Fi when Drive had answered perfectly well with
       * "you no longer have access to this file" — a 403/404 that no amount
       * of reconnecting fixes. The status and Drive's own reason go to the log
       * too, so a report can be diagnosed without guessing.
       */
      const body = await response.text().catch(() => '');
      const reason = driveErrorReason(body);
      console.warn(`[drive] backup download ${fileId} failed: ${response.status} ${reason ?? body.slice(0, 200)}`);
      return { ok: false, error: describeDownloadFailure(response.status, reason) };
    }

    return { ok: true, contents: await response.text() };
  } catch (error) {
    console.warn(`[drive] backup download ${fileId} threw: ${String(error)}`);
    return { ok: false, error: 'Could not download it from Drive. Check your connection.' };
  }
}

/** Drive's machine-readable reason from an error body, when there is one. */
function driveErrorReason(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string; errors?: { reason?: string }[] };
    };
    return parsed.error?.errors?.[0]?.reason ?? parsed.error?.message ?? null;
  } catch {
    return null;
  }
}

/** A download failure in words that point at the right fix. */
function describeDownloadFailure(status: number, reason: string | null): string {
  if (status === 401) return 'Your Google sign-in has expired. Sign in again and retry.';
  if (status === 403 || status === 404) {
    return (
      'Google Drive did not let this app open that backup. It was probably made by an ' +
      'earlier version of the app with a different Google sign-in. ' +
      `(Drive said: ${reason ?? status})`
    );
  }
  return `Drive could not send the backup (${status}${reason ? `: ${reason}` : ''}). Try again.`;
}

/**
 * Delete one backup from Drive.
 *
 * Reports a reason rather than throwing, exactly like `uploadBackup`: the
 * caller shows it, and a delete that silently fails leaves the user staring at
 * a row they just removed.
 *
 * The `drive.file` scope only reaches files this app created, so this can never
 * touch anything else in the user's Drive — which is the whole reason that
 * scope was chosen.
 */
export async function deleteDriveBackup(fileId: string): Promise<{ ok: boolean; error?: string }> {
  const token = await accessToken();
  if (!token) return { ok: false, error: 'Sign in to Google again to manage backups.' };

  const result = await send(deleteBackupRequest(token, fileId));

  /*
   * `send` already distinguishes the two cases this needs.
   *
   * A successful DELETE returns 204 with an empty body, which would parse as
   * nothing — so `send` maps 204 to `{}` and reserves `null` for a real
   * failure. Without that, every successful delete would report as an error.
   */
  return result === null
    ? { ok: false, error: 'Could not delete it from Drive. Check your connection.' }
    : { ok: true };
}

/**
 * The Drive plumbing the sync module needs, bound to this file's privates.
 *
 * `accessToken`, `folderId` and `send` are deliberately not exported — they
 * carry the refresh logic and the secure-store reads, and every other caller
 * should go through the named operations above. Sync genuinely needs the raw
 * three, so they are handed over as one object rather than opened up
 * individually.
 *
 * Constructed as a value rather than passed as free functions so the sync layer
 * can be tested against a fake without importing anything that touches the
 * keychain.
 */
export const driveGateway = {
  token: accessToken,
  folder: folderId,
  send: (request: { url: string; method: string; headers: Record<string, string>; body?: string }) =>
    send(request as DriveRequest),
  download: downloadDriveBackup,
};

/** Re-exported so screens can type a member list without reaching into driveSync. */
export type { FolderMember };

/** What an invite attempt produced, in words the screen can show. */
export interface InviteResult {
  ok: boolean;
  error?: string;
}

/**
 * Invite another Google account to the shared folder.
 *
 * The folder is resolved first and CREATED if absent, so the inviting phone
 * does not have to have backed up or synced before it can invite — "share with
 * my wife" should not fail because no file happens to exist yet.
 */
export async function inviteToFolder(email: string): Promise<InviteResult> {
  const trimmed = email.trim();
  if (!trimmed.includes('@')) return { ok: false, error: 'Enter a valid email address.' };

  const token = await accessToken();
  if (!token) return { ok: false, error: 'Sign in to Google again to invite someone.' };

  const folder = await folderId(token);
  if (!folder) return { ok: false, error: 'Could not open the Dayly folder in Drive.' };

  const result = await send(shareFolderRequest(token, folder, trimmed));
  if (!result) {
    /*
     * Drive rejects an address it cannot deliver to, which is the most likely
     * failure here and worth naming — "could not share" would send the user
     * looking at their connection instead of their typing.
     */
    return {
      ok: false,
      error: 'Drive would not share with that address. Check it and try again.',
    };
  }

  return { ok: true };
}

/** Everyone with access to the shared folder. Empty on any failure. */
export async function folderMembers(): Promise<FolderMember[]> {
  const token = await accessToken();
  if (!token) return [];

  const folder = await folderId(token);
  if (!folder) return [];

  return parsePermissions(await send(listPermissionsRequest(token, folder)));
}

/** Remove one person's access to the shared folder. */
export async function revokeMember(permissionId: string): Promise<InviteResult> {
  const token = await accessToken();
  if (!token) return { ok: false, error: 'Sign in to Google again to manage access.' };

  const folder = await folderId(token);
  if (!folder) return { ok: false, error: 'Could not open the Dayly folder in Drive.' };

  const result = await send(revokePermissionRequest(token, folder, permissionId));
  // A DELETE returns an empty body on success, which `send` reports as null —
  // indistinguishable from a failure, so the caller re-reads the member list.
  return { ok: result !== undefined };
}

/*
 * ---------------------------------------------------------------------------
 * Attachments
 * ---------------------------------------------------------------------------
 */

/**
 * Folder ids already found or made this session, by path ("Health/Amma/2026").
 *
 * An upload pass files many reports into the same few folders; without this
 * every file would cost a search round trip per folder level.
 */
const folderCache = new Map<string, string>();

/**
 * The id of a folder path under the app folder, creating what is missing.
 *
 * Find-then-create at every level, for the same reason as the app folder: Drive
 * happily makes a second "2026" beside the first, and a report split across two
 * identically named folders is one the user cannot find.
 */
async function folderPathId(token: string, path: readonly string[]): Promise<string | null> {
  const root = await folderId(token);
  if (!root) return null;
  let parent: string = root;

  for (let depth = 0; depth < path.length; depth += 1) {
    const key = path.slice(0, depth + 1).join('/');
    const cached = folderCache.get(key);
    if (cached) {
      parent = cached;
      continue;
    }
    const name = path[depth];
    const found: string | null =
      parseFolderId(await send(findChildFolderRequest(token, parent, name))) ??
      parseFolderId(await send(createChildFolderRequest(token, parent, name)));
    if (!found) return null;
    folderCache.set(key, found);
    parent = found;
  }
  return parent;
}

/**
 * Upload one photo, returning the Drive id it was given.
 *
 * Resumable rather than multipart: the multipart helper joins its parts as
 * strings, which is lossless for JSON and not for a JPEG. Two round trips —
 * one to get an upload URL, one to send the bytes.
 *
 * Returns a discriminated result rather than throwing, because the caller is a
 * background pass that must keep going: one photo failing is a retry, not the
 * end of the batch.
 */
export async function uploadAttachment(
  localUri: string,
  filename: string,
  /** Folders under the app folder — see `attachmentPlacement`. */
  folders: readonly string[] = ['attachments'],
): Promise<{ ok: true; id: string } | { ok: false; error: string; status?: number; code?: string }> {
  const token = await accessToken();
  if (!token) return { ok: false, error: 'Sign in to Google again.', status: 401 };

  const folder = await folderPathId(token, folders);
  if (!folder) return { ok: false, error: `Could not open the ${folders.join('/')} folder in Drive.` };

  /*
   * Encrypted before upload, like every other byte that goes to Drive: a
   * document scan or lab report is as sensitive as the database. Without a
   * backup password nothing is uploaded — it stays pending until one is set.
   */
  const key = currentBackupKey();
  if (!key) return { ok: false, error: 'Set a backup password to upload attachments.', code: 'NO_BACKUP_PASSWORD' };

  let bytes: Blob;
  let sealedFile: File | null = null;
  try {
    const source = new File(localUri);
    if (!source.exists) return { ok: false, error: 'Photo file is missing.', code: 'FILE_MISSING' };
    const sealed = sealBinary(await source.bytes(), key);
    // Through a temp file so the upload keeps the proven Blob path.
    ensureCacheDir();
    sealedFile = new File(Paths.cache, `upload-${Date.now()}-${Math.random().toString(36).slice(2)}.enc`);
    sealedFile.create();
    sealedFile.write(sealed);
    bytes = await (await fetch(sealedFile.uri)).blob();
  } catch {
    // The row still points at it, but the file is gone — a retry cannot help.
    try {
      sealedFile?.delete();
    } catch {
      // Temp file already gone.
    }
    return { ok: false, error: 'Photo file could not be read.', code: 'FILE_MISSING' };
  }

  // Ciphertext: Drive must not try to preview it as an image or PDF.
  const contentType = 'application/octet-stream';

  try {
    const start = startImageUploadRequest(token, filename, folder, contentType);
    const startResponse = await fetch(start.url, {
      method: start.method,
      headers: start.headers,
      body: start.body,
    });

    if (!startResponse.ok) {
      return {
        ok: false,
        error: `Drive refused the upload (${startResponse.status}).`,
        status: startResponse.status,
      };
    }

    const uploadUrl = parseResumableUrl(startResponse.headers);
    if (!uploadUrl) return { ok: false, error: 'Drive returned no upload URL.' };

    const put = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: bytes,
    });

    if (!put.ok) {
      return { ok: false, error: `Upload failed (${put.status}).`, status: put.status };
    }

    const id = parseUploadedFileId(await put.json());
    return id ? { ok: true, id } : { ok: false, error: 'Drive returned no file id.' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Upload failed.' };
  } finally {
    try {
      sealedFile?.delete();
    } catch {
      // Temp file already gone.
    }
  }
}

/**
 * Fetch an attachment into the local cache, returning the path to show.
 *
 * Null on any failure: the screen falls back to a placeholder, and the next
 * render tries again. Nothing here is worth interrupting the user for.
 */
export async function downloadAttachment(
  driveId: string,
  /** The file's real extension, when the row knows it (Documents add-on). */
  extension?: string,
): Promise<string | null> {
  const token = await accessToken();
  if (!token) return null;

  try {
    const request = downloadImageRequest(token, driveId);
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
    });
    if (!response.ok) return null;

    ensureCacheDir();
    let data: Uint8Array = new Uint8Array(await response.arrayBuffer());
    const encrypted = readBinaryHeader(data);
    if (encrypted) {
      // No key yet (password not entered on this phone): try again later.
      const key = cachedKeyFor(encrypted.header);
      const opened = key ? openBinary(data, key) : null;
      if (!opened) return null;
      data = opened;
    }
    const buffer = data;
    // "%PDF" — the bytes, not a guess from the name, decide the extension.
    const head = buffer.subarray(0, 4);
    const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
    const destination = cachedPathFor(driveId, isPdf ? 'pdf' : extension || 'jpg');
    const file = new File(destination);
    if (!file.exists) file.create();
    file.write(new Uint8Array(buffer));
    return destination;
  } catch {
    return null;
  }
}

/** Remove an attachment from Drive, once its row is gone. */
export async function deleteAttachment(driveId: string): Promise<boolean> {
  const token = await accessToken();
  if (!token) return false;

  try {
    const request = deleteImageRequest(token, driveId);
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
    });
    return response.ok;
  } catch {
    return false;
  }
}
