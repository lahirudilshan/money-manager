/**
 * Native PBKDF2-HMAC-SHA256 (modules/fast-kdf), or null where it is missing —
 * node tests, and builds made before the module was added. Callers fall back
 * to the JS implementation, which gives the same bytes, only far slower.
 */

import { fromBase64, toBase64 } from './bytes';

type FastKdf = { pbkdf2Sha256(passwordB64: string, saltB64: string, iterations: number, length: number): Promise<string> };

let cached: FastKdf | null | undefined;

function load(): FastKdf | null {
  if (cached !== undefined) return cached;
  cached = null;
  // Node test runs: no native modules, and loading expo-modules-core there throws.
  if (typeof process !== 'undefined' && process.env?.VITEST) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../../../modules/fast-kdf').default as FastKdf | null;
    cached = mod && typeof mod.pbkdf2Sha256 === 'function' ? mod : null;
  } catch {
    cached = null;
  }
  return cached;
}

export async function nativePbkdf2Sha256(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  length: number,
): Promise<Uint8Array | null> {
  const kdf = load();
  if (!kdf) return null;
  try {
    return fromBase64(await kdf.pbkdf2Sha256(toBase64(password), toBase64(salt), iterations, length));
  } catch (error) {
    console.warn('[kdf] native PBKDF2 failed; using JS', error);
    return null;
  }
}
