/**
 * Developer export: a copy of the database the Mac can open.
 *
 * The live file is keyed with a Keychain secret that is device-only by design
 * (see ./encryption), so a file pulled off the phone is unreadable anywhere
 * else. This writes a SECOND copy, re-keyed with a passphrase the developer
 * types, into `Library/Caches` — outside the Files-app-visible Documents
 * folder and excluded from phone backups — where `devicectl` can pull it and
 * `scripts/pull-device-db.sh` decrypts it with that passphrase.
 *
 * The copy is deleted after {@link EXPORT_TTL_MS}, on the next launch if the
 * app was closed before then, and before every new export.
 */

import { File, Paths } from 'expo-file-system';
import { expoDb } from './client';

export const DEV_EXPORT_NAME = 'dayly-export.db';
const EXPORT_TTL_MS = 10 * 60 * 1000;

function exportFile(): File {
  return new File(Paths.cache, DEV_EXPORT_NAME);
}

function removeExport(): void {
  try {
    const f = exportFile();
    if (f.exists) f.delete();
  } catch {
    // Retried next launch.
  }
}

let expiry: ReturnType<typeof setTimeout> | null = null;

/** Delete an export left behind by an earlier session (called at launch). */
export function sweepStaleDevExport(): void {
  removeExport();
}

/**
 * Write the passphrase-keyed copy. Returns the table count for the
 * confirmation message; throws when this build has no SQLCipher.
 */
export function exportDatabaseWithPassphrase(passphrase: string): { tables: number } {
  if (passphrase.length < 8) throw new Error('Use at least 8 characters.');

  const cipher = expoDb.getFirstSync<{ cipher_version?: string }>('PRAGMA cipher_version;');
  if (!cipher?.cipher_version) throw new Error('This build has no SQLCipher.');

  removeExport();
  const target = exportFile();
  // database_list gives SQLite's own absolute path; the File uri is file://.
  const path = decodeURIComponent(target.uri.replace(/^file:\/\//, '')).replace(/'/g, "''");
  const key = passphrase.replace(/'/g, "''");

  const userVersion = expoDb.getFirstSync<{ user_version: number }>('PRAGMA user_version;')?.user_version ?? 0;
  expoDb.execSync(`ATTACH DATABASE '${path}' AS devexport KEY '${key}';`);
  try {
    expoDb.getFirstSync("SELECT sqlcipher_export('devexport');");
    expoDb.execSync(`PRAGMA devexport.user_version = ${Number(userVersion) | 0};`);
  } finally {
    expoDb.execSync('DETACH DATABASE devexport;');
  }

  const tables =
    expoDb.getFirstSync<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'")?.n ?? 0;

  if (expiry) clearTimeout(expiry);
  expiry = setTimeout(removeExport, EXPORT_TTL_MS);
  return { tables };
}
