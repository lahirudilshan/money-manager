/**
 * What a logged payment's bank SMS says — read back from the payment's note.
 *
 * Confirming a Smart Detect draft stores the whole message as the payment's
 * note (a fuel payment prefixes "Vehicle: …"), and keeps it even after the SMS
 * inbox is pruned. So the message, and the merchant the bank named, can be
 * recovered from the note alone, with the same parser that read it first.
 */

import { parseSms } from '~/features/sms/logic/smsParser';

export interface TransactionSms {
  /** The bank's message, as received. */
  raw: string;
  /** Who the bank says was paid (or paid you); empty when it names no one. */
  merchant: string;
}

const cache = new Map<string, TransactionSms | null>();

/** The SMS inside a payment's note, or null when the note is not one. */
export function smsFromNote(note: string | null | undefined): TransactionSms | null {
  const text = note?.trim();
  if (!text) return null;
  const hit = cache.get(text);
  if (hit !== undefined) return hit;

  // A "Vehicle: …" (or similar) first line sits above the message itself.
  // Checked first, so the SMS shown is the bank's text alone.
  const rest = text.split('\n').slice(1).join('\n').trim();
  const candidates = [rest, text].filter(Boolean);
  let result: TransactionSms | null = null;
  for (const candidate of candidates) {
    const parsed = parseSms(candidate);
    if (parsed && parsed.amountMinor > 0) {
      result = { raw: candidate, merchant: parsed.merchant.trim() };
      break;
    }
  }
  if (cache.size > 2000) cache.clear();
  cache.set(text, result);
  return result;
}

/**
 * The merchant worth showing beside a row's name: only when the bank named one
 * and the row does not already say it (a renamed payment — "Jaudio speakers" —
 * still shows the shop the bank saw).
 */
export function merchantToShow(label: string, sms: TransactionSms | null): string | null {
  const merchant = sms?.merchant;
  if (!merchant) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (norm(label).includes(norm(merchant)) || norm(merchant).includes(norm(label))) return null;
  return merchant;
}
