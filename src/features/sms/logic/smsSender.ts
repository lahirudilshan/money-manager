/**
 * Who sent a message, as the "Send Message to Dayly" action passes it.
 *
 * The Message automation's Sender is a bank's alphanumeric ID or short code
 * ("COMBANK", "HNB ALERTS", "8888"), or, for a person, a phone number or
 * contact name. The native side already turns a person into the literal
 * `'person'` so a phone number never reaches the queue. This file normalises
 * again anyway, because the queue is just a file and a value is only trusted
 * once it has been checked here.
 *
 * What the sender is used for:
 *   - the bank of a message whose text never names it, so "add this account"
 *     starts with the right bank and the review screen can show who sent it;
 *   - the shared catalog's `sender` field (a public short code only);
 *   - nothing else: the parser still reads the text alone, so a message with
 *     no sender (pasted, or from an older automation) behaves exactly as before.
 */

import { guessBankId } from '~/shared/data/banks';

/** The stored marker for "a person sent this", never their number. */
export const PERSON_SENDER = 'person';

/** At most this long: SMS sender IDs are 11 characters; 24 matches the server. */
const MAX_SENDER_LENGTH = 24;

/**
 * A sender fit to store: a trimmed short code, `'person'`, or null when none
 * was given. A phone number or email becomes `'person'`.
 */
export function normalizeSender(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!value) return null;
  if (value === PERSON_SENDER) return PERSON_SENDER;
  const digits = value.replace(/\D/g, '').length;
  const letters = /[A-Za-z]/.test(value);
  if (!letters && digits >= 7) return PERSON_SENDER;
  if (value.includes('@')) return PERSON_SENDER;
  if (value.length > MAX_SENDER_LENGTH) return PERSON_SENDER;
  return value;
}

/** Whether the sender is an institution: a short code, not a person or nothing. */
export function isInstitutionSender(sender: string | null | undefined): sender is string {
  return !!sender && sender !== PERSON_SENDER;
}

/**
 * Sender IDs that do not spell the bank's name, by prefix of the ID with
 * spaces and punctuation removed. `guessBankId` covers the ones that do
 * ("HNB ALERTS", "SAMPATH", "Seylan").
 */
const SENDER_PREFIXES: readonly [prefix: string, bankId: string][] = [
  ['COMBANK', 'commercial'],
  ['COMMERCIAL', 'commercial'],
  ['CBC', 'commercial'],
  ['PEOPLESB', 'peoples'],
  ['PEOPLES', 'peoples'],
  ['PBANK', 'peoples'],
  ['NTB', 'nations-trust'],
  ['NATIONSTR', 'nations-trust'],
  ['PABC', 'pan-asia'],
  ['PANASIA', 'pan-asia'],
  ['UNIONB', 'union'],
  ['UBC', 'union'],
  ['STANCHART', 'standard-chartered'],
  ['SCB', 'standard-chartered'],
  ['AMANA', 'amana'],
  ['SAMPATH', 'sampath'],
  ['SEYLAN', 'seylan'],
  ['CARGILLS', 'cargills'],
  ['HNB', 'hnb'],
  ['BOC', 'boc'],
  ['NDB', 'ndb'],
  ['NSB', 'nsb'],
  ['DFCC', 'dfcc'],
  ['HSBC', 'hsbc'],
];

/** The bank (BankBrand id) a sender ID belongs to, or null. */
export function bankIdFromSender(sender: string | null | undefined): string | null {
  if (!isInstitutionSender(sender)) return null;
  const key = sender.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const hit = SENDER_PREFIXES.find(([prefix]) => key.startsWith(prefix));
  return hit?.[1] ?? guessBankId(sender);
}

/**
 * The sender as the shared catalog accepts it (server `senderSchema`): a
 * short code starting with a letter. A numeric short code or a person is null,
 * so one odd sender can never get a whole upload rejected.
 */
export function shareableSender(sender: string | null | undefined): string | null {
  if (!isInstitutionSender(sender)) return null;
  return /^[A-Za-z][A-Za-z0-9 .&-]*$/.test(sender) && sender.length <= MAX_SENDER_LENGTH ? sender : null;
}

/** What to show for a sender: the short code, "a person", or null. */
export function senderLabel(sender: string | null | undefined): string | null {
  if (!sender) return null;
  return sender === PERSON_SENDER ? 'a person' : sender;
}

/**
 * One queue file's contents. `.txt` is the bare message (no sender given);
 * `.json` is `{"text","sender"}`. Null when there is nothing to read.
 */
export function parseQueueFile(name: string, body: string): { text: string; sender: string | null } | null {
  if (name.endsWith('.json')) {
    try {
      const data = JSON.parse(body) as { text?: unknown; sender?: unknown };
      const text = typeof data.text === 'string' ? data.text.trim() : '';
      if (!text) return null;
      return { text, sender: normalizeSender(typeof data.sender === 'string' ? data.sender : null) };
    } catch {
      return null;
    }
  }
  const text = body.trim();
  return text ? { text, sender: null } : null;
}
