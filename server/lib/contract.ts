/**
 * The wire contract, as executable schemas.
 *
 * Validation is the privacy boundary, not a formality. The rule that keeps
 * message text, balances and account numbers out of a database every user can
 * read is `.strict()`: an unknown key is a 400, not a silently dropped field.
 * If a future client is modified to send `raw` or `balance`, the request fails
 * loudly instead of quietly polluting the shared catalog.
 */

import { z } from 'zod';

/** Must stay in sync with CategoryHint in src/core/smsCategoryHints.ts. */
export const HINTS = [
  'water',
  'electricity',
  'telecom',
  'groceries',
  'fuel',
  'subscription',
  'loan',
  'transfer',
  'atm',
  'income',
  'bank_charge',
  /*
   * The wider categories the device's message scorer can read.
   *
   * No keyword patterns infer these — `merchantSignals` concludes them from a
   * merchant name ("NAWALOKA HOSPITALS" is unmistakably health) and needs a tag
   * to carry the answer in. Listed here so a client sending one is not rejected
   * as an unknown hint.
   */
  'health',
  'dining',
  'clothing',
  'education',
  'transport',
  'entertainment',
  'household',
  'insurance',
  'pet',
  'vehicle',
] as const;

export type Hint = (typeof HINTS)[number];

/**
 * Coarse amount bands, in home-currency major units.
 *
 * The exact amount never leaves the device: it is a personal detail and, across
 * a few transactions, a fingerprint. A band is enough to separate "a phone bill"
 * from "a new handset on the same merchant", which is all the ranking needs.
 *
 * Bands are wide and few on purpose — the more of them there are, the closer the
 * bucket gets to being the amount itself.
 */
export const AMOUNT_BUCKETS = [
  'under_500',
  '500_2k',
  '2k_10k',
  '10k_50k',
  '50k_200k',
  'over_200k',
] as const;

export type AmountBucket = (typeof AMOUNT_BUCKETS)[number];

/** Place an amount (major units) into its band. */
export function bucketFor(amountMajor: number): AmountBucket {
  const amount = Math.abs(amountMajor);
  if (amount < 500) return 'under_500';
  if (amount < 2_000) return '500_2k';
  if (amount < 10_000) return '2k_10k';
  if (amount < 50_000) return '10k_50k';
  if (amount < 200_000) return '50k_200k';
  return 'over_200k';
}

export const hintSchema = z.enum(HINTS);
export const bucketSchema = z.enum(AMOUNT_BUCKETS);

/**
 * A bank/utility short code such as "DIALOG" or "HNB".
 *
 * This is the SENDER of the alert — a public, institutional identifier. It is
 * never the user's own number, and the pattern rejects anything that looks like
 * a phone number so a client bug cannot turn this field into one.
 */
export const senderSchema = z
  .string()
  .trim()
  .max(24)
  .regex(/^[A-Za-z][A-Za-z0-9 .&-]*$/, 'sender must be an alphanumeric short code')
  .transform((value) => value.toUpperCase());

/** Merchant keys longer than this are junk, not shop names. */
const MAX_MERCHANT = 120;

export const merchantSchema = z.string().trim().min(1).max(MAX_MERCHANT);

/**
 * One contributed observation.
 *
 * `.strict()` is the privacy guarantee — see the module comment. Note what has
 * no field here at all: message text, exact amount, balance, account or card
 * number, reference id, date, and the user's own category names.
 */
export const observationSchema = z
  .object({
    merchant: merchantSchema,
    hint: hintSchema,
    sender: senderSchema.nullable().optional(),
    direction: z.enum(['debit', 'credit']),
    amountBucket: bucketSchema,
  })
  .strict();

export type Observation = z.infer<typeof observationSchema>;

/** Observations per request: generous for a backlog flush, bounded vs abuse. */
export const MAX_OBSERVATIONS = 100;

export const contributeSchema = z
  .object({
    deviceId: z.uuid(),
    observations: z.array(observationSchema).min(1).max(MAX_OBSERVATIONS),
  })
  .strict();

/** Suggestions returned per draft. Three is the cap the UI renders. */
export const MAX_SUGGESTIONS = 3;

export const suggestQuerySchema = z.object({
  merchant: merchantSchema,
  sender: senderSchema.nullable().optional(),
  direction: z.enum(['debit', 'credit']).default('debit'),
  amountBucket: bucketSchema.optional(),
});

/**
 * One of the user's budget lines, as sent for ranking.
 *
 * The board is used to answer one request and discarded — it is never written
 * to any table. It has to be sent because only the user's own line names and
 * planned amounts can say which line a transaction belongs to, and those live
 * on the device.
 */
