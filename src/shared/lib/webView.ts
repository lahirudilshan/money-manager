import { TurboModuleRegistry } from 'react-native';

/**
 * react-native-webview, or null where this runtime has no native half.
 *
 * Its wrapper calls `getEnforcing` the moment it is imported, and the router
 * imports every screen at launch: one top-level import was a red screen over
 * the whole app, on a binary built before it or a runtime still reloading. So
 * it is never imported at the top of a file. Probe, then require.
 */
export function loadWebView(): typeof import('react-native-webview').WebView | null {
  if (!hasWebView()) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('react-native-webview') as typeof import('react-native-webview')).WebView;
}

export function hasWebView(): boolean {
  try {
    return TurboModuleRegistry.get('RNCWebViewModule') != null;
  } catch {
    return false;
  }
}
