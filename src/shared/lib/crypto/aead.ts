/**
 * AES-256-GCM — the one cipher the app uses.
 *
 * Authenticated encryption: a single flipped bit in the ciphertext, or the
 * wrong key, makes `open` fail instead of returning garbage. `aad` binds the
 * ciphertext to where it belongs (a column, a file kind) without encrypting it,
 * so a value cannot be cut from one place and pasted into another.
 *
 * @noble/ciphers: audited, dependency-free, synchronous — so it fits the sync
 * SQLite paths (restore, sync merge) and runs identically in tests.
 */

import { gcm } from '@noble/ciphers/aes';
import { concatBytes, randomBytes } from './bytes';

export const KEY_BYTES = 32;
const NONCE_BYTES = 12;

/** nonce ‖ ciphertext ‖ tag. A fresh random 96-bit nonce per message. */
export function seal(key: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Uint8Array {
  if (key.length !== KEY_BYTES) throw new Error('AES-256 key must be 32 bytes');
  const nonce = randomBytes(NONCE_BYTES);
  return concatBytes(nonce, gcm(key, nonce, aad).encrypt(plaintext));
}

/** The plaintext, or null when the key is wrong or the data was altered. */
export function open(key: Uint8Array, sealed: Uint8Array, aad?: Uint8Array): Uint8Array | null {
  if (key.length !== KEY_BYTES || sealed.length < NONCE_BYTES + 16) return null;
  try {
    return gcm(key, sealed.subarray(0, NONCE_BYTES), aad).decrypt(sealed.subarray(NONCE_BYTES));
  } catch {
    return null;
  }
}
