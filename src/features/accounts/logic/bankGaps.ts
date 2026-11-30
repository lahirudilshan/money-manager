/**
 * The books against the bank, for ONE account leg — gaps and what explains them.
 *
 * Composes the pieces: the ledger's recorded movements, the bank balances its
 * alerts stated (`balance_checkpoints` with source 'sms'), and every stored
 * message for the leg. Pure; the caller supplies the message rows.
 */

import { matchAccountLeg, accountFragmentOf, type OwnedAccount } from '~/features/sms/logic/accountMasks';
import type { ParsedSms } from '~/features/sms/logic/smsParser';
import { alertMoment } from './balanceCheckpoints';
import { UNRECORDED_PER_BANK, foreignLegId, type AccountLedger } from './accountLedger';
import { explainGaps, reconcileWithBank, type GapExplanation, type StoredMessage } from './bankReconcile';

export interface BankGapsResult {
  explained: GapExplanation[];
  /** bank − books across every gap: how far the records drifted. */
  totalGapMinor: number;
  /** How many bank balances the comparison had to work with. */
  checkpointCount: number;
}

export function bankGapsFor(options: {
  /** The leg id: a card id, or `foreignLegId(cardId)`. */
  legId: string;
  ledger: AccountLedger | undefined;
  checkpoints: readonly { cardId: string; leg?: string | null; source: string; balanceMinor: number; at: Date; note?: string | null }[];
  accounts: readonly OwnedAccount[];
  messages: readonly { fingerprint: string; raw: string; status: string }[];
  parse: (raw: string) => ParsedSms | null;
}): BankGapsResult {
  const legOf = (cardId: string, leg: string | null | undefined) => (leg === 'foreign' ? foreignLegId(cardId) : cardId);
  const balances = options.checkpoints
    .filter((cp) => cp.source === 'sms' && legOf(cp.cardId, cp.leg) === options.legId)
    .map((cp) => ({ balanceMinor: cp.balanceMinor, at: cp.at, note: cp.note ?? null }));
  if (!options.ledger || balances.length < 2) return { explained: [], totalGapMinor: 0, checkpointCount: balances.length };

  // The records alone: a matched account's corrections would close every gap.
  const reconciliation = reconcileWithBank(
    options.ledger.movements.filter((m) => !(m.kind === 'adjustment' && m.label === UNRECORDED_PER_BANK)),
    balances,
  );

  const stored: StoredMessage[] = [];
  /** The same card's foreign-leg debits not recorded — conversions, see GapExplanation. */
  const conversions: StoredMessage[] = [];
  const seen = new Set<string>();
  for (const message of options.messages) {
    if (seen.has(message.fingerprint)) continue;
    seen.add(message.fingerprint);
    const parsed = options.parse(message.raw);
    if (!parsed || parsed.amountMinor <= 0) continue;
    const match = matchAccountLeg(options.accounts, accountFragmentOf(parsed));
    if (!match) continue;
    const at = alertMoment(parsed.date, parsed.time);
    if (!at) continue;
    if (
      match.leg === 'foreign' &&
      foreignLegId(match.account.id) !== options.legId &&
      match.account.id === options.legId &&
      parsed.direction === 'debit' &&
      message.status !== 'confirmed'
    ) {
      conversions.push({
        fingerprint: message.fingerprint,
        raw: message.raw,
        status: message.status,
        at,
        amountMinor: -parsed.amountMinor,
        label: `${parsed.currency ?? 'Foreign'} ${(parsed.amountMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} converted`,
      });
      continue;
    }
    if (legOf(match.account.id, match.leg === 'foreign' ? 'foreign' : null) !== options.legId) continue;
    stored.push({
      fingerprint: message.fingerprint,
      raw: message.raw,
      status: message.status,
      at,
      amountMinor: parsed.direction === 'credit' ? parsed.amountMinor : -parsed.amountMinor,
      label: parsed.merchant || parsed.kind,
    });
  }

  const explained = explainGaps(reconciliation.gaps, stored).map((entry) => {
    if (entry.messages.length > 0 || entry.gap.gapMinor <= 0) return entry;
    // Inside the window, and the LATEST one: a window can span a month on an
    // account that rarely texts, and the conversion it holds is the newest.
    const conversion = conversions
      .filter((m) => m.at.getTime() > entry.gap.from.getTime() && m.at.getTime() <= entry.gap.to.getTime())
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    return conversion ? { ...entry, conversion } : entry;
  });

  return {
    explained,
    totalGapMinor: reconciliation.totalGapMinor,
    checkpointCount: balances.length,
  };
}
