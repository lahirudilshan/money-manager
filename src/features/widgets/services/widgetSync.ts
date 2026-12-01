import { Directory, File, Paths } from 'expo-file-system';
import DaylyWidgets from '../../../../modules/dayly-widgets';
import { settingsRepo, SETTINGS_KEYS } from '~/db/repositories/settings';
import { canUse } from '~/features/budget/logic/plans';
import { formatPeriod, periodKey, planHealth } from '~/features/budget/logic/planning';
import { HEALTH_VISUALS } from '~/shared/theme';
import {
  selectBoardTotals,
  selectCardViews,
  selectCategoryViews,
  selectRatios,
  selectReminders,
  selectTotalIncome,
} from '~/store/selectors';
import { useAppStore, type AppState } from '~/store/useAppStore';
import { buildDetectFeed, type DetectFeed } from '~/features/widgets/logic/detectCards';
import { buildMoneySnapshot } from '~/features/widgets/logic/moneySnapshot';
import { onForeground } from '~/shared/lib/network';
import { setLockScreenGate } from '~/features/widgets/logic/lockScreenGate';

/**
 * Keeps the widgets and the Smart Detect lock-screen card in step with the app.
 *
 *   - Smart Detect feed: published the moment the draft queue changes, to
 *     Documents/.smart-detect/feed.json (read by the Shortcuts intent, which
 *     shows a new card) and to the "To review" widget / an existing card
 *     through the DaylyWidgets module.
 *   - Money snapshot: a second after the board settles, for This month,
 *     Coming up and Accounts — and only while the CURRENT month is on screen,
 *     since a widget is about today, not the month being browsed.
 */

/** Shared with `DaylyWidgetBridge.detectFolder` in DaylyDetectShared.swift. */
export const DETECT_DIR = '.smart-detect';
const FEED_FILE = 'feed.json';
const LATER_FILE = 'later.json';

export function detectDir(): Directory {
  return new Directory(Paths.document, DETECT_DIR);
}

function writeJson(name: string, value: unknown): void {
  const dir = detectDir();
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, name);
  if (!file.exists) file.create();
  file.write(JSON.stringify(value));
}

// --- "Later": off the lock screen, still in the app --------------------------

let laterIds: Set<string> | null = null;

function later(): Set<string> {
  if (laterIds) return laterIds;
  try {
    const file = new File(detectDir(), LATER_FILE);
    laterIds = new Set(file.exists ? (JSON.parse(file.textSync()) as string[]) : []);
  } catch {
    laterIds = new Set();
  }
  return laterIds;
}

export function markLater(draftId: string): void {
  const ids = later();
  ids.add(draftId);
  try {
    writeJson(LATER_FILE, [...ids]);
  } catch {
    // Best effort: worst case the card comes back once.
  }
}

// --- Lock-screen switch ------------------------------------------------------

export function lockScreenDetectOn(): boolean {
  try {
    return settingsRepo.get(SETTINGS_KEYS.lockScreenDetect) !== 'false';
  } catch {
    return true;
  }
}

export function setLockScreenDetect(on: boolean): void {
  settingsRepo.set(SETTINGS_KEYS.lockScreenDetect, on ? 'true' : 'false');
  publishDetect(useAppStore.getState());
}

/** The card can actually appear: switch on, and iOS allows Live Activities. */
export function lockScreenCardAvailable(): boolean {
  return lockScreenDetectOn() && Boolean(DaylyWidgets?.liveActivitiesEnabled());
}

// --- Publishing --------------------------------------------------------------

export function detectFeedFor(state: AppState, now = Date.now()): DetectFeed {
  const names = new Map(state.subcategories.map((s) => [s.id, s.name]));
  // Prune "Later" ids whose drafts are gone, so the file cannot grow forever.
  const ids = later();
  const live = new Set(state.smsDrafts.map((d) => d.id));
  for (const id of [...ids]) if (!live.has(id)) ids.delete(id);

  return buildDetectFeed(state.smsDrafts, {
    cards: state.cards,
    lineName: (id) => names.get(id),
    homeCurrency: state.currency,
    smartDetect: canUse(state.plan, 'smartDetect'),
    later: ids,
    lockScreen: lockScreenDetectOn(),
    now,
  });
}

export function publishDetect(state: AppState): void {
  try {
    const feed = detectFeedFor(state);
    writeJson(FEED_FILE, feed);
    void DaylyWidgets?.syncDetect(JSON.stringify(feed));
  } catch (error) {
    console.warn('Smart Detect feed not published:', error);
  }
}

export function publishMoney(state: AppState): void {
  if (!DaylyWidgets) return;
  const now = new Date();
  if (state.period !== periodKey(now)) return;
  try {
    const ratios = selectRatios(state);
    const income = selectTotalIncome(state);
    const health = planHealth({ incomeMinor: income, freePct: ratios.freePct, disposableMinor: ratios.disposableMinor });
    const snapshot = buildMoneySnapshot({
      now: now.getTime(),
      monthLabel: formatPeriod(state.period),
      health,
      healthLabel: HEALTH_VISUALS[health].label,
      disposableMinor: ratios.disposableMinor,
      incomeMinor: income,
      totals: selectBoardTotals(state),
      views: selectCategoryViews(state),
      reminders: selectReminders(state, now),
      cardViews: selectCardViews(state),
      homeCurrency: state.currency,
      reviewCount: state.smsDrafts.length,
    });
    DaylyWidgets.setMoneySnapshot(JSON.stringify(snapshot));
  } catch (error) {
    console.warn('Widget snapshot not published:', error);
  }
}

let started = false;

/** Start following the store. Idempotent; lives as long as the app. */
export function startWidgetSync(): void {
  if (started || !DaylyWidgets) return;
  started = true;
  setLockScreenGate(lockScreenCardAvailable);

  let moneyTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleMoney = () => {
    if (moneyTimer) clearTimeout(moneyTimer);
    moneyTimer = setTimeout(() => {
      moneyTimer = null;
      publishMoney(useAppStore.getState());
    }, 1000);
  };

  const initial = useAppStore.getState();
  publishDetect(initial);
  publishMoney(initial);

  /*
   * Lock-screen / widget button presses. The app is woken to run the button,
   * so a short poll applies a press within moments; `require` rather than an
   * import because lockScreenActions imports this module.
   */
  const applyPresses = () => {
    const { applyLockScreenActions } = require('./lockScreenActions') as typeof import('./lockScreenActions');
    applyLockScreenActions(useAppStore.getState);
  };
  applyPresses();
  setInterval(applyPresses, 2000);
  onForeground(() => {
    applyPresses();
    // Dates like "Tomorrow" move on while the app sleeps.
    scheduleMoney();
  });

  useAppStore.subscribe((state, previous) => {
    // Immediately: the Shortcuts intent is waiting on this file.
    if (state.smsDrafts !== previous.smsDrafts || state.plan !== previous.plan) publishDetect(state);
    if (
      state.states !== previous.states ||
      state.transactionTotals !== previous.transactionTotals ||
      state.subcategories !== previous.subcategories ||
      state.categories !== previous.categories ||
      state.cards !== previous.cards ||
      state.smsDrafts !== previous.smsDrafts ||
      state.period !== previous.period
    ) {
      scheduleMoney();
    }
  });
}
