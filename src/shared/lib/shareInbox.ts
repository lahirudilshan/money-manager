/**
 * Photos and files shared into Dayly from other apps.
 *
 * The share extension leaves them on a named pasteboard and opens
 * `dayly://save-file`; this takes them off it. See
 * modules/share-inbox/ios/ShareInboxModule.swift for why a pasteboard.
 *
 * Returns [] in a build made before the module existed, never throws.
 */
import ShareInbox, { type SharedFile } from '../../../modules/share-inbox';

export type { SharedFile };

export function takeSharedFiles(): SharedFile[] {
  try {
    return ShareInbox?.take() ?? [];
  } catch {
    return [];
  }
}

/** True when this build can receive shared files at all. */
export function canReceiveSharedFiles(): boolean {
  return ShareInbox != null;
}

/**
 * "IMG_4821.HEIC" makes a poor title. Camera-style names become
 * "Photo, 17 Nov"; anything a person named is kept.
 */
export function titleForSharedFile(name: string, today: Date = new Date()): string {
  const base = name.replace(/\.[a-z0-9]{1,8}$/i, '').trim();
  if (!base || /^(img|image|photo|dsc|dscn|pxl|screenshot|scan|video|mov|vid)[\s_-]?[\d_-]+$/i.test(base)) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const what = /^(video|mov|vid)/i.test(base) ? 'Video' : /^(scan)/i.test(base) ? 'Scan' : 'Photo';
    return `${what}, ${today.getDate()} ${months[today.getMonth()]}`;
  }
  return base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
}
