/**
 * The text shared into Dayly, held between the intake route and the save
 * sheet.
 *
 * It used to travel as a route parameter, and a real share broke it: Google
 * Maps shares "Galle Fort⏎https://maps.app.goo.gl/…", and a newline inside a
 * route parameter was dropped on the way through `<Redirect>`, so the sheet
 * said "There was no link in what was shared". Holding it here means the
 * route only carries a flag, and the text arrives exactly as shared.
 */

let pending: string | null = null;

export function setPendingShare(text: string): void {
  pending = text;
}

/** The shared text, without clearing it — the sheet may render more than once. */
export function peekPendingShare(): string | null {
  return pending;
}

export function clearPendingShare(): void {
  pending = null;
}

/**
 * The `text` value from a raw `dayly://save-link?text=…` URL, decoded. The
 * share extension encodes everything but letters and digits, so this is the
 * exact text; the router's own param is only a fallback.
 */
export function textFromShareUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = url.match(/[?&]text=([^&#]*)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1].replace(/\+/g, '%20'));
  } catch {
    return null;
  }
}
