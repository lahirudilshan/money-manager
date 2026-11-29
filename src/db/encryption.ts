/**
 * Whole-database encryption at rest (SQLCipher, AES-256).
 *
 * ## Why
 *
 * The database holds every account number, card, balance, bank SMS, lab report
 * and document the user has. App Lock only guards the UI: the file itself could
 * be copied off the phone (a Mac/Finder backup, a jailbroken device, forensic
 * tools) and read with any SQLite browser. With SQLCipher every page of the
 * file is AES-256 encrypted and authenticated, so a copied file is noise.
 *
 * ## The key
 *
 * 32 random bytes, generated on first launch and kept in the iOS Keychain with
 * `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`:
 *  - AFTER_FIRST_UNLOCK: readable by background work (auto-backup, SMS intake)
 *    once the phone has been unlocked since boot — same as the file's own iOS
 *    data protection class, so it adds no new failure window.
 *  - THIS_DEVICE_ONLY: never leaves this phone, not even inside an iCloud or
 *    Finder backup. A backup of the phone therefore carries an encrypted file
 *    with no key; moving to a new phone goes through Dayly's own backup
 *    (itself password-encrypted), which is what restores are for.
 *
 * It is passed as a raw hex key (`x'…'`), which skips SQLCipher's PBKDF2 step:
 * the key is already full-entropy, and that step would only slow every launch.
 *
 * ## Never lose data
 *
 * Every branch below either keeps the user's file readable or moves it aside
 * untouched. Nothing here deletes a database that has not been verified to
 * exist, complete, in its encrypted form.
 */

import { File } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';

type SecureStore = typeof import('expo-secure-store');
type Crypto = typeof import('expo-crypto');

const KEY_ITEM = 'dayly_db_key_v1';
const ENCRYPTING_NAME_SUFFIX = '.encrypting';
const SQLITE_HEADER = 'SQLite format 3\u0000';

/** Something the UI should tell the user about the database at startup. */
export type DatabaseStartupNotice =
  /** Encrypted DB found but its key is gone (restored from a phone backup). */
  | 'key-missing'
  /** Encrypted DB could not be opened with the stored key. */
  | 'unreadable'
  | null;

/** Set while opening; read once by the UI to offer "restore from backup". */
export let databaseStartupNotice: DatabaseStartupNotice = null;

/** Whether the open database is SQLCipher-encrypted (for Settings → Security). */
export let databaseEncrypted = false;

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

function loadCrypto(): Crypto | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-crypto') as Crypto;
    return typeof mod.getRandomBytes === 'function' ? mod : null;
  } catch {
    return null;
  }
}

/** True when these leading bytes are an UNENCRYPTED SQLite file. */
export function isPlaintextSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.length < SQLITE_HEADER.length) return false;
  for (let i = 0; i < SQLITE_HEADER.length; i++) {
    if (bytes[i] !== SQLITE_HEADER.charCodeAt(i)) return false;
  }
  return true;
}