export const boardLineSchema = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().max(120),
    type: z.enum(['income', 'expense']),
    plannedMinor: z.number().int().nonnegative(),
    groupName: z.string().max(120).default(''),
    /** Last 4 of the card behind this line. Four digits, never a full number. */
    cardLast4: z
      .string()
      .regex(/^\d{4}$/)
      .nullable()
      .optional(),
    isLoan: z.boolean().optional(),
  })
  .strict();

/** Lines per request. A large board still fits; an unbounded array does not. */
const MAX_LINES = 400;

/**
 * The detect request.
 *
 * `.strict()` again, and note the absence: there is no field for the raw
 * message. The device parses locally and sends what it extracted, so the SMS
 * text — with its balances, account numbers and reference ids — never reaches
 * the server. A client that tried to send it gets a 400.
 */
export const detectSchema = z
  .object({
    merchant: z.string().trim().max(200),
    direction: z.enum(['debit', 'credit', 'bill']),
    kind: z.string().max(40).default('other'),
    amountMinor: z.number().int().nonnegative(),
    /** Account fragment for last-4 matching. Digits only, at most 6. */
    account: z
      .string()
      .regex(/^\d{0,6}$/)
      .default(''),
    sender: senderSchema.nullable().optional(),
    lines: z.array(boardLineSchema).max(MAX_LINES).default([]),
  })
  .strict();

/* ------------------------------------------------------------------------- */
/* Message templates                                                         */
/* ------------------------------------------------------------------------- */

/** Must stay in step with TEMPLATE_SLOTS in src/features/sms/logic/smsTemplates.ts. */
export const TEMPLATE_SLOTS = ['amount', 'balance', 'merchant', 'account', 'payee', 'date', 'time', 'n', 'any'] as const;

/** Must stay in step with SmsKind in src/features/sms/logic/smsParser.ts. */
export const TEMPLATE_KINDS = [
  'purchase',
  'atm',
  'transfer_out',
  'transfer_in',
  'loan_payment',
  'utility',
  'reversal',
  'bank_charge',
  'bill_payment',
  'other',
] as const;

/** Must match MAX_SKELETON_LENGTH on the device. */
export const MAX_SKELETON = 800;

const SLOT_TOKEN = /\{([a-z]+)(?:\|([^{}]*))?\}/g;

/**
 * A template skeleton — the PRIVACY BOUNDARY for this table.
 *
 *  - no digit, anywhere: amounts, accounts, dates, reference numbers are all
 *    slots, so a skeleton holding a digit is a client bug leaking one;
 *  - only known slots, with shapes drawn from the shape alphabet;
 *  - an {amount} slot, without which it is not a transaction template.
 */
export const skeletonSchema = z
  .string()
  .min(1)
  .max(MAX_SKELETON)
  .refine((s) => !/\d/.test(s), 'skeleton must contain no digits')
  .refine((s) => s.includes('{amount}'), 'skeleton needs an {amount} slot')
  .refine((s) => {
    for (const match of s.matchAll(SLOT_TOKEN)) {
      if (!(TEMPLATE_SLOTS as readonly string[]).includes(match[1])) return false;
      if (match[2] !== undefined && (match[2].length > 24 || !/^[#A* /:.,\-]+$/.test(match[2]))) return false;
    }
    // A brace outside a well-formed slot is malformed.
    return !/[{}]/.test(s.replace(SLOT_TOKEN, ''));
  }, 'skeleton has an unknown or malformed slot');

export const templateSchema = z
  .object({
    skeleton: skeletonSchema,
    direction: z.enum(['debit', 'credit', 'bill']),
    kind: z.enum(TEMPLATE_KINDS),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
  })
  .strict();

export type TemplateInput = z.infer<typeof templateSchema>;

/** Templates per request — a device rarely has more than a handful. */
export const MAX_TEMPLATES = 20;

export const contributeTemplatesSchema = z
  .object({
    deviceId: z.uuid(),
    templates: z.array(templateSchema).min(1).max(MAX_TEMPLATES),
  })
  .strict();

/* ------------------------------------------------------------------------- */
/* Budget styles — which kinds of spending people track without a budget      */
/* ------------------------------------------------------------------------- */

/**
 * One device's answer for one KIND of spending. Only the fixed hint bucket
 * travels — never the category's name, its amounts or its lines.
 */
export const budgetStyleVoteSchema = z
  .object({
    hint: hintSchema,
    trackOnly: z.boolean(),
  })
  .strict();

export const contributeBudgetStylesSchema = z
  .object({
    deviceId: z.uuid(),
    votes: z.array(budgetStyleVoteSchema).min(1).max(HINTS.length),
  })
  .strict();
