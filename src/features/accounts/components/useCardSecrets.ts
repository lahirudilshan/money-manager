import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Card } from '~/db/schema';
import { confirmWithBiometrics } from '~/shared/lib/biometrics';
import { openCardField } from '~/shared/lib/crypto/secretField';
import { allowScreenCapture, preventScreenCapture } from '~/shared/lib/screenPrivacy';

export interface CardSecrets {
  cardNumber: string | null;
  cvv: string | null;
  expiry: string | null;
}

/** How long revealed details stay on screen before hiding themselves. */
const REVEAL_MS = 60_000;

/** Decrypt a card's sealed fields. Only call after the user has authenticated. */
export function openCardSecrets(card: Pick<Card, 'cardNumber' | 'cvv' | 'expiry'>): CardSecrets {
  return {
    cardNumber: openCardField('cardNumber', card.cardNumber),
    cvv: openCardField('cvv', card.cvv),
    expiry: openCardField('expiry', card.expiry),
  };
}

/**
 * Card number / CVV / expiry, decrypted only on demand.
 *
 * `reveal()` asks for Face ID (or the device passcode) first, then holds the
 * plaintext in component state — never in the store — and drops it again after
 * {@link REVEAL_MS}, when the app leaves the foreground (so the app-switcher
 * snapshot shows nothing), or when the screen unmounts.
 */
export function useCardSecrets(card: Pick<Card, 'id' | 'cardNumber' | 'cvv' | 'expiry'> | undefined) {
  const [secrets, setSecrets] = useState<CardSecrets | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setSecrets(null);
  }, []);

  const reveal = useCallback(async (): Promise<CardSecrets | null> => {
    if (!card) return null;
    const ok = await confirmWithBiometrics('Show card details');
    if (!ok) return null;
    const opened = openCardSecrets(card);
    setSecrets(opened);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(hide, REVEAL_MS);
    return opened;
  }, [card, hide]);

  const toggle = useCallback(() => {
    if (secrets) hide();
    else void reveal();
  }, [secrets, hide, reveal]);

  // Revealed digits never reach a screen recording or AirPlay mirror.
  useEffect(() => {
    if (!secrets) return;
    const key = `card-secrets-${card?.id ?? ''}`;
    preventScreenCapture(key);
    return () => allowScreenCapture(key);
  }, [secrets, card?.id]);

  // A different card, or an edit that re-sealed this one: forget what was shown.
  useEffect(hide, [card?.id, card?.cardNumber, card?.cvv, card?.expiry, hide]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') hide();
    });
    return () => {
      sub.remove();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [hide]);

  return { secrets, revealed: secrets !== null, reveal, hide, toggle };
}
