import { Stack, usePathname, useRouter } from 'expo-router';
import { clearOtpVault } from '~/features/sms/services/otpVault';
import { sweepStaleDevExport } from '~/db/devExport';
import { startDevDbMirror } from '~/db/devMirror';
import { hasAcceptedTerms } from '~/features/terms/components/termsStore';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, ScrollView, View } from 'react-native';
import Constants from 'expo-constants';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppLockGate, AreaLock } from '~/shared/components/AppLockGate';
import { enableAppSwitcherProtection } from '~/shared/lib/screenPrivacy';
import { SplashOverlay, SPLASH_THEME } from '~/shared/components/SplashOverlay';
import { ThemeProvider, useTheme } from '~/shared/theme/ThemeProvider';
import { extractSmsFromUrl, looksTruncated } from '~/features/sms/logic/smsIntakeUrl';
import { logSmsIntake } from '~/features/sms/logic/smsIntakeLog';
import { selectCategoryViews, selectSavingPlans, useAppStore } from '../src/store/useAppStore';
import { userGeminiKey } from '~/features/health/services/userGemini';
import { onNotificationRoute, onReminderNotification, syncCategoryReminders } from '~/shared/lib/notifications';
import { startWidgetSync } from '~/features/widgets/services/widgetSync';
import { resyncReminders, snoozeReminder, answerReminder, hasNativeReminderModule, isRingScreenOpen } from '~/features/reminders/services/reminderSync';
import { syncAllMaintenanceReminders } from '~/features/fuel/services/maintenanceReminders';
import { resyncCycleReminders } from '~/features/cycle/services/cycleReminders';
import { refreshBankRates } from '~/features/rates/logic/bankRatesApi';
import { refreshFxRates } from '~/features/rates/logic/fxApi';
import { BANK_RATE_CURRENCIES, resolveUsdRate } from '~/features/rates/logic/bankRates';
import { currenciesInUse } from '~/features/rates/logic/currenciesInUse';
import { salaryRateCurrency } from '~/features/rates/logic/useSalaryRate';
import { salaryBankRate } from '~/features/rates/logic/useSalaryRate';
import { settingsRepo, SETTINGS_KEYS } from '../src/db/repositories';
import { Text } from '~/shared/components/ui';
import { UndoBar } from '~/shared/components/UndoBar';
import {
  DRIVE_PROMPT_SNOOZE_MS,
  isSnoozed,
  registerAttachmentGate,
} from '~/shared/lib/attachmentGate';
import {
  checkDriveConnection,
  connectedAccount,
  forgetLostConnection,
  isDriveAvailable,
  isSignedIn,
  signIn,
} from '~/features/backup/logic/googleDrive';

/**
 * Answer the attach controls' Drive questions — see shared/lib/attachmentGate.
 *
 * Registered at module load, before any screen can render an attach control.
 */
const DRIVE_PROMPT_SNOOZED_UNTIL = 'drive_attach_prompt_snoozed_until';

/**
 * Drive catch-up work, run at launch and whenever the app comes back to the
 * foreground: keep every photo both here and in Drive, then the daily backup if
 * one is due (see autoBackup.ts). Failure-swallowing — it is background work,
 * and the next launch or resume retries.
 */
async function runDriveHousekeeping(): Promise<void> {
  const store = useAppStore.getState();
  await store.downloadMissingImages().catch(() => 0);
  // On every return to the app, not only when a backup is due.
  await store.uploadPendingImages().catch(() => undefined);
  await store
    .runAutoBackup(Constants.expoConfig?.version ?? '1.0.0')
    .catch(() => 'failed' as const);
}

const DRIVE_RECONNECT_SNOOZED_UNTIL = 'drive_reconnect_snoozed_until';
const DAY_MS = 86_400_000;
let reconnectAsking = false;

/**
 * Google ended the Drive sign-in (it expired or was revoked): say so when the
 * app opens, with the button that fixes it.
 *
 * Before this, an expired sign-in only showed as a console warning — backups
 * and sync just stopped, and the user found out when they needed a restore.
 * Asked at launch and on every return to the app, at most once a session
 * while the alert is up, and not again for a day after "Not now". A user who
 * disconnected Drive on purpose is never asked (see `loseConnection`).
 */
async function promptDriveReconnect(): Promise<void> {
  if (reconnectAsking || !isDriveAvailable()) return;
  if (isSnoozed(settingsRepo.get(DRIVE_RECONNECT_SNOOZED_UNTIL), Date.now())) return;
  const { state, account } = await checkDriveConnection();
  if (state !== 'lost') return;

  reconnectAsking = true;
  const done = () => {
    reconnectAsking = false;
  };
  Alert.alert(
    'Sign in to Google again',
    `Your Google sign-in${account ? ` (${account})` : ''} has expired, so backups and sync to Drive have stopped. Sign in again to turn them back on — nothing on this phone is lost.`,
    [
      {
        text: 'Not now',
        style: 'cancel',
        onPress: () => {
          settingsRepo.set(DRIVE_RECONNECT_SNOOZED_UNTIL, String(Date.now() + DAY_MS));
          done();
        },
      },
      {
        text: 'Stop using Drive',
        style: 'destructive',
        onPress: () => {
          void forgetLostConnection();
          done();
        },
      },
      {
        text: 'Sign in',
        onPress: () => {
          void (async () => {
            const result = await signIn();
            done();
            if (result.ok) {
              // Catch up straight away: the backup that was missed.
              void runDriveHousekeeping();
            } else if (result.error && !/cancel/i.test(result.error)) {
              Alert.alert('Could not sign in', result.error);
            }
          })();
        },
      },
    ],
    { cancelable: false },
  );
}

