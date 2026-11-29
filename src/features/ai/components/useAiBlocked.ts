import { useEffect, useState } from 'react';
import { aiFillBlocked, aiReady } from '~/features/ai/services/aiFill';

/**
 * Why AI cannot run, for a screen to show — rechecked once the keychain has
 * been read, so a screen opened straight after launch does not keep saying AI
 * is not set up when it is.
 */
export function useAiBlocked(): string | null {
  const [blocked, setBlocked] = useState(aiFillBlocked);
  useEffect(() => {
    let live = true;
    void aiReady().then((next) => {
      if (live) setBlocked(next);
    });
    return () => {
      live = false;
    };
  }, []);
  return blocked;
}
