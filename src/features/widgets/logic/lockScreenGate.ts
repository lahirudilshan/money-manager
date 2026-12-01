/**
 * "Will the Smart Detect card be on the lock screen?" — asked by the SMS
 * drain to skip its own "N transactions to review" notification.
 *
 * Kept free of native imports so the store (and every test that loads it)
 * does not pull in the DaylyWidgets module. widgetSync installs the real
 * check when it starts; until then, and in tests, the answer is no.
 */
let check: () => boolean = () => false;

export function setLockScreenGate(next: () => boolean): void {
  check = next;
}

export function lockScreenCardWillShow(): boolean {
  try {
    return check();
  } catch {
    return false;
  }
}
