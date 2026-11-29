/**
 * The encrypted wrapper every backup and sync file travels in.
 *
 * ## Threat it answers
 *
 * Backups leave the phone: into the Files app, into Google Drive, into a
 * folder shared with family. Before this, each was the whole database as
 * readable JSON — card numbers, CVVs, balances, lab results — so a hacked
 * Google account, a leaked share link, or anyone with the unlocked phone's
 * Files app had everything. Wrapped, the file is useless without the backup
 * password.
 *
 * ## Construction (standard, nothing invented)
 *
 *   master  = PBKDF2-HMAC-SHA256(password, salt, 600 000 iterations)  — OWASP 2023
 *   encKey  = HKDF-SHA256(master, info "dayly-backup-enc")
 *   checkId = HKDF-SHA256(master, info "dayly-backup-check")[0..8]
 *   data    = AES-256-GCM(encKey, json, aad = header)
 *
 * The slow KDF runs once per password per device; the derived key is cached
 * in the Keychain (see backupKey.ts), so routine syncs cost nothing extra.
 * `checkId` lets a device tell "wrong password" from "damaged file" and pick
 * the right cached key without attempting a decrypt. The header (format, KDF
 * parameters, kind, time) is authenticated as AAD, so it cannot be altered to
 * downgrade the parameters.
 */

import { hkdf } from '@noble/hashes/hkdf';
import { pbkdf2Async } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha2';
import { open, seal } from '~/shared/lib/crypto/aead';
import { nativePbkdf2Sha256 } from '~/shared/lib/crypto/nativePbkdf2';
import { fromBase64, randomBytes, toBase64, toHex, utf8Decode, utf8Encode } from '~/shared/lib/crypto/bytes';

export const ENVELOPE_FORMAT = 'dayly-encrypted';
export const DEFAULT_ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;

export type EnvelopeKind = 'backup' | 'sync';

export interface EnvelopeHeader {
  format: typeof ENVELOPE_FORMAT;
  v: 1;
  kind: EnvelopeKind;
  kdf: { alg: 'PBKDF2-SHA256'; iter: number; salt: string };
  /** Identifies the password-derived key without revealing it. */
  check: string;
  cipher: 'AES-256-GCM';
  createdAt: string;
  /** Backup files only: the parts it holds, for the restore list. */
  parts?: string[];
  label?: string;
}

interface Envelope extends EnvelopeHeader {
  data: string;
}

/** A derived backup key: what the Keychain caches. */
export interface BackupKey {
  salt: string;
  iter: number;
  check: string;
  /** hex, 32 bytes */
  enc: string;
}

/** The authenticated header fields, in a fixed order. */
function aadOf(h: EnvelopeHeader): Uint8Array {
  return utf8Encode(
    JSON.stringify([h.format, h.v, h.kind, h.kdf.alg, h.kdf.iter, h.kdf.salt, h.check, h.cipher, h.createdAt, h.parts ?? null, h.label ?? null]),
  );
}

function subkeys(master: Uint8Array): { enc: Uint8Array; check: string } {
  const enc = hkdf(sha256, master, undefined, 'dayly-backup-enc', 32);
  const check = toHex(hkdf(sha256, master, undefined, 'dayly-backup-check', 8));
  return { enc, check };
}

/** Normalised so the same password typed on two keyboards derives one key. */
function passwordBytes(password: string): Uint8Array {
  return utf8Encode(password.normalize('NFKC'));
}

/**
 * Derive the key for `password`. Native (modules/fast-kdf) when the build has
 * it; otherwise JS, which yields to the UI thread so a spinner can animate.
 */
