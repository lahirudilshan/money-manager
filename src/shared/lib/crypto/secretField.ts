/**
 * Field-level encryption for the most sensitive values: card number, CVV,
 * expiry.
 *
 * The whole database is already SQLCipher-encrypted at rest; this is the
 * second layer, for while the app is RUNNING. Rows are loaded into memory,
 * indexed for search, rendered in lists — and none of that needs the secret
 * itself. Stored sealed, the plaintext only exists for the few seconds a user
 * has passed Face ID and is looking at it (see `useSecretReveal`).
 *
 * Format: `enc1:<base64(nonce ‖ ciphertext ‖ tag)>`, AES-256-GCM, with the
 * column name as associated data so a CVV ciphertext cannot be moved into the
 * card-number column.
 *
 * The key is separate from the database key and, like it, device-only.
 * Backups and sync carry the PLAINTEXT of these fields inside their own
 * password-encrypted envelope, and every write path re-seals with this phone's
 * key — so two phones never need to share a field key.
 */

import { open, seal, KEY_BYTES } from './aead';
import { fromBase64, fromHex, randomBytes, toBase64, toHex, utf8Decode, utf8Encode } from './bytes';

type SecureStore = typeof import('expo-secure-store');

const KEY_ITEM = 'dayly_field_key_v1';
const PREFIX = 'enc1:';

/** Columns sealed by this module, per table. */
export const SEALED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  cards: ['card_number', 'cvv', 'expiry'],
};

/** The same columns by their Drizzle (camelCase) names. */
export const SEALED_CARD_FIELDS = ['cardNumber', 'cvv', 'expiry'] as const;
export type SealedCardField = (typeof SEALED_CARD_FIELDS)[number];

const FIELD_TO_COLUMN: Record<SealedCardField, string> = {
  cardNumber: 'card_number',
  cvv: 'cvv',
  expiry: 'expiry',
};

let cachedKey: Uint8Array | null = null;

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

/**
 * This phone's field key, created on first use.
 *
 * Throws when the Keychain is unavailable on a device: storing a card in the
 * clear because the key could not be fetched is exactly the failure this
 * exists to prevent. Tests (no native module) get a per-process key.
 */
function fieldKey(): Uint8Array {
  if (cachedKey) return cachedKey;
  const store = loadSecureStore();
  if (!store) {
    if (typeof process !== 'undefined' && process.env?.VITEST) {
      cachedKey = randomBytes(KEY_BYTES);
      return cachedKey;
    }
    throw new Error('Secure storage is unavailable');
  }
  const options = { keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  let hex = store.getItem(KEY_ITEM, options);
  if (!hex) {
    hex = toHex(randomBytes(KEY_BYTES));
    store.setItem(KEY_ITEM, hex, options);
    if (store.getItem(KEY_ITEM, options) !== hex) throw new Error('Field key did not persist');
  }
  cachedKey = fromHex(hex);
  return cachedKey;
}

function aadFor(column: string): Uint8Array {
  return utf8Encode(`dayly:cards.${column}`);
}

export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/** Seal one value. Null/empty stays as it is; an already-sealed value passes through. */
export function sealValue(column: string, value: string | null | undefined): string | null {
  if (value == null || value === '') return value ?? null;
  if (isSealed(value)) return value;
  return PREFIX + toBase64(seal(fieldKey(), utf8Encode(value), aadFor(column)));
}

/**
 * The plaintext of a stored value. A legacy plaintext value is returned as is
 * (it is sealed in place at startup). Null when it cannot be opened — a value
 * sealed by another phone's key, or tampered with.
 */
export function openValue(column: string, value: string | null | undefined): string | null {
  if (value == null || value === '') return null;
  if (!isSealed(value)) return value;
  try {
    const plain = open(fieldKey(), fromBase64(value.slice(PREFIX.length)), aadFor(column));
    return plain ? utf8Decode(plain) : null;
  } catch {
    return null;
  }
}

/** Whether `column` of `table` is a sealed column. */
export function isSealedColumn(table: string, column: string): boolean {
  return SEALED_COLUMNS[table]?.includes(column) ?? false;
}

/** A raw DB row (snake_case) with its sealed columns opened — for backup/sync export. */
export function openRow<T extends Record<string, unknown>>(table: string, row: T): T {
  const columns = SEALED_COLUMNS[table];
  if (!columns) return row;
  const out: Record<string, unknown> = { ...row };
  for (const column of columns) {
    if (typeof out[column] === 'string') out[column] = openValue(column, out[column] as string);
  }
  return out as T;
}

/** Seal the card-secret fields of a Drizzle insert/update patch. */
export function sealCardFields<T extends Partial<Record<SealedCardField, string | null>>>(patch: T): T {
  const out = { ...patch };
  for (const field of SEALED_CARD_FIELDS) {
    if (field in out) {
      (out as Record<string, unknown>)[field] = sealValue(FIELD_TO_COLUMN[field], out[field] ?? null);
    }
  }
  return out;
}

/** Open one card-secret field from a loaded card. */
export function openCardField(field: SealedCardField, value: string | null | undefined): string | null {
  return openValue(FIELD_TO_COLUMN[field], value);
}
