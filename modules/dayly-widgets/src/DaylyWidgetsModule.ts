import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

declare class DaylyWidgetsModule extends NativeModule {
  /** Hand the money widgets their snapshot (JSON) and redraw them. */
  setMoneySnapshot(json: string): void;
  /**
   * Publish the Smart Detect feed (JSON) to the "To review" widget and bring an
   * existing lock-screen card in line with it. Never starts a new card — only
   * the Shortcuts intent may, for a message that just arrived.
   */
  syncDetect(json: string): Promise<void>;
  /** Live Activities are allowed for Dayly (Settings → Dayly → Live Activities). */
  liveActivitiesEnabled(): boolean;
  /** A Smart Detect card is on the lock screen right now. */
  detectCardShowing(): boolean;
}

/** Null in a build made before this module was added. */
export default requireOptionalNativeModule<DaylyWidgetsModule>('DaylyWidgets');
