/**
 * Debug builds only: a plain copy of the database the Mac can read directly.
 *
 * Release builds keep the live file keyed with the device-only Keychain secret
 * and never run this — every entry point returns at `!__DEV__`, which Metro
 * folds to a constant so the body is stripped from the production bundle.
 *
 * In a dev build the app writes an UNENCRYPTED snapshot to
 * `Library/Caches/dayly-dev.db` (not in the Files app, not in phone backups):
 * shortly after launch, whenever the app leaves the foreground, and from the
 * dev menu. `scripts/dev-db.sh` relaunches the app, waits for a snapshot newer
 * than the relaunch, and pulls it — no passphrase, no tapping on the phone.
 *
 * Each snapshot carries `_dev_snapshot(taken_at)` so the script can tell a
 * fresh copy from a stale one, and is written to a temp file then moved, so a
 * pull never sees half a file.
 */

import { File, Paths } from 'expo-file-system';
import { AppState, DevSettings } from 'react-native';
import { expoDb } from './client';

export const DEV_MIRROR_NAME = 'dayly-dev.db';
/**
 * SQL the Mac drops into `Library/Caches` (scripts/dev-sql.sh) for a dev build
 * to apply ONCE at launch, then delete — the write-side twin of the mirror, so
 * a data fix reaches the encrypted DB without tapping through screens.
 */
export const DEV_APPLY_NAME = 'dayly-dev-apply.sql';
const TEMP_NAME = 'dayly-dev.tmp.db';
const FIRST_SNAPSHOT_DELAY_MS = 2500;

function sqlPath(file: File): string {
  return decodeURIComponent(file.uri.replace(/^file:\/\//, '')).replace(/'/g, "''");
}

/** Write one plain snapshot. Dev builds only; never throws. */
export function writeDevDbSnapshot(): void {
  if (!__DEV__) return;
  try {
    const temp = new File(Paths.cache, TEMP_NAME);
    if (temp.exists) temp.delete();

    const userVersion =
      expoDb.getFirstSync<{ user_version: number }>('PRAGMA user_version;')?.user_version ?? 0;
    expoDb.execSync(`ATTACH DATABASE '${sqlPath(temp)}' AS devmirror KEY '';`);
    try {
      expoDb.getFirstSync("SELECT sqlcipher_export('devmirror');");
      expoDb.execSync(`PRAGMA devmirror.user_version = ${Number(userVersion) | 0};`);
      expoDb.execSync('CREATE TABLE devmirror._dev_snapshot (taken_at INTEGER NOT NULL);');
      expoDb.execSync(`INSERT INTO devmirror._dev_snapshot VALUES (${Date.now()});`);
    } finally {
      expoDb.execSync('DETACH DATABASE devmirror;');
    }

    const target = new File(Paths.cache, DEV_MIRROR_NAME);
    if (target.exists) target.delete();
    temp.move(target);
  } catch (e) {
    console.warn('[devMirror] snapshot failed', e);
  }
}

/**
 * Apply and delete a pending dev SQL file, in one transaction. Dev builds
 * only; never throws. Returns true when something was applied.
 */
export function applyDevSql(): boolean {
  if (!__DEV__) return false;
  try {
    const file = new File(Paths.cache, DEV_APPLY_NAME);
    if (!file.exists) return false;
    const sql = file.textSync();
    file.delete();
    expoDb.withTransactionSync(() => expoDb.execSync(sql));
    console.log(`[devMirror] applied ${DEV_APPLY_NAME} (${sql.length} chars)`);
    return true;
  } catch (e) {
    console.warn('[devMirror] dev SQL failed', e);
    return false;
  }
}

/** Start mirroring (call once at launch). Returns a cleanup. */
export function startDevDbMirror(onApplied?: () => void): () => void {
  if (!__DEV__) return () => {};
  if (applyDevSql()) onApplied?.();
  const timer = setTimeout(writeDevDbSnapshot, FIRST_SNAPSHOT_DELAY_MS);
  const sub = AppState.addEventListener('change', (state) => {
    if (state !== 'active') writeDevDbSnapshot();
  });
  DevSettings.addMenuItem('Snapshot DB for Mac', writeDevDbSnapshot);
  return () => {
    clearTimeout(timer);
    sub.remove();
  };
}