/** Hex key → the SQLCipher raw-key pragma. Hex only, so nothing to escape. */
export function keyPragma(hexKey: string, schema?: string): string {
  if (!/^[0-9a-f]{64}$/.test(hexKey)) throw new Error('Invalid database key');
  return `PRAGMA ${schema ? `${schema}.` : ''}key = "x'${hexKey}'";`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function readHeader(file: File): Uint8Array {
  const handle = file.open();
  try {
    return handle.readBytes(16);
  } finally {
    handle.close();
  }
}

/** Whether this binary was built with SQLCipher (plain SQLite ignores `key`). */
function hasSqlCipher(db: SQLiteDatabase): boolean {
  try {
    const row = db.getFirstSync<{ cipher_version?: string }>('PRAGMA cipher_version;');
    return !!row?.cipher_version;
  } catch {
    return false;
  }
}

function keyOptions(store: SecureStore) {
  return { keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
}

/**
 * Read the key, or create and persist one. Throws (rather than inventing a new
 * key) when the Keychain errors — a fresh key over an existing encrypted file
 * would make every byte of it unreadable.
 */
function readKey(store: SecureStore): string | null {
  return store.getItem(KEY_ITEM, keyOptions(store));
}

function createKey(store: SecureStore, crypto: Crypto): string {
  const key = toHex(crypto.getRandomBytes(32));
  store.setItem(KEY_ITEM, key, keyOptions(store));
  // Read back: a key that did not persist would lock the user out next launch.
  if (readKey(store) !== key) throw new Error('Database key did not persist');
  return key;
}

const SIDE_FILES = ['', '-wal', '-shm'] as const;

function filesFor(dir: string, name: string): File[] {
  return SIDE_FILES.map((suffix) => new File(dir, `${name}${suffix}`));
}

function deleteQuietly(files: File[]): void {
  for (const f of files) {
    try {
      if (f.exists) f.delete();
    } catch {
      // Leftover temp file: harmless, retried next launch.
    }
  }
}

/** Move a database (and its WAL/SHM) aside without touching its contents. */
function quarantine(dir: string, name: string, tag: string): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const suffix of SIDE_FILES) {
    const from = new File(dir, `${name}${suffix}`);
    if (from.exists) from.moveSync(new File(dir, `${name}.${tag}-${stamp}${suffix}`));
  }
}

function tableCounts(db: SQLiteDatabase): Record<string, number> {
  const tables = db.getAllSync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    const row = db.getFirstSync<{ n: number }>(`SELECT count(*) AS n FROM "${name.replace(/"/g, '""')}"`);
    counts[name] = row?.n ?? 0;
  }
  return counts;
}

function sameCounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

type Opener = (name: string, dir: string, primary: boolean) => SQLiteDatabase;

/**
 * Convert an existing plaintext database to an encrypted one.
 *
 * sqlcipher_export copies schema, rows, indexes and triggers into a keyed
 * attached file; `user_version` is copied by hand because export skips it.
 * The copy is re-opened with the key and every table's row count compared to
 * the original before the files are swapped — only then is the plaintext file
 * deleted. Any failure leaves the original exactly where it was.
 */
