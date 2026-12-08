/**
 * What a one-time-password message says: the code, and what it is FOR.
 *
 * The code is a live credential for a few minutes. Dayly reads it so a later
 * feature (paying a bill from the app, confirming a transfer) can use it
 * without the user switching to Messages — and for nothing else. See
 * features/sms/services/otpVault.ts for how it is kept: memory only, short
 * lived, never stored, synced, backed up or logged.
 *
 * Pure: no storage, no store.
 */

import { isOneTimeCode } from './smsClassifier';

export interface OneTimeCode {
  /** The digits. Never written anywhere — see otpVault. */
  code: string;
  /** What it unlocks: a payment, a sign-in, or something unstated. */
  purpose: 'payment' | 'login' | 'other';
  /** "LKR 5,000.00" → 500000, when the message names the payment. */
  amountMinor: number | null;
  /** The shop or service, when named ("at DARAZ"). */
  merchant: string | null;
}

/** Codes are 4–8 digits; prefer the one the wording points at. */
const CODE_NEAR_WORD =
  /\b(?:otp|one[-\s]?time\s+password|verification\s+code|passcode|code|pin)\b[^0-9]{0,30}?\b(\d{4,8})\b/i;
const CODE_BEFORE_WORD = /\b(\d{4,8})\b\s+is\s+(?:your|the)\b/i;
const AMOUNT = /\b(?:LKR|Rs\.?|USD)\s*([\d,]+(?:\.\d{1,2})?)/i;
const MERCHANT = /\b(?:at|to|on)\s+([A-Z][A-Z0-9&.' -]{2,40}?)(?=[.,]|\s+(?:is|on|for|valid|do|please)\b|$)/;

export function readOneTimeCode(text: string): OneTimeCode | null {
  if (!isOneTimeCode(text)) return null;
  const code = text.match(CODE_BEFORE_WORD)?.[1] ?? text.match(CODE_NEAR_WORD)?.[1] ?? null;
  if (!code) return null;

  const amount = text.match(AMOUNT)?.[1];
  const amountMinor = amount ? Math.round(Number(amount.replace(/,/g, '')) * 100) : null;
  const purpose = /\b(?:transaction|payment|purchase|txn|transfer|pay)\b/i.test(text)
    ? 'payment'
    : /\b(?:login|log\s?in|sign[-\s]?in|registration|register)\b/i.test(text)
      ? 'login'
      : 'other';

  return {
    code,
    purpose,
    amountMinor: amountMinor !== null && Number.isFinite(amountMinor) ? amountMinor : null,
    merchant: text.match(MERCHANT)?.[1]?.trim() ?? null,
  };
}

/** "••13" — all a screen ever shows of a code. */
export function maskCode(code: string): string {
  return `••${code.slice(-2)}`;
}
