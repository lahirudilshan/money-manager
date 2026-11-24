import { Directory, File, Paths } from 'expo-file-system';
import { parseImageRef, underDocuments } from './imageRef';

/**
 * Getting a displayable path out of a stored image reference.
 *
 * A reference may name a local file, a Drive id, or both (see `imageRef.ts`).
 * The screens want one thing: a URI to hand to `<Image>`. This resolves that,
 * preferring whatever needs no network.
 *
 * Every photo is kept in both places: on the phone and in Drive. Downloads
 * therefore go under Documents, like the originals — not the cache directory,
 * which iOS empties when space runs low and which then left photos that only
 * showed with a signal. Copies an older build put in the cache are still read
 * until they have been fetched again into Documents.
 */

const CACHE_DIR_NAME = 'drive-attachments';

/**
 * Where a Drive file lands once fetched.
 *
 * The extension matters: a PDF saved as `.jpg` cannot be previewed, because iOS
 * picks the viewer by extension. The downloader sniffs the bytes and passes it.
 */
export function cachedPathFor(
  driveId: string,
  extension: string = 'jpg',
  root: Directory = Paths.document,
): string {
  const dir = new Directory(root, CACHE_DIR_NAME);
  return new File(dir, `${driveId}.${extension}`).uri;
}

/** The cached copy of this Drive file, whichever kind it turned out to be. */
function cachedCopy(driveId: string, extra?: string, roots = [Paths.document, Paths.cache]): string | null {
  // `extra` is the real extension when the caller knows it — a Documents file
  // can be a .docx, which the byte sniff in the downloader cannot tell apart.
  const candidates = extra && extra !== 'jpg' && extra !== 'pdf' ? [extra, 'jpg', 'pdf'] : ['jpg', 'pdf'];
  for (const root of roots) {
    for (const extension of candidates) {
      try {
        const path = cachedPathFor(driveId, extension, root);
        if (new File(path).exists) return path;
      } catch {
        // A cache miss and an unreadable cache are the same thing: fetch again.
      }
    }
  }
  return null;
}

/**
 * The file a stored path means on THIS install: the path itself, or the same
 * file under today's container (see `underDocuments`). Null when neither is
 * there, and the caller falls through to the Drive copy.
 */
export function localFile(localUri: string): string | null {
  try {
    if (new File(localUri).exists) return localUri;
  } catch {
    // Try it under today's container.
  }
  try {
    const moved = underDocuments(localUri, Paths.document.uri);
    if (moved && new File(moved).exists) return moved;
  } catch {
    // Unreadable is the same as absent.
  }
  return null;
}

/** True when this Drive file has already been fetched. */
export function isCached(driveId: string): boolean {
  return cachedCopy(driveId) !== null;
}

/**
 * The URI to render, or null when the photo must be fetched first.
 *
 * Order matters and is not arbitrary:
 *
 *  1. the local original, on the phone that took the photo — always there,
 *     never stale, no network;
 *  2. a cached download, on the other phone;
 *  3. null, meaning "ask Drive" — the caller shows a placeholder meanwhile.
 *
 * Checking the local path's existence rather than trusting it matters after a
 * reinstall: the container path changes, so a stored `file://` can name a file
 * that is no longer there. Without the check the screen would render a broken
 * image instead of falling through to the Drive copy that is still good.
 */
export function resolveImageUri(
  stored: string | null | undefined,
  /** The file's own extension, for attachments that are neither JPG nor PDF. */
  extension?: string,
): string | null {
  const { driveId, localUri } = parseImageRef(stored);

  const here = localUri ? localFile(localUri) : null;
  if (here) return here;

  return driveId ? cachedCopy(driveId, extension) : null;
}

/** Make sure the cache directory exists before writing into it. */
export function ensureCacheDir(): void {
  const dir = new Directory(Paths.document, CACHE_DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true });
}

/** True when the phone has its own lasting copy, not just one iOS may clear. */
export function isKeptLocally(stored: string | null | undefined, extension?: string): boolean {
  const { driveId, localUri } = parseImageRef(stored);
  if (localUri && localFile(localUri)) return true;
  return driveId !== null && cachedCopy(driveId, extension, [Paths.document]) !== null;
}

/**
 * Whether this reference needs fetching before it can be shown.
 *
 * Distinct from "has no photo": a row with a Drive id and no cached copy has a
 * photo that simply is not here yet, and the screen should say so rather than
 * render as empty.
 */
export function needsFetch(stored: string | null | undefined): boolean {
  const { driveId } = parseImageRef(stored);
  if (!driveId) return false;
  return resolveImageUri(stored) === null;
}
