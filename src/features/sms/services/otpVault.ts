/**
 * One-time passwords, held the only safe way: briefly, in memory.
 *
 * Why not the database: the DB is synced to Drive, backed up, mirrored in plain
 * text by Debug builds, and lives for years. A code is a credential for five
 * minutes. Anything that outlives it is only a thing to steal.
 *
 * The rules:
 *   - the Shortcuts action writes a code to its OWN folder (.otp-intake),
 *     file-protected (unreadable while the phone is locked) and excluded from
 *     iCloud backup — see DaylyOtpQueue in SendMessageToDaylyIntent.swift;
 *   - the app reads each file once and deletes it at once — before parsing;
 *   - the code lives in this module's memory only, never the store (which the
 *     Undo journal and dev tools can snapshot), for CODE_TTL_MS at most;
 *   - it is cleared when the app goes to the background;
 *   - a code is handed out at most once (`takeCode`), then forgotten;
 *   - nothing here logs, and no screen shows more than `maskCode`.
 */

import { Directory, File, Paths } from 'expo-file-system';
import { readOneTimeCode, type OneTimeCode } from '~/features/sms/logic/oneTimeCode';

/** Shared with `DaylyOtpQueue.folderName` in the Swift intent. */
export const OTP_QUEUE_DIR = '.otp-intake';

/** Banks expire codes in 3–5 minutes; nothing is gained by holding longer. */
export const CODE_TTL_MS = 5 * 60_000;

export interface HeldCode extends Omit<OneTimeCode, 'code'> {
  id: string;
  receivedAt: number;
  expiresAt: number;
}

const held = new Map<string, HeldCode & { code: string }>();
let counter = 0;

function sweep(now = Date.now()): void {
  for (const [id, entry] of held) if (entry.expiresAt <= now) held.delete(id);
}

/** Take one OTP message's text. Returns whether it was a readable code. */
export function acceptOtpText(text: string, receivedAt = Date.now()): boolean {
  const read = readOneTimeCode(text);
  if (!read) return false;
  if (receivedAt + CODE_TTL_MS <= Date.now()) return true; // already dead: consumed, not kept
  counter += 1;
  const id = `otp${receivedAt}-${counter}`;
  held.set(id, { ...read, id, receivedAt, expiresAt: receivedAt + CODE_TTL_MS });
  return true;
}

/** Read and delete every waiting OTP file. Never throws. */
export function drainOtpQueue(): number {
  let taken = 0;
  try {
    const dir = new Directory(Paths.document, OTP_QUEUE_DIR);
    if (!dir.exists) return 0;
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) continue;
      let text = '';
      try {
        text = entry.textSync();
      } catch {
        // Locked phone (file protection) or mid-write — next poll.
        continue;
      }
      try {
        entry.delete(); // gone from disk before anything else happens
      } catch {
        // Fall through: still not kept anywhere but memory.
      }
      const millis = Number(entry.name.split('-')[0]);
      if (acceptOtpText(text.trim(), Number.isFinite(millis) ? millis : Date.now())) taken += 1;
    }
  } catch {
    // Never worth failing a drain over.
  }
  return taken;
}

/** Live codes WITHOUT their digits — safe to show or count. */
export function liveCodes(now = Date.now()): HeldCode[] {
  sweep(now);
  return [...held.values()].map(({ code: _code, ...rest }) => rest);
}

/**
 * Hand a code out once — to a feature acting for the user (a future in-app
 * payment) — and forget it.
 */
export function takeCode(id: string, now = Date.now()): string | null {
  sweep(now);
  const entry = held.get(id);
  if (!entry) return null;
  held.delete(id);
  return entry.code;
}

/** Forget every code — on backgrounding, App Lock, sign-out. */
export function clearOtpVault(): void {
  held.clear();
}
