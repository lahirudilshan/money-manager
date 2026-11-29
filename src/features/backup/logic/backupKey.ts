/**
 * The backup password's derived keys, cached in the Keychain.
 *
 * The password itself is never stored — only the PBKDF2/HKDF-derived key
 * (see backupEnvelope.ts), device-only, so a routine backup or sync needs no
 * prompt and the slow KDF runs once per password per phone.
 *
 * A small KEYRING rather than one key: after a password change, files sealed
 * with the old one (older backups, a family member's phone that has not caught
 * up) still open without asking again. `current` is what new files are sealed
 * with.
 */

import type { BackupKey, EnvelopeHeader } from './backupEnvelope';
import { deriveBackupKey } from './backupEnvelope';

type SecureStore = typeof import('expo-secure-store');

const ITEM = 'dayly_backup_keys_v1';
const MAX_PREVIOUS = 8;

interface Keyring {
  current: BackupKey | null;
  previous: BackupKey[];
}

let memoryRing: Keyring | null = null; // tests only

function loadSecureStore(): SecureStore | null {
  // Node test runs have no Keychain (and loading the native module hangs there).
  if (typeof process !== 'undefined' && process.env?.VITEST) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-secure-store') as SecureStore;
    return typeof mod.getItem === 'function' ? mod : null;
  } catch {
    return null;
  }
}

function options(store: SecureStore) {
  // AFTER_FIRST_UNLOCK: auto-backup and sync run in the background.
  return { keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
}

function readRing(): Keyring {
  const store = loadSecureStore();
  if (!store) return memoryRing ?? { current: null, previous: [] };
  try {
    const raw = store.getItem(ITEM, options(store));
    if (!raw) return { current: null, previous: [] };
    const parsed = JSON.parse(raw) as Keyring;
    return { current: parsed.current ?? null, previous: Array.isArray(parsed.previous) ? parsed.previous : [] };
  } catch {
    return { current: null, previous: [] };
  }
}

function writeRing(ring: Keyring): void {
  const store = loadSecureStore();
  if (!store) {
    memoryRing = ring;
    return;
  }
  store.setItem(ITEM, JSON.stringify(ring), options(store));
}

const same = (a: BackupKey, b: BackupKey) => a.check === b.check && a.salt === b.salt && a.iter === b.iter;

/** The key new backups and sync uploads are sealed with, or null when no password is set. */
export function currentBackupKey(): BackupKey | null {
  return readRing().current;
}

export function hasBackupPassword(): boolean {
  return currentBackupKey() !== null;
}

/** A cached key that opens a file with this header, if any. */
export function cachedKeyFor(header: Pick<EnvelopeHeader, 'check' | 'kdf'>): BackupKey | null {
  const ring = readRing();
  return (
    [ring.current, ...ring.previous].find(
      (k): k is BackupKey => !!k && k.check === header.check && k.salt === header.kdf.salt && k.iter === header.kdf.iter,
    ) ?? null
  );
}

/**
 * Remember a key. `makeCurrent` when it should seal future files — a newly set
 * password, or the key the shared sync file uses (so this phone writes in the
 * family's key rather than forking it).
 */
export function rememberKey(key: BackupKey, makeCurrent: boolean): void {
  const ring = readRing();
  const others = [ring.current, ...ring.previous].filter((k): k is BackupKey => !!k && !same(k, key));
  if (makeCurrent || !ring.current) {
    writeRing({ current: key, previous: others.slice(0, MAX_PREVIOUS) });
  } else {
    writeRing({ current: ring.current, previous: [key, ...others.filter((k) => !same(k, ring.current!))].slice(0, MAX_PREVIOUS) });
  }
}

/** Set (or change) the backup password. Slow: runs the KDF. */
export async function setBackupPassword(password: string): Promise<BackupKey> {
  const started = Date.now();
  const key = await deriveBackupKey(password);
  console.info(`[backup-key] derived in ${Date.now() - started} ms`);
  rememberKey(key, true);
  return key;
}

/** Forget every cached key — after this, encrypted files need the password again. */
export function forgetBackupKeys(): void {
  const store = loadSecureStore();
  memoryRing = null;
  if (!store) return;
  try {
    store.deleteItemAsync(ITEM, options(store)).catch(() => undefined);
  } catch {
    // Nothing cached.
  }
}

/** Minimum the UI accepts. Length beats complexity rules; this guards brute force of the file. */
export const MIN_BACKUP_PASSWORD_LENGTH = 8;

/** A reason the password is too weak, or null when acceptable. */
export function backupPasswordProblem(password: string): string | null {
  if (password.length < MIN_BACKUP_PASSWORD_LENGTH) return `Use at least ${MIN_BACKUP_PASSWORD_LENGTH} characters.`;
  if (/^(\d)\1+$|^(?:0123456789|123456789|12345678|password|qwerty)/i.test(password)) return 'Too easy to guess.';
  return null;
}
