import { settingsRepo } from '~/db/repositories';
import {
  encodeAcceptance,
  hasEverAccepted,
  readAcceptance,
  TERMS_SETTING,
  TERMS_VERSION,
} from '~/features/terms/logic/terms';

/**
 * Agreed once, on this phone. A later TERMS_VERSION does not ask again — the
 * screen showed on every release that raised it, which was the complaint.
 */
export function hasAcceptedTerms(): boolean {
  return hasEverAccepted(settingsRepo.get(TERMS_SETTING));
}

export function acceptTerms(now = new Date()): void {
  settingsRepo.set(TERMS_SETTING, encodeAcceptance(TERMS_VERSION, now));
}

export function termsAcceptedAt(): Date | null {
  return readAcceptance(settingsRepo.get(TERMS_SETTING))?.at ?? null;
}