// The daily backup is checked on every return to the app, not only at cold
// launch: an iPhone keeps an app suspended for days, so "at launch" alone
// could mean a week without a backup.
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    void runDriveHousekeeping();
  }
  // One-time codes never outlive the user leaving the app — see otpVault.
  if (state === 'background') clearOtpVault();
});
registerAttachmentGate({
  async shouldOfferDrive() {
    if (!isDriveAvailable()) return false;
    if (isSnoozed(settingsRepo.get(DRIVE_PROMPT_SNOOZED_UNTIL), Date.now())) return false;
    return !(await isSignedIn());
  },
  connectDrive: signIn,
  snoozeDrive() {
    settingsRepo.set(DRIVE_PROMPT_SNOOZED_UNTIL, String(Date.now() + DRIVE_PROMPT_SNOOZE_MS));
  },
  afterAttach() {
    // The row is written by the caller's save, which may come a moment after
    // the pick — so wait briefly, then push whatever is pending.
    setTimeout(() => {
      void useAppStore
        .getState()
        .uploadPendingImages()
        .catch(() => {
          // Offline: the file is safe locally and the next pass retries.
        });
    }, 1500);
  },
  connectedAccount,
});

/**
 * Options for a route whose screen renders its content inside the shared
 * BottomSheet. The route presents as the native iOS sheet (`presentation:
 * 'modal'` = pageSheet), and the screen renders `<BottomSheet asRoute ...>` so
 * the BottomSheet draws only its chrome inside that one native sheet — same
 * single-presentation behaviour as the inline "add bill" sheet. One constant so
 * every sheet route is configured identically.
 */
const SHEET_ROUTE = { presentation: 'modal' } as const;

/**
 * How long before the splash gives up waiting and leaves anyway.
 *
 * Every other condition it waits on can fail to arrive: a database that never
 * finishes opening, a biometric prompt the user walks away from, a bug that
 * leaves `ready` false. Without a ceiling the overlay covers the app forever
 * with no way to say why — which is exactly the "splash stuck" symptom. Eight
 * seconds is far past any healthy launch, so this only ever fires when
 * something is genuinely wrong, and revealing whatever is underneath (the lock
 * screen, an error, an empty dashboard) is strictly better than a frozen brand.
 */
const SPLASH_TIMEOUT_MS = 8000;

/**
 * How long the screen holds after a successful unlock, before the brand fades
 * in.
 *
 * Covers two things at once: the system biometric sheet dismissing with its own
 * animation, and the waiting text fading out. Starting the brand on the same
 * frame put all three on screen together. A second lets the sheet and the text
 * clear, leaving a plain canvas for the splash to rise into.
 */
const POST_UNLOCK_PAUSE_MS = 1000;

