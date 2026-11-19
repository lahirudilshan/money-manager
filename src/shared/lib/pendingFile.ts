/**
 * A shared file on its way to the health record form — handed over in memory,
 * once.
 *
 * It must NOT travel as a route parameter: routes are reachable from any app
 * or web page through the `dayly://` scheme, and a `?file=` param would let
 * one attach any file inside the app (the database, say) to a record that the
 * Drive pass then uploads. Only the share chooser, after copying the shared
 * file into app storage itself, can put a reference here.
 */

let pending: { stored: string; title: string } | null = null;

export function setPendingHealthFile(stored: string, title: string): void {
  pending = { stored, title };
}

/** The waiting file, cleared as it is taken — a second read gets nothing. */
export function takePendingHealthFile(): { stored: string; title: string } | null {
  const next = pending;
  pending = null;
  return next;
}