function migratePlaintext(dir: string, name: string, key: string, open: Opener): boolean {
  const tmpName = `${name}${ENCRYPTING_NAME_SUFFIX}`;
  deleteQuietly(filesFor(dir, tmpName));

  let plain: SQLiteDatabase | null = null;
  try {
    plain = open(name, dir, false);
    if (!hasSqlCipher(plain)) {
      plain.closeSync();
      return false;
    }

    plain.execSync('PRAGMA wal_checkpoint(TRUNCATE);');
    const before = tableCounts(plain);
    const userVersion = plain.getFirstSync<{ user_version: number }>('PRAGMA user_version;')?.user_version ?? 0;

    // The main file's absolute path, straight from SQLite — no URI guessing.
    const main = plain
      .getAllSync<{ name: string; file: string }>('PRAGMA database_list;')
      .find((d) => d.name === 'main')?.file;
    if (!main) throw new Error('No database path');
    const tmpPath = `${main}${ENCRYPTING_NAME_SUFFIX}`.replace(/'/g, "''");

    plain.execSync(`ATTACH DATABASE '${tmpPath}' AS encrypted KEY "x'${key}'";`);
    plain.getFirstSync("SELECT sqlcipher_export('encrypted');");
    plain.execSync(`PRAGMA encrypted.user_version = ${Number(userVersion) | 0};`);
    plain.execSync('DETACH DATABASE encrypted;');
    plain.closeSync();
    plain = null;

    // Verify the encrypted copy before trusting it with anything.
    const tmpFile = new File(dir, tmpName);
    if (!tmpFile.exists || isPlaintextSqliteHeader(readHeader(tmpFile))) throw new Error('Copy not encrypted');
    const check = open(tmpName, dir, false);
    try {
      check.execSync(keyPragma(key));
      if (!sameCounts(before, tableCounts(check))) throw new Error('Row counts differ');
      check.execSync('PRAGMA wal_checkpoint(TRUNCATE);');
    } finally {
      check.closeSync();
    }

    // Swap: plaintext aside → encrypted into place → plaintext deleted.
    const oldName = `${name}.plaintext-old`;
    deleteQuietly(filesFor(dir, oldName));
    for (const suffix of SIDE_FILES) {
      const f = new File(dir, `${name}${suffix}`);
      if (f.exists) f.moveSync(new File(dir, `${oldName}${suffix}`));
    }
    try {
      tmpFile.moveSync(new File(dir, name));
      deleteQuietly(filesFor(dir, tmpName).slice(1));
    } catch (error) {
      // Put the original back so the app opens exactly what it had.
      for (const suffix of SIDE_FILES) {
        const f = new File(dir, `${oldName}${suffix}`);
        if (f.exists) f.moveSync(new File(dir, `${name}${suffix}`));
      }
      throw error;
    }
    /*
     * iOS gives every file its own data-protection key and discards it on
     * delete, so the removed plaintext is crypto-erased, not merely unlinked.
     */
    deleteQuietly(filesFor(dir, oldName));
    return true;
  } catch (error) {
    console.warn('[db] encryption migration failed; staying on the plaintext file', error);
    try {
      plain?.closeSync();
    } catch {
      // Already closed.
    }
    deleteQuietly(filesFor(dir, tmpName));
    return false;
  }
}

/**
 * Open the app database encrypted, migrating a plaintext one first.
 *
 * `open(name, dir, primary)` performs the actual `openDatabaseSync`; `primary`
 * is true only for the connection the app keeps.
 */
export function openEncryptedDatabase(name: string, dir: string, open: Opener): SQLiteDatabase {
  const store = loadSecureStore();
  const crypto = loadCrypto();
  // Tests (node) and builds without the native modules: plain SQLite.
  if (!store || !crypto) return open(name, dir, true);

  const file = new File(dir, name);
  let state: 'new' | 'plain' | 'encrypted' = 'new';
  if (file.exists && (file.size ?? 0) > 0) {
    state = isPlaintextSqliteHeader(readHeader(file)) ? 'plain' : 'encrypted';
  }

  let key = readKey(store);

  if (state === 'encrypted' && !key) {
    /*
     * An encrypted file with no key: this phone was restored from an iCloud /
     * Finder backup (the key is device-only by design), or the Keychain was
     * reset. The file cannot be read by anyone. Keep it, start empty, and let
     * the UI offer a restore from the user's Dayly backup.
     */
    quarantine(dir, name, 'no-key');
    databaseStartupNotice = 'key-missing';
    state = 'new';
  }

  if (!key) key = createKey(store, crypto);

  if (state === 'plain' && !migratePlaintext(dir, name, key, open)) {
    // SQLCipher missing from this build, or the copy failed: keep working.
    databaseEncrypted = false;
    return open(name, dir, true);
  }

  const db = open(name, dir, true);
  db.execSync(keyPragma(key));

  if (!hasSqlCipher(db)) {
    if (state === 'encrypted') {
      // An encrypted file on a binary without SQLCipher: never quarantine it.
      throw new Error('This build cannot open the encrypted database (SQLCipher missing).');
    }
    databaseEncrypted = false;
    return db;
  }

  try {
    // Forces SQLCipher to decrypt page 1: throws on a wrong key.
    db.getFirstSync('SELECT count(*) FROM sqlite_master;');
  } catch (error) {
    console.warn('[db] stored key does not open the database', error);
    db.closeSync();
    quarantine(dir, name, 'unreadable');
    databaseStartupNotice = 'unreadable';
    const fresh = open(name, dir, true);
    fresh.execSync(keyPragma(key));
    databaseEncrypted = true;
    return fresh;
  }

  databaseEncrypted = true;
  return db;
}
