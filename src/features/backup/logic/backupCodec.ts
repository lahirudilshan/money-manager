/**
 * Turning snapshots and sync payloads into files, and back — always encrypted
 * on the way out, transparently decrypted on the way in.
 *
 * Writing REQUIRES a backup password: with none set, `encode*` throws
 * {@link BackupPasswordRequired} and the caller tells the user, instead of
 * quietly putting plaintext in Drive. Reading still accepts a legacy plain
 * backup, so files made before encryption existed restore as before.
 */

import { parseSnapshot, serialiseSnapshot, type Snapshot } from './backup';
import {
  keyForEnvelope,
  openEnvelope,
  readEnvelopeHeader,
  sealEnvelope,
  type EnvelopeHeader,
  type EnvelopeKind,
} from './backupEnvelope';
import { cachedKeyFor, currentBackupKey, rememberKey } from './backupKey';

export class BackupPasswordRequired extends Error {
  constructor() {
    super('Set a backup password first — backups are encrypted with it.');
    this.name = 'BackupPasswordRequired';
  }
}

export type Decoded<T> =
  | { ok: true; value: T; encrypted: boolean }
  /** Encrypted with a password this phone has not been given yet. */
  | { ok: false; needsPassword: true; header: EnvelopeHeader }
  | { ok: false; needsPassword: false; error: string };

function sealWithCurrent(plaintext: string, meta: { kind: EnvelopeKind; parts?: string[]; label?: string }): string {
  const key = currentBackupKey();
  if (!key) throw new BackupPasswordRequired();
  return sealEnvelope(plaintext, key, meta);
}

export function encodeSnapshotFile(snapshot: Snapshot): string {
  const meta = snapshot as unknown as { parts?: string[]; label?: string };
  return sealWithCurrent(serialiseSnapshot(snapshot), {
    kind: 'backup',
    parts: Array.isArray(meta.parts) ? meta.parts : undefined,
    label: typeof meta.label === 'string' ? meta.label : undefined,
  });
}

export function encodeSyncFile(tables: unknown): string {
  return sealWithCurrent(JSON.stringify(tables), { kind: 'sync' });
}

function decode<T>(contents: string, parse: (plain: string) => T | null): Decoded<T> {
  const header = readEnvelopeHeader(contents);
  if (!header) {
    const value = parse(contents);
    return value ? { ok: true, value, encrypted: false } : { ok: false, needsPassword: false, error: 'Not a Dayly file.' };
  }
  const key = cachedKeyFor(header);
  if (!key) return { ok: false, needsPassword: true, header };
  const opened = openEnvelope(contents, key);
  if (!opened.ok) {
    return { ok: false, needsPassword: false, error: 'The file is damaged or was changed — it could not be decrypted.' };
  }
  const value = parse(opened.plaintext);
  return value ? { ok: true, value, encrypted: true } : { ok: false, needsPassword: false, error: 'The file is damaged.' };
}

export function decodeSnapshotFile(contents: string): Decoded<Snapshot> {
  return decode(contents, parseSnapshot);
}

export function decodeSyncContents<T>(contents: string, parse: (plain: string) => T | null): Decoded<T> {
  return decode(contents, parse);
}

/**
 * Try a typed password against an encrypted file. On success the key is cached
 * (so this phone never asks for it again) and returns true.
 *
 * `makeCurrent` — true for the shared sync file, so this phone then writes with
 * the same key the family uses; and when no password is set on this phone yet.
 */
export async function unlockWithPassword(contents: string, password: string, makeCurrent: boolean): Promise<boolean> {
  const header = readEnvelopeHeader(contents);
  if (!header) return false;
  const key = await keyForEnvelope(password, header);
  if (!key) return false;
  rememberKey(key, makeCurrent || currentBackupKey() === null);
  return true;
}

/** Header metadata of an encrypted backup — for listing without decrypting. */
export function backupHeader(contents: string): EnvelopeHeader | null {
  return readEnvelopeHeader(contents);
}