function RootNavigator() {
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const ready = useAppStore((s) => s.ready);
  const needsOnboarding = useAppStore((s) => s.needsOnboarding);
  const initialise = useAppStore((s) => s.initialise);
  const [startupError, setStartupError] = useState<string | null>(null);
  /** True once the splash has faded; one-way, so it never replays on resume. */
  const [splashDone, setSplashDone] = useState(false);
  /**
   * True once the lock has been satisfied — or immediately when App Lock is off.
   * The splash waits on this so it can cover the unlock handoff.
   */
  const [unlockedOnce, setUnlockedOnce] = useState(false);
  /** True one frame after the content below has had a chance to lay out. */
  const [painted, setPainted] = useState(false);
  /**
   * True once we have waited long enough that something is clearly wrong. The
   * splash then leaves regardless — see the note on SPLASH_TIMEOUT_MS.
   */
  const [timedOut, setTimedOut] = useState(false);

  /*
   * Whether the lock holds the app at LAUNCH — only in whole-app mode. With a
   * private/custom scope the app opens straight away and locked areas ask on
   * their own screens (AreaLock), so the splash must not wait for an unlock.
   */
  const appLockEnabled = useAppStore((s) => s.appLockEnabled && s.appLockScope === 'all');

  /*
   * Stable identity, deliberately.
   *
   * An inline arrow here is a new function every render, which re-runs the
   * overlay's exit effect and restarts the fade from the top each time — the
   * animation visibly stutters and can never complete. `useCallback` with an
   * empty dep list makes the exit run exactly once.
   */
  // Same canvas the splash uses, so the two never seam — see SPLASH_THEME.
  const splashCanvas = SPLASH_THEME[theme.mode === 'dark' ? 'dark' : 'light'].canvas;

  const handleSplashFinished = useCallback(() => setSplashDone(true), []);

  /*
   * Stable identity, same reason as above: `AppLockGate` lists this in an
   * effect's deps, so an inline arrow would re-run that effect on every render
   * and call back in a loop.
   */
  const handleUnlocked = useCallback(() => setUnlockedOnce(true), []);

  /**
   * True while the gate is closed and waiting on a biometric scan. Holds the
   * overlay in its `waiting` phase — a plain canvas — so the system sheet is the
   * only thing on screen until authentication succeeds.
   */
  const [waiting, setWaiting] = useState(false);
  const handleWaiting = useCallback((next: boolean) => setWaiting(next), []);

  /*
   * A beat between the scan succeeding and the splash appearing.
   *
   * The biometric sheet dismisses with its own animation, and starting the
   * brand immediately meant the two overlapped — the splash was already fading
   * up while iOS was still sliding the sheet away. A short pause lets the
   * system finish before the app's own sequence begins.
   *
   * Held separately from `unlockedOnce` rather than delaying that: it also
   * gates `contentReady` and the paint frame, and holding those back would
   * delay the dashboard's own layout for no reason.
   */
  // Blur the app in the iOS app switcher: its snapshot would show balances.
  useEffect(enableAppSwitcherProtection, []);
  // A developer export (Settings → version ×7) never outlives its session.
  useEffect(sweepStaleDevExport, []);
  // Debug builds only: a plain DB copy for scripts/dev-db.sh. No-op in Release.
  // A dev SQL file from scripts/dev-sql.sh is applied first, then the board reloads.
  useEffect(() => startDevDbMirror(() => useAppStore.getState().refresh()), []);

  const [splashArmed, setSplashArmed] = useState(false);
  useEffect(() => {
    if (!unlockedOnce) return;
    const timer = setTimeout(() => setSplashArmed(true), POST_UNLOCK_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [unlockedOnce]);

  /*
   * When the splash may go.
   *
   * Not simply `ready`: with App Lock on, the store is ready long before the
   * user has authenticated, and fading then would show the dashboard behind the
   * lock screen. So it waits for the unlock too — and then for one more frame,
   * because the screen underneath mounts on the tick the gate stops covering it
   * and needs that frame to lay out. Fading on the same tick is the flash of
   * half-drawn balances this is meant to prevent.
   *
   * There is no minimum-duration timer here any more: the overlay itself waits
   * for its pulse to complete before fading, so the animation sets the pace and
   * this only has to report when the *app* is ready.
   *
   * `timedOut` is the escape hatch, and the reason this cannot stick: every
   * other input can fail to arrive (a database that never opens, a biometric
   * prompt that is never answered), and without it the overlay would sit there
   * forever with no way to report why.
   */
  const contentReady = ready && (!appLockEnabled || unlockedOnce) && painted;
  const splashReady = timedOut || contentReady;

  /*
   * The ceiling, timed from when the splash actually goes UP — not from launch.
   *
   * With App Lock on, the overlay only mounts after authentication, which can
   * take as long as the user takes to look at their phone. A timer started at
   * launch could therefore already have expired by then, and the splash would
   * flash and vanish instead of playing. Starting it with `unlockedOnce` means
   * the eight seconds always measure the splash's own life.
   */
  /*
   * `ready` is required here for the same reason AppLockGate needs it:
   * `appLockEnabled` is `false` until SQLite answers, so `!appLockEnabled` is
   * briefly true on the first render even when the lock IS on. The splash
   * mounted in that gap and the Face ID sheet then appeared over it — the two
   * on screen together, which is not the order asked for. Waiting for the store
   * means the lock state is known before anything is shown.
   */
  /*
   * ONE surface for the whole launch.
   *
   * It is up from the moment the store is ready until the brand has played, and
   * its `phase` decides what it draws: a status line while authentication is
   * pending, the animation once that has succeeded. There is no separate lock
   * screen and no gap between the two to get wrong.
   */
  const splashPhase: 'waiting' | 'playing' = waiting || !splashArmed ? 'waiting' : 'playing';
  const splashShowing =
    ready && !splashDone && (waiting || !appLockEnabled || splashArmed);

  /*
   * Withhold the navigator until either the splash is covering it or the whole
   * sequence is done. Also covers the pre-`ready` frames, which is what the
   * bare `!ready` check used to do on its own.
   */
  const holdContent = !ready || (appLockEnabled && unlockedOnce && !splashArmed);
  useEffect(() => {
    if (!splashShowing) return;
    const timer = setTimeout(() => setTimedOut(true), SPLASH_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [splashShowing]);

  // The extra frame. `requestAnimationFrame` rather than a timeout: it is tied
  // to the render loop, so it costs exactly one frame on a fast device instead
  // of an arbitrary wait everyone pays.
  useEffect(() => {
    if (!ready || (appLockEnabled && !unlockedOnce)) return;
    const handle = requestAnimationFrame(() => setPainted(true));
    return () => cancelAnimationFrame(handle);
  }, [ready, appLockEnabled, unlockedOnce]);

  // Google ended the Drive sign-in? Ask once the app is showing (after any
  // app lock), and again on each return to the app — see promptDriveReconnect.
  useEffect(() => {
    if (!contentReady) return;
    const first = setTimeout(() => void promptDriveReconnect(), 1_500);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setTimeout(() => void promptDriveReconnect(), 1_500);
    });
    return () => {
      clearTimeout(first);
      sub.remove();
    };
  }, [contentReady]);

  // A tapped reminder opens what it is about — the maintenance schedule, the
  // draft queue. Only once the app is ready, so the route tree exists.
  useEffect(() => {
    if (!contentReady) return;
    return onNotificationRoute((route) => router.push(route as never));
  }, [contentReady, router]);

  /*
   * Reminders add-on. A reminder arriving while the app is open opens its
   * ringing screen. A "Got it" / "Snooze" button was already handled by the
   * native module (it stops the chain even when the app is closed) — here we
   * only take its record in. Without that module (an older build) the answer
   * is applied from JS instead. Every return to the app takes in what
   * happened meanwhile — buttons pressed, alarms stopped — and rebuilds.
   */
  useEffect(() => {
    if (!contentReady) return;
    const stop = onReminderNotification((event) => {
      const reminderId = String(event.data.reminderId ?? '');
      const occ = Number(event.data.occ);
      if (!reminderId || !Number.isFinite(occ)) return;
      if (event.kind === 'received') {
        if (event.identifier.includes(':lead') || isRingScreenOpen()) return;
        router.push(`/mini/reminders/ring?id=${reminderId}&occ=${occ}` as never);
      } else if (event.kind === 'gotit' || event.kind === 'snooze' || event.kind === 'snooze60') {
        if (hasNativeReminderModule()) void resyncReminders();
        else if (event.kind === 'gotit') void answerReminder(reminderId, occ, 'gotit', 'notification');
        else void snoozeReminder(reminderId, occ, event.kind === 'snooze60' ? 60 : Number(event.data.snoozeMin ?? 10), 'notification');
      }
    });
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void resyncReminders();
    });
    return () => {
      stop();
      sub.remove();
    };
  }, [contentReady, router]);

  useEffect(() => {
    let cancelled = false;

    // Database setup must succeed for the app to work; reminders must not be
    // able to break startup, so they are awaited separately and swallowed.
    initialise()
      .then(() => {
        // Widgets and the Smart Detect lock-screen card follow the store from here.
        startWidgetSync();

        // Remind about categories that still need money moved into them.
        const state = useAppStore.getState();
        const reminders = selectCategoryViews(state)
          .filter((view) => view.summary.shortfallMinor > 0)
          .map((view) => ({
            categoryId: view.category.id,
            categoryName: view.category.name,
            shortfallMinor: view.summary.shortfallMinor,
            dueDay: view.category.dueDay,
          }));

        // Plus anything saving toward a date — insurance expiring, an
        // installment plan ending — warned ahead of its due day.
        const planReminders = selectSavingPlans(state)
          .filter((plan) => !plan.progress.isComplete)
          .map((plan) => ({
            categoryId: plan.subcategory.id,
            categoryName: `${plan.subcategory.name} due`,
            shortfallMinor: plan.progress.remainingMinor,
            dueDay: plan.plan.dueDate.getDate(),
          }));

        void syncCategoryReminders([...reminders, ...planReminders])
          .catch((error) => console.warn('Reminder sync skipped:', error))
          // After, not alongside: the funding sync is what asks for permission,
          // and the maintenance sync quietly does nothing without it.
          .then(() => syncAllMaintenanceReminders(useAppStore.getState().vehicles))
          .then(() => resyncCycleReminders())
          .then(() => resyncReminders());

        /*
         * Refresh the per-bank USD rates, in the background.
         *
         * Deliberately NOT awaited and never able to reject: the dashboard now
         * states what to move in dollars as well as rupees, and that figure
         * comes from the salary bank's rate — so it must be current without the
         * board ever waiting on a network call to render. The cached rates
         * paint immediately; this quietly replaces them a moment later.
         *
         * Guarded to once a day by `isFetchDue`, because published bank rates
         * move on a daily cycle and refetching per launch would spend the
         * user's data redrawing the same number.
         */
        /*
         * The SALARY currency only.
         *
         * A board may hold several foreign currencies, but the one that matters
         * is what the income arrives in — that is what the board converts with.
         * Fetching the rest would spend the user's data on rates nothing reads.
         */
        /*
         * Re-check everything already queued, against the board as it is NOW.
         *
         * A draft is classified when the message arrives, and the board moves
         * underneath it: an account number gets corrected, a bill is created,
         * a merchant rule is learned. `loadSmsDrafts` already re-parses each
         * row's raw text, but nothing re-ran the pairing and account matching
         * that decides whether a message is even a spend — so a transfer that
         * was unrecognisable last week stayed unrecognised forever.
         *
         * `pruneSmsQueue` is that pass, and it is safe to repeat: it only ever
         * retires messages it can now explain, and swallows its own failures
         * (see `recheckQueueAfterAccountChange`).
         *
         * Deferred a tick so it reads the hydrated store rather than the
         * snapshot this callback opened with — the same ordering trap that
         * silently skipped the auto-mark once already.
         */
        setTimeout(() => useAppStore.getState().recheckQueueAfterAccountChange(), 0);

        /*
         * Mid-market rates for every currency, so a board outside Sri Lanka
         * can convert at all.
         *
         * Runs alongside the bank fetch rather than instead of it: the bank
         * feed is the better source for an LKR user selling dollars to a named
         * bank, but it has nothing to say to an Australian holding euros. This
         * is what fills `rates` (see core/rateTable.ts).
         *
         * Fire-and-forget and failure-tolerant by construction — a refresh
         * that finds no network leaves the last good table in place.
         */
        void refreshFxRates({
          get: (key) => settingsRepo.get(key),
          set: (key, value) => settingsRepo.set(key, value),
          keyRates: SETTINGS_KEYS.rateTable,
          keyFetchedAt: SETTINGS_KEYS.rateTableFetchedAt,
        }).then((fetched) => {
          // Only when something actually arrived: null covers both a failure
          // and a refresh the daily guard skipped, and neither changed the
          // cache — so re-reading would be a pointless write and re-render.
          if (fetched) useAppStore.getState().refreshSettings();
        });

        // Read the user's own AI key now, so no screen asks before it is known.
        void userGeminiKey().catch(() => null);

        /*
         * Push any photo that is not in Drive yet.
         *
         * Un-awaited and failure-swallowing, like the rate refresh above: the
         * photo is already saved locally and visible, so this is catch-up
         * work, not something the launch should wait on or report. A pass
         * uploads a bounded batch (see `UPLOAD_BATCH`), so a backlog clears
         * over several launches rather than in one burst on whatever
         * connection the phone happens to have.
         */
        void useAppStore
          .getState()
          .uploadPendingImages()
          .catch(() => {
            // Offline is the common case and is not worth a log line: the
            // same rows are still pending, and the next launch tries again.
          });

        // Bring down photos that are in Drive but not here (after a restore,
        // or on a second phone), then the daily backup if one is due.
        void runDriveHousekeeping();

        const primary = salaryRateCurrency(useAppStore.getState());

        /*
         * Every other currency the board deals in — an AED line, a EUR income,
         * a GBP account leg — gets its own bank rates too, each on its own
         * once-a-day guard, so each converts at what a bank really pays.
         */
        const others = currenciesInUse({ ...useAppStore.getState(), primary }).filter(
          (code) => code !== primary && (BANK_RATE_CURRENCIES as readonly string[]).includes(code),
        );
        void Promise.all(
          others.map((code) =>
            refreshBankRates({
              get: (key) => settingsRepo.get(key),
              set: (key, value) => settingsRepo.set(key, value),
              keyRates: SETTINGS_KEYS.bankRatesFor(code),
              keyFetchedAt: SETTINGS_KEYS.bankRatesFetchedAtFor(code),
              currency: code,
            }),
          ),
        ).then((fetched) => {
          if (fetched.some(Boolean)) useAppStore.getState().refreshSettings();
        });

        void refreshBankRates({
          get: (key) => settingsRepo.get(key),
          set: (key, value) => settingsRepo.set(key, value),
          keyRates: SETTINGS_KEYS.bankRatesFor(primary),
          keyFetchedAt: SETTINGS_KEYS.bankRatesFetchedAtFor(primary),
          currency: primary,
        }).then((fetched) => {
          // Only when something actually arrived. `refreshBankRates` returns
          // null both for a failure and for a refresh the daily guard skipped,
          // and neither changed the cache — so re-reading settings would be a
          // pointless store write and re-render on every launch.
          if (!fetched) return;

          useAppStore.getState().refreshSettings();

          /*
           * Adopt the salary bank's rate as THE rate.
           *
           * The board converts at `usdRate`, and leaving that on a
           * hand-entered or mid-market figure meant the app kept planning
           * against money the bank was never going to pay. The bank's
           * published TT buying rate is not an opinion to be confirmed, so it
           * is applied rather than offered — with the last known figure behind
           * it for the launch that finds no network.
           *
           * The snapshot is re-read AFTER `refreshSettings`, and the rows just
           * fetched are passed in explicitly rather than trusted to have
           * landed in it. A snapshot taken before the refresh still holds the
           * pre-fetch (empty) rates, which resolved to no bank and silently
           * skipped the adoption entirely.
           */
          const store = useAppStore.getState();
          const rate = resolveUsdRate({
            bankRate: salaryBankRate({ ...store, bankRates: fetched }),
            lastKnown: settingsRepo.getNumber(SETTINGS_KEYS.lastBankRate, 0) || null,
          });

          if (rate !== null && rate !== store.usdRate) {
            store.setUsdRate(rate);
            settingsRepo.set(SETTINGS_KEYS.lastBankRate, String(rate));
          }
        });
      })
      .catch((error: unknown) => {
        console.error('Startup failed', error);
        if (!cancelled) {
          setStartupError(error instanceof Error ? error.message : String(error));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [initialise]);

  /**
   * Catch SMS deep links that arrive while the app is *already running*.
   *
   * The `sms/index` route handles a cold start, but on a warm start iOS hands
   * the URL to this listener and expo-router may not remount that route at all
   * — which is why a second bank SMS in the same session appeared to do
   * nothing. Ingesting here makes every delivery behave the same, and the
   * store's raw-text dedupe keeps a doubled event from queuing twice.
   */
  useEffect(() => {
    /*
     * Attached immediately, NOT gated on `ready`.
     *
     * A Shortcut delivers its URL the instant the app launches — while the
     * database is still opening. Waiting for `ready` before subscribing meant
     * that event fired into a void and the message was lost, which is the
     * "Shortcut opened the app but no draft appeared" case. Anything arriving
     * before the store is ready is buffered and replayed by the effect below.
     */
    const pending: string[] = [];

    /**
     * Push whatever is buffered into the store, if it can accept it now.
     *
     * Called from BOTH the store subscription and directly after buffering.
     * The direct call is not redundant — it closes a race that silently ate
     * messages: `initialise()` and `Linking.getInitialURL()` are both async, so
     * `ready` can flip to true *before* the initial-URL promise settles. In that
     * ordering the text is buffered after the last `setState`, the subscription
     * never fires again, and the message is lost with no error — precisely the
     * "the Shortcut opened the app but no draft appeared" report.
     */
    const drain = () => {
      const state = useAppStore.getState();
      if (!state.ready || pending.length === 0) return;
      for (const text of pending.splice(0)) {
        const id = state.ingestSmsText(text);
        // The one outcome that looks identical to success from outside: the URL
        // arrived and was decoded, but `parseSms` did not recognise it as a
        // money movement, so nothing is queued and the dashboard stays empty.
        // Logging it turns "the app opened but no draft appeared" into a
        // specific, fixable fact about the message.
        logSmsIntake(
          id === 'duplicate'
            ? 'duplicate'
            : id
              ? 'ingested'
              : looksTruncated(text)
                ? 'truncated'
                : 'parser-rejected',
          text,
        );
      }
    };

    const handle = (url: string | null) => {
      if (!url) return;
      // The share sheet's links and files have their own routes; their
      // `?text=` is a shared caption, not a bank message.
      if (/^[a-z][a-z0-9+.-]*:\/\/\/?save-(link|file)\b/i.test(url)) return;
      const text = extractSmsFromUrl(url);
      if (!text) {
        // The URL reached the app but carried no usable `text=` — a Shortcut
        // wired to the wrong action, or one that dropped the parameter.
        logSmsIntake('no-text-param', url);
        return;
      }
      pending.push(text);
      // Buffer first, then drain — so a message arriving while the database is
      // still opening waits, and one arriving afterwards lands immediately.
      drain();
    };

    // The URL that launched the app, for the cold-start case. `sms/index` also
    // reads this, but only if expo-router actually mounts that route — and a
    // launch that lands anywhere else drops the message silently. Reading it
    // here too makes the message land regardless of routing, and the store's
    // raw-text dedupe stops the two paths from double-queueing.
    void Linking.getInitialURL()
      .then(handle)
      .catch(() => {
        // A failed read must not break startup; the route may still catch it.
      });

    const subscription = Linking.addEventListener('url', ({ url }) => handle(url));

    // Drain whatever arrived before the store could accept it.
    const unsubscribe = useAppStore.subscribe(drain);

    return () => {
      subscription.remove();
      unsubscribe();
    };
  }, []);

  // Redirect into onboarding only once the navigator below is actually
  // mounted — dispatching `router.replace` while this component is still
  // returning the loading spinner (i.e. before the Stack exists) causes
  // expo-router to re-queue the navigation on every render, which is an
  // infinite "Maximum update depth exceeded" loop, not a real redirect.
  useEffect(() => {
    if (ready && needsOnboarding) {
      /*
       * The welcome screen, not step 1 of setup.
       *
       * Someone opening the app on a NEW PHONE already has a plan and wants it
       * back — sending them straight into "pick your banks" asks them to
       * rebuild what they are about to restore, and the restore screen itself
       * lived behind this flow in Settings, so it was unreachable exactly when
       * it was needed. `welcome` offers the fork; picking "set up a new plan"
       * continues to `/onboarding/index` as before.
       */
      // Terms first: what happens to their data, and where AI is used.
      router.replace(hasAcceptedTerms() ? '/onboarding/welcome' : '/onboarding/terms');
    }
  }, [ready, needsOnboarding, router]);

  /*
   * Someone who set the app up before the terms existed sees them once, on
   * the board. A newer terms version does not ask again (see hasAcceptedTerms). Only from the board: a launch that
   * came in through a link — the Shortcuts `/sms` intake above all — must land
   * where it was sent, and the terms will be there on the next normal open.
   */
  const termsAsked = React.useRef(false);
  useEffect(() => {
    if (!ready || needsOnboarding || termsAsked.current) return;
    if (pathname !== '/') return;
    termsAsked.current = true;
    if (!hasAcceptedTerms()) router.replace('/onboarding/terms?then=app');
  }, [ready, needsOnboarding, pathname, router]);

  // Surface the failure rather than spinning forever on a broken database.
  if (startupError) {
    return (
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          gap: 12,
          backgroundColor: theme.colors.canvas,
        }}
      >
        <Text variant="heading">Could not start</Text>
        <Text variant="small" tone="muted" style={{ textAlign: 'center' }}>
          {startupError}
        </Text>
      </ScrollView>
    );
  }

  /*
   * The splash covers the launch instead of a bare spinner, and — when App Lock
   * is on — stays up past the unlock too.
   *
   * There is deliberately no early `if (!ready)` return rendering its own
   * overlay: that would mount a SECOND SplashOverlay, and the swap when `ready`
   * flipped would unmount one mid-animation and restart the other from the
   * beginning. One instance, mounted from the first render, is what makes the
   * entrance play exactly once. The navigator below simply renders nothing
   * useful until the store is ready, which the overlay is covering anyway.
   *
   * `splashDone` is one-way: once faded it never returns, so a later re-lock
   * shows the lock screen directly rather than replaying the brand.
   */
  return (
    /* Matches the splash's canvas — this is what shows during authentication
       and the pause before the brand fades in, so a mismatch would flash. */
    <View style={{ flex: 1, backgroundColor: splashCanvas }}>
      {/*
        `holdContent` covers the pause between the scan succeeding and the
        splash appearing. The gate reveals its children the instant `unlocked`
        flips, so without this the dashboard would be visible for that whole
        second — the balances on show before the brand covers them, which is
        the opposite of what the lock is for.
      */}
      <AppLockGate onUnlocked={handleUnlocked} onWaiting={handleWaiting}>
        {holdContent ? null : (
        <>
        <Stack
          // Every screen passes through the area lock — see AreaLock for why
          // it lives inside the screen rather than over the navigator.
          screenLayout={({ route, children }) => (
            <AreaLock routeName={route.name}>{children}</AreaLock>
          )}
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.colors.canvas },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="onboarding" />
          <Stack.Screen name="category/[id]" />
          {/* Modal routes render their content inside the shared BottomSheet, so
              they present as the one app-wide sheet. `transparentModal` +
              `animation: none` lets the BottomSheet own the backdrop and slide. */}
          <Stack.Screen name="category/new" options={SHEET_ROUTE} />
          <Stack.Screen name="category/edit/[id]" options={SHEET_ROUTE} />
          <Stack.Screen name="subcategory/[id]" options={SHEET_ROUTE} />
          <Stack.Screen name="transaction/new" options={SHEET_ROUTE} />
          <Stack.Screen name="transaction/ongoing" options={SHEET_ROUTE} />
          <Stack.Screen name="transaction/view/[id]" options={SHEET_ROUTE} />
          <Stack.Screen name="account/[id]" options={SHEET_ROUTE} />
          <Stack.Screen name="account/ledger/[id]" options={SHEET_ROUTE} />
          <Stack.Screen name="month" options={SHEET_ROUTE} />
          <Stack.Screen name="search" options={{ animation: 'fade', animationDuration: 160 }} />
          <Stack.Screen name="conversions" />
          <Stack.Screen name="offers/index" />
          {/* Ask AI: a full-screen modal sliding up over wherever it was opened. */}
          <Stack.Screen
            name="ask"
            options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }}
          />
          <Stack.Screen name="sms/index" />
          {/* Share-sheet intake: a link, or photos and files. See plugins/withLinkShareExtension.js. */}
          <Stack.Screen name="save-link" />
          <Stack.Screen name="save-file" />
          <Stack.Screen name="sms/new" options={SHEET_ROUTE} />
          <Stack.Screen name="sms/[id]" options={SHEET_ROUTE} />
          <Stack.Screen name="settings/sms-automation" options={SHEET_ROUTE} />
          {/*
            Backup was missing from this list, so it rendered as a plain pushed
            screen: no sheet presentation, its header colliding with the status
            bar and no way to dismiss. A sheet route that is not registered here
            looks broken in a way the screen's own code cannot fix.
          */}
          <Stack.Screen name="settings/rates" options={SHEET_ROUTE} />
          <Stack.Screen name="settings/backup" options={SHEET_ROUTE} />
          <Stack.Screen name="settings/ai" options={SHEET_ROUTE} />
          <Stack.Screen name="settings/terms" options={SHEET_ROUTE} />
          <Stack.Screen name="settings/sync" options={SHEET_ROUTE} />
          <Stack.Screen name="settings/sms-history" options={SHEET_ROUTE} />
          {/*
            Fuel add-on — see core/miniApps.ts.

            Plain pushed screens, NOT sheets. This is a place the user goes and
            drills into (vehicles, services, individual fill-ups) rather than a
            task they finish and dismiss, so it wants a back chevron and a stack
            rather than modals piling on top of one another.

            Registered unconditionally: a route that exists but is unreachable
            costs nothing, whereas conditional registration would leave the
            dashboard card dead until the next reload.
          */}
          {/*
            Buddy loans add-on — see core/miniApps.ts.

            The list and one loan's detail are places you go and come back from,
            so they are pushed screens; the editor is a task that gets filled in
            and dismissed, so it is a sheet — the same split fuel and health use.
          */}
          <Stack.Screen name="mini/buddyloans/index" />
          <Stack.Screen name="mini/buddyloans/detail" />
          <Stack.Screen name="mini/buddyloans/edit" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/fuel/index" />
          {/* Logging a fill-up IS a task — filled in once and dismissed — so it
              stays a sheet while the places around it are pushed screens. */}
          <Stack.Screen name="mini/fuel/entry" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/fuel/vehicle" />
          <Stack.Screen name="mini/fuel/history" />
          <Stack.Screen name="mini/fuel/fill" />
          <Stack.Screen name="mini/fuel/trip-cost" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/fuel/services" />
          <Stack.Screen name="mini/fuel/maintenance" />
          <Stack.Screen name="mini/fuel/maintenance-item" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/fuel/service-visit" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/fuel/model-schedule" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/fuel/vehicle-edit" options={SHEET_ROUTE} />
          {/*
            Health add-on — see core/miniApps.ts. Same reasoning as fuel above:
            pushed screens rather than sheets, because this is a place the user
            goes and drills into (people, medicines, individual visits).

            The forms are sheets, though. Each one is a task that gets filled in
            and dismissed, and the chooser that leads to them uses `replace` so
            backing out of a form returns to the timeline rather than to the
            chooser it came through.
          */}
          {/* Documents add-on: each folder is a pushed screen (back = up a
              level); adding a file or a folder is a task, so a sheet. */}
          <Stack.Screen name="mini/documents/index" />
          <Stack.Screen name="mini/documents/file" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/documents/folder" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/links/index" />
          <Stack.Screen name="mini/links/board" />
          <Stack.Screen name="mini/links/link" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/links/board-edit" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/trips/index" />
          <Stack.Screen name="mini/trips/trip" />
          <Stack.Screen name="mini/trips/edit" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/reminders/index" />
          <Stack.Screen name="mini/reminders/edit" options={SHEET_ROUTE} />
          {/* Ringing: the whole screen, like the Clock app's alarm. */}
          <Stack.Screen name="mini/reminders/ring" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
          <Stack.Screen name="mini/cycle/index" />
          <Stack.Screen name="mini/cycle/learn" />
          <Stack.Screen name="mini/cycle/setup" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/cycle/period" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/cycle/day" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/trackers/index" />
          <Stack.Screen name="mini/trackers/detail" />
          <Stack.Screen name="mini/trackers/item" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/trackers/refill" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/health/index" />
          <Stack.Screen name="mini/health/prescriptions" />
          {/* Browsing destinations: places you go and come back from, so they
              are pushed screens like the timeline itself. */}
          <Stack.Screen name="mini/health/vitals" />
          <Stack.Screen name="mini/health/documents" />
          {/* One visit and everything that came out of it. A place you go
              and come back from, so a pushed screen rather than a sheet. */}
          <Stack.Screen name="mini/health/case" />
          <Stack.Screen name="mini/health/person" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/health/medicine" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/health/visit" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/health/reading" options={SHEET_ROUTE} />
          <Stack.Screen name="mini/health/document" options={SHEET_ROUTE} />
          {/* AI lab reports: upload → read → results, then offline search. */}
          <Stack.Screen name="mini/health/analyze" />
          <Stack.Screen name="mini/health/analysis" />
          <Stack.Screen name="mini/health/labs" />
          <Stack.Screen name="mini/health/lab-test" />
          <Stack.Screen name="mini/health/compare" />
        </Stack>
        </>
        )}
      </AppLockGate>

      {/*
        Outside the gate so it survives the gate swapping its children, but
        deliberately NOT rendered while the lock is still closed.

        The overlay draws at zIndex 10 over everything, including the lock
        screen — so mounting it during the lock hid the Face ID prompt behind
        the brand, which looked exactly like the lock never asking at all.
        Authentication comes first; the splash then covers the handoff from the
        (now empty) lock screen to the painted dashboard.
      */}
      {splashShowing ? (
        <SplashOverlay
          phase={splashPhase}
          ready={splashReady}
          onFinished={handleSplashFinished}
        />
      ) : null}
    </View>
  );
}

/** Status bar contrast follows the *resolved* theme, not the OS, so a forced
 *  light/dark mode still gets legible status-bar icons. */
function ThemedStatusBar() {
  const theme = useTheme();
  return <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <ThemedStatusBar />
          <RootNavigator />
          <UndoBar />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