export async function deriveBackupKey(
  password: string,
  salt: string = toBase64(randomBytes(16)),
  iter: number = DEFAULT_ITERATIONS,
): Promise<BackupKey> {
  if (iter < MIN_ITERATIONS) throw new Error('KDF iterations too low');
  const pw = passwordBytes(password);
  const saltBytes = fromBase64(salt);
  // Native first: same bytes, a fraction of a second instead of minutes on Hermes.
  const master =
    (await nativePbkdf2Sha256(pw, saltBytes, iter, 32)) ??
    (await pbkdf2Async(sha256, pw, saltBytes, { c: iter, dkLen: 32, asyncTick: 25 }));
  pw.fill(0);
  const { enc, check } = subkeys(master);
  master.fill(0);
  return { salt, iter, check, enc: toHex(enc) };
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function sealEnvelope(
  plaintext: string,
  key: BackupKey,
  meta: { kind: EnvelopeKind; parts?: string[]; label?: string; createdAt?: string },
): string {
  const header: EnvelopeHeader = {
    format: ENVELOPE_FORMAT,
    v: 1,
    kind: meta.kind,
    kdf: { alg: 'PBKDF2-SHA256', iter: key.iter, salt: key.salt },
    check: key.check,
    cipher: 'AES-256-GCM',
    createdAt: meta.createdAt ?? new Date().toISOString(),
    ...(meta.parts ? { parts: meta.parts } : {}),
    ...(meta.label ? { label: meta.label } : {}),
  };
  const data = toBase64(seal(hexBytes(key.enc), utf8Encode(plaintext), aadOf(header)));
  const envelope: Envelope = { ...header, data };
  return JSON.stringify(envelope);
}

/** The header of an encrypted file, or null when `contents` is not one (e.g. a legacy plain backup). */
export function readEnvelopeHeader(contents: string): EnvelopeHeader | null {
  // Cheap pre-check before parsing megabytes of JSON.
  if (!contents.trimStart().startsWith('{') || !contents.includes(`"${ENVELOPE_FORMAT}"`)) return null;
  try {
    const parsed = JSON.parse(contents) as Partial<Envelope>;
    if (
      parsed?.format !== ENVELOPE_FORMAT ||
      parsed.v !== 1 ||
      parsed.cipher !== 'AES-256-GCM' ||
      parsed.kdf?.alg !== 'PBKDF2-SHA256' ||
      typeof parsed.kdf.salt !== 'string' ||
      typeof parsed.kdf.iter !== 'number' ||
      typeof parsed.check !== 'string' ||
      typeof parsed.data !== 'string'
    ) {
      return null;
    }
    const { data: _data, ...header } = parsed as Envelope;
    return header;
  } catch {
    return null;
  }
}

/** Whether `contents` is an encrypted envelope at all. */
export function isEnvelope(contents: string): boolean {
  return readEnvelopeHeader(contents) !== null;
}

export type OpenResult =
  | { ok: true; plaintext: string; header: EnvelopeHeader }
  | { ok: false; reason: 'not-envelope' | 'wrong-key' | 'damaged' };

/** Decrypt with an already-derived key. */
export function openEnvelope(contents: string, key: BackupKey): OpenResult {
  let parsed: Envelope;
  try {
    parsed = JSON.parse(contents) as Envelope;
  } catch {
    return { ok: false, reason: 'not-envelope' };
  }
  const header = readEnvelopeHeader(contents);
  if (!header) return { ok: false, reason: 'not-envelope' };
  if (header.check !== key.check || header.kdf.salt !== key.salt || header.kdf.iter !== key.iter) {
    return { ok: false, reason: 'wrong-key' };
  }
  let sealed: Uint8Array;
  try {
    sealed = fromBase64(parsed.data);
  } catch {
    return { ok: false, reason: 'damaged' };
  }
  const plain = open(hexBytes(key.enc), sealed, aadOf(header));
  if (!plain) return { ok: false, reason: 'damaged' };
  return { ok: true, plaintext: utf8Decode(plain), header };
}

/**
 * Derive from a typed password using the file's own KDF parameters, and
 * confirm it is the right one — without decrypting the whole file.
 */
export async function keyForEnvelope(password: string, header: EnvelopeHeader): Promise<BackupKey | null> {
  const key = await deriveBackupKey(password, header.kdf.salt, header.kdf.iter);
  return key.check === header.check ? key : null;
}

/*
 * ── Binary envelope, for attachments (receipts, documents, lab photos) ──
 *
 *   "DAYLYEN1" ‖ u32 header length ‖ header JSON ‖ AES-256-GCM(nonce ‖ ct ‖ tag)
 *
 * Same key and header as the JSON envelope; binary so a 3 MB photo does not
 * grow by a third through base64.
 */
const BINARY_MAGIC = utf8Encode('DAYLYEN1');

export function sealBinary(bytes: Uint8Array, key: BackupKey): Uint8Array {
  const header: EnvelopeHeader = {
    format: ENVELOPE_FORMAT,
    v: 1,
    kind: 'backup',
    kdf: { alg: 'PBKDF2-SHA256', iter: key.iter, salt: key.salt },
    check: key.check,
    cipher: 'AES-256-GCM',
    createdAt: new Date().toISOString(),
  };
  const headerBytes = utf8Encode(JSON.stringify(header));
  const sealed = seal(hexBytes(key.enc), bytes, aadOf(header));
  const out = new Uint8Array(BINARY_MAGIC.length + 4 + headerBytes.length + sealed.length);
  out.set(BINARY_MAGIC, 0);
  new DataView(out.buffer).setUint32(BINARY_MAGIC.length, headerBytes.length);
  out.set(headerBytes, BINARY_MAGIC.length + 4);
  out.set(sealed, BINARY_MAGIC.length + 4 + headerBytes.length);
  return out;
}

/** The header of an encrypted attachment, or null for a plain (legacy) file. */
export function readBinaryHeader(bytes: Uint8Array): { header: EnvelopeHeader; bodyOffset: number } | null {
  if (bytes.length < BINARY_MAGIC.length + 4) return null;
  for (let i = 0; i < BINARY_MAGIC.length; i++) if (bytes[i] !== BINARY_MAGIC[i]) return null;
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(BINARY_MAGIC.length);
  const start = BINARY_MAGIC.length + 4;
  if (start + length > bytes.length) return null;
  try {
    const header = JSON.parse(utf8Decode(bytes.subarray(start, start + length))) as EnvelopeHeader;
    if (header.format !== ENVELOPE_FORMAT || header.cipher !== 'AES-256-GCM') return null;
    return { header, bodyOffset: start + length };
  } catch {
    return null;
  }
}

export function openBinary(bytes: Uint8Array, key: BackupKey): Uint8Array | null {
  const parsed = readBinaryHeader(bytes);
  if (!parsed || parsed.header.check !== key.check) return null;
  return open(hexBytes(key.enc), bytes.subarray(parsed.bodyOffset), aadOf(parsed.header));
}
