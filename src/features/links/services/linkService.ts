/**
 * Links add-on: the device side — looking previews up over the network and
 * keeping each preview picture on the phone.
 *
 * ## The picture cache
 *
 * Instagram and TikTok picture links are signed and expire within days, so a
 * board of saved reels would turn into grey tiles by the trip. Each picture is
 * therefore downloaded once, to `Documents/link-thumbs/<link id>.jpg`. The path
 * is derived from the id rather than stored, so nothing phone-specific is
 * written to the row (it syncs), and a restored or second phone simply fetches
 * its own copy from `image_url`, or looks the page up again if that expired.
 */

import { Directory, File, Paths } from 'expo-file-system';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import type { NewSavedLink, SavedLink } from '~/db/schema';
import { linkTagsText } from '../logic/linkTags';
import { fetchLinkPreview, type FetchLike, type LinkPreview } from '../logic/linkPreview';
import { fallbackTitle } from '../logic/linkUrl';
import { shortTitle } from '../logic/shortTitle';

const THUMBS_DIR = 'link-thumbs';
/** Re-look-up a page whose picture is gone at most this often. */
const RETRY_MS = 6 * 60 * 60 * 1000;
/** A preview picture bigger than this is not a thumbnail; it is not kept. */
const MAX_THUMB_BYTES = 5 * 1024 * 1024;

const netFetch: FetchLike = (url, init) => fetch(url, init as RequestInit);

function thumbsDir(): Directory {
  const dir = new Directory(Paths.document, THUMBS_DIR);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

function thumbFile(id: string): File {
  return new File(thumbsDir(), `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.jpg`);
}

/** The cached picture for a link, if this phone has it. Cheap; safe in render. */
export function thumbUri(id: string): string | null {
  try {
    const file = thumbFile(id);
    return file.exists && (file.size ?? 0) > 0 ? file.uri : null;
  } catch {
    return null;
  }
}

export function deleteThumb(id: string): void {
  try {
    const file = thumbFile(id);
    if (file.exists) file.delete();
  } catch {
    // A leaked thumbnail is a few KB; never fail a delete over it.
  }
}

/** Download a picture into the cache. Returns its uri, or null. */
export async function cacheThumb(id: string, imageUrl: string | null): Promise<string | null> {
  if (!imageUrl || !imageUrl.startsWith('https://')) return null;
  try {
    const file = thumbFile(id);
    if (file.exists) file.delete();
    const saved = await File.downloadFileAsync(imageUrl, file);
    const size = saved.exists ? (saved.size ?? 0) : 0;
    if (size === 0 || size > MAX_THUMB_BYTES) {
      if (saved.exists) saved.delete();
      return null;
    }
    return saved.uri;
  } catch {
    return null;
  }
}

/** Look a link up. Never throws. */
export function lookUp(url: string): Promise<LinkPreview> {
  return fetchLinkPreview(url, netFetch);
}

/**
 * Fill a saved link from its page, without overwriting anything the user
 * typed: the title is replaced only while it is still the automatic one.
 */
export async function refreshPreview(link: SavedLink): Promise<SavedLink | undefined> {
  const preview = await lookUp(link.url);
  const automaticTitle = !link.title.trim() || link.title === fallbackTitle(link.url);
  const patch: Partial<NewSavedLink> & { title?: string } = {
    previewAt: new Date(),
    platform: preview.platform,
    imageUrl: preview.imageUrl ?? link.imageUrl,
    siteName: preview.siteName ?? link.siteName,
    author: preview.author ?? link.author,
    description: link.description ?? preview.description ?? (automaticTitle ? preview.title : null),
    ...(automaticTitle && preview.title ? { title: shortTitle(preview.title) } : {}),
  };
  // Links saved before tags existed (tags null) are tagged now that the page
  // has spoken. Tags the user has seen — even an empty list — are left alone.
  if (link.tags == null) {
    const board = link.boardId ? linkBoardRepo.byId(link.boardId) : undefined;
    patch.tags = linkTagsText({
      title: patch.title ?? link.title,
      description: patch.description,
      url: link.url,
      siteName: patch.siteName,
      boardKind: board?.kind,
      boardName: board?.name,
    });
  }
  const updated = savedLinkRepo.update(link.id, patch);
  await cacheThumb(link.id, patch.imageUrl ?? null);
  return updated;
}

let running = false;

/**
 * Background pass: give every link without a picture on this phone one, a
 * few at a time. Called when a board opens. Returns how many changed.
 */
export async function fillMissingPreviews(links: readonly SavedLink[], onProgress?: () => void): Promise<number> {
  if (running) return 0;
  running = true;
  let changed = 0;
  try {
    const now = Date.now();
    const todo = links.filter((l) => !thumbUri(l.id));
    for (const link of todo.slice(0, 24)) {
      // First the stored picture link — cheap, usually still good.
      if (link.imageUrl && (await cacheThumb(link.id, link.imageUrl))) {
        changed += 1;
        onProgress?.();
        continue;
      }
      // Then the page itself, unless it was tried recently.
      if (link.previewAt && now - link.previewAt.getTime() < RETRY_MS) continue;
      await refreshPreview(link);
      changed += 1;
      onProgress?.();
    }
  } finally {
    running = false;
  }
  return changed;
}
