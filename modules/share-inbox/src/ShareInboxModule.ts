import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

export interface SharedFile {
  /** A copy in the app's cache — persist it before relying on it. */
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

declare class ShareInboxModule extends NativeModule {
  /** How many files are waiting, without taking them. */
  pendingCount(): number;
  /** Copy every waiting file into the cache and clear the pasteboard. */
  take(): SharedFile[];
}

/** Null in a build made before this module was added. */
export default requireOptionalNativeModule<ShareInboxModule>('ShareInbox');
