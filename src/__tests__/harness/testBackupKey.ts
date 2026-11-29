/**
 * A backup password for suites that run sync or backups: every file those
 * write is encrypted, so the fake Drive needs a key — and a way to read what
 * was "uploaded" back as JSON.
 */
import { deriveBackupKey, openEnvelope, readEnvelopeHeader, type BackupKey } from '~/features/backup/logic/backupEnvelope';
import { rememberKey } from '~/features/backup/logic/backupKey';

let key: BackupKey | null = null;

/** Call in `beforeAll`. Low KDF cost to keep the suite fast. */
export async function useTestBackupKey(): Promise<void> {
  key ??= await deriveBackupKey('test-backup-password', undefined, 100_000);
  rememberKey(key, true);
}

/** An uploaded file as plain JSON text (a plain file passes through). */
export function unseal(contents: string): string {
  if (!readEnvelopeHeader(contents)) return contents;
  if (!key) throw new Error('useTestBackupKey() first');
  const opened = openEnvelope(contents, key);
  if (!opened.ok) throw new Error(`could not open test upload: ${opened.reason}`);
  return opened.plaintext;
}
