import { shortWhen } from '~/shared/lib/dates';
import { formatMoney } from '~/shared/lib/money';
import { accountFragmentOf } from '~/features/sms/logic/accountMasks';
import { draftHintMeta, draftKindLabel } from '~/features/sms/logic/draftLabels';
import { accountLabelFor, statedForeign, type SmsDraft } from '~/features/sms/logic/smsReconcile';
import type { Card } from '~/db/schema';

/**
 * Smart Detect drafts as the lock screen and the "To review" widget draw them.
 *
 * The native side (plugins/ios/ReminderWidgets/DaylyDetectShared.swift →
 * `DetectCard` / `DetectFeed`) only lays these out; every word and figure is
 * decided here, from the same helpers as the dashboard's SmsDraftCard, so the
 * card on the lock screen says exactly what the one in the app says.
 */

/** Mirrors `DetectCard` in DaylyDetectShared.swift — keep the keys in step. */
export interface DetectCard {
  id: string;
  title: string;
  amount: string;
  credit: boolean;
  target: string;
  exact: boolean;
  detail: string;
  symbol: string;
  canLog: boolean;
  createdAt: number;
}

/** Mirrors `DetectFeed` in DaylyDetectShared.swift. */
export interface DetectFeed {
  updatedAt: number;
  lockScreen: boolean;
  cards: DetectCard[];
  total: number;
}

/** How many cards travel; the Live Activity payload is capped at 4 KB. */
export const FEED_CARDS = 5;

/** Ionicon (the app's) → SF Symbol (the widget's), for the icon tile. */
const SYMBOLS: Record<string, string> = {
  'water-outline': 'drop',
  'flash-outline': 'bolt',
  'call-outline': 'phone',
  'cart-outline': 'cart',
  'car-outline': 'fuelpump',
  'repeat-outline': 'repeat',
  'trending-down-outline': 'chart.line.downtrend.xyaxis',
  'trending-up-outline': 'chart.line.uptrend.xyaxis',
  'swap-horizontal-outline': 'arrow.left.arrow.right',
  'cash-outline': 'banknote',
  'arrow-down-circle-outline': 'arrow.down.circle',
  'receipt-outline': 'doc.text',
  'medkit-outline': 'cross.case',
  'restaurant-outline': 'fork.knife',
  'shirt-outline': 'tshirt',
  'school-outline': 'graduationcap',
  'bus-outline': 'bus',
  'film-outline': 'film',
  'home-outline': 'house',
  'shield-checkmark-outline': 'checkmark.shield',
  'paw-outline': 'pawprint',
};

export function symbolFor(icon: string | undefined, credit: boolean): string {
  if (icon && SYMBOLS[icon]) return SYMBOLS[icon];
  return credit ? 'arrow.down.left' : 'text.bubble';
}

export interface DetectCardContext {
  cards: readonly Card[];
  /** subcategory id → its name. */
  lineName: (subcategoryId: string) => string | undefined;
  homeCurrency: string;
  /** The plan includes Smart Detect (logging is the paid capability). */
  smartDetect: boolean;
  /** Whether a hint alone can file the draft — `draftCanCreateLine`. */
  canCreateLine?: (draft: SmsDraft) => boolean;
  today?: Date;
}

export function toDetectCard(draft: SmsDraft, ctx: DetectCardContext): DetectCard {
  const { parsed } = draft;
  const credit = parsed.direction === 'credit';
  const hint = draftHintMeta(draft);
  const foreign = statedForeign(draft, ctx.homeCurrency);
  const amount = `${credit ? '+' : ''}${
    foreign
      ? formatMoney(foreign.amountMinor, { currency: foreign.currency, showDecimals: true })
      : formatMoney(draft.amountMinor, { showDecimals: true })
  }`;
  const billName = draft.subcategoryId ? ctx.lineName(draft.subcategoryId) : undefined;
  const account = accountLabelFor(accountFragmentOf(parsed), ctx.cards);
  const when = shortWhen(parsed.date, parsed.time, ctx.today);
  const title = parsed.merchant
    ? parsed.detail
      ? `${parsed.merchant} — ${parsed.detail}`
      : parsed.merchant
    : draftKindLabel(parsed.kind, credit);

  return {
    id: draft.id,
    title,
    amount,
    credit,
    target: billName ?? hint?.label ?? '',
    exact: draft.confidence === 'exact',
    detail: [account, when].filter(Boolean).join(' · '),
    symbol: symbolFor(hint?.icon, credit),
    // The same rule as the dashboard's "Yes, log this": a bill, or a hint
    // that names a category to file it under.
    canLog:
      ctx.smartDetect &&
      (Boolean(draft.subcategoryId) ||
        (Boolean(draft.hint) && (ctx.canCreateLine?.(draft) ?? true))),
    createdAt: draft.createdAt,
  };
}

/**
 * The feed: drafts still waiting, newest first.
 *
 * Left out: drafts the user sent away with "Later" (they stay in the app).
 */
export function buildDetectFeed(
  drafts: readonly SmsDraft[],
  ctx: DetectCardContext & { later: ReadonlySet<string>; lockScreen: boolean; now: number },
): DetectFeed {
  const waiting = drafts
    .filter((d) => !ctx.later.has(d.id))
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt);
  return {
    updatedAt: ctx.now,
    lockScreen: ctx.lockScreen,
    cards: waiting.slice(0, FEED_CARDS).map((d) => toDetectCard(d, ctx)),
    total: waiting.length,
  };
}
