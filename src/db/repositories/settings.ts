/** Key/value settings, and the canonical key names. */
import { now } from './internal';

import { eq } from 'drizzle-orm';
import { db } from '~/db/client';
import {
  settings,
} from '~/db/schema';

export const settingsRepo = {
  get(key: string): string | undefined {
    return db.select().from(settings).where(eq(settings.key, key)).get()?.value;
  },
  set(key: string, value: string): void {
    db.insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now() } })
      .run();
  },
  getNumber(key: string, fallback: number): number {
    const raw = settingsRepo.get(key);
    if (raw === undefined) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  },
};

export const SETTINGS_KEYS = {
  /** "YYYY-MM-DD|n" — offer notifications sent today. */
  offersNotified: 'offers_notified',
  currency: 'currency',
  /** Set once `repairIncomeCategory` has run — see incomeCategory.planIncomeRepair. */
  incomeRepairDone: 'income_repair_v1',
  /** Set once income arrivals were refiled to the month they fund — see `planForwardRefile`. */
  incomeForwardRefileDone: 'income_forward_refile_v1',
  /** One-time repairs of older SMS payments: lost times, re-sent duplicates. */
  smsPaymentRepairDone: 'sms_payment_repair_v1',
  usdRate: 'usd_rate',
  /**
   * Rates for every currency the user actually holds, as JSON.
   *
   * Supersedes `usdRate`, which could only ever express ONE pair and so left a
   * non-USD foreign account unconvertible. That key is still read, and folded
   * in as the home currency's rate, so an existing board keeps its exact
   * figures across the upgrade — see `withLegacyUsdRate`.
   */
  rateTable: 'rate_table',
  /** When the mid-market table was last fetched — see core/fxApi.ts. */
  rateTableFetchedAt: 'rate_table_fetched_at',
  onboarded: 'onboarded',
  /**
   * An in-progress onboarding plan, so closing the app mid-setup does not lose
   * everything typed so far. Holds the DRAFT only — see core/onboardingDraft.ts
   * — never the board itself, which is still written on confirm.
   */
  onboardingDraft: 'onboarding_draft',
  themeMode: 'theme_mode',
  /** Require Face ID / Touch ID / passcode before the app's contents are shown. */
  appLock: 'app_lock',
  /** How much the lock covers: 'all' | 'private' | 'custom' — see lockPolicy.ts. */
  appLockScope: 'app_lock_scope',
  /** Comma list of LockArea ids, used when appLockScope is 'custom'. */
  appLockAreas: 'app_lock_areas',
  /** Subscription tier — see core/plans.ts. */
  plan: 'plan',
  /** Share anonymous merchant corrections with the shared catalog. */
  catalogSync: 'catalog_sync',
  /**
   * Let AI teach Smart Detect in the background — '0' is off, anything else on.
   * Only ever runs when AI itself is on and agreed to; see aiTeacher.ts.
   */
  smartLearn: 'smart_learn',
  /** Counters for the Settings screen — JSON TeacherStats. */
  smartLearnStats: 'smart_learn_stats',
  /** Merchant keys already asked about, so each is asked once — JSON array. */
  smartLearnAskedMerchants: 'smart_learn_asked_merchants',
  /** Fingerprints of unreadable messages already asked about — JSON array. */
  smartLearnAskedMessages: 'smart_learn_asked_messages',
  /**
   * Whether this phone syncs its data with the other paired device.
   *
   * Separate from the Drive BACKUP setting: a user may well want their data
   * backed up without it travelling to a second phone, and conflating the two
   * would turn enabling backups into sharing everything with a partner.
   */
  syncEnabled: 'sync_enabled',
  /**
   * The Drive id of the shared sync file.
   *
   * Cached so every sync after the first skips the search-by-name round trip.
   * A stale id is harmless — the sync falls back to searching again.
   */
  syncFileId: 'sync_file_id',
  /** ISO timestamp of the last successful sync, for the screen's status line. */
  lastSyncAt: 'last_sync_at',
  /** Old Drive rows this phone left out after the sync outage — see holdBack.ts. */
  syncHeldBack: 'sync_held_back',
  /**
   * Whether the Shortcuts drop-file intake is set up.
   *
   * Stored rather than inferred from the file existing: the app DELETES that
   * file every time it drains it, so "does it exist" is false most of the time
   * on a working setup — which made the toggle appear to switch itself off.
   */
  smsInboxEnabled: 'sms_inbox_enabled',
  /**
   * The user's own mobile number, typed once for the Smart Detect test alert.
   * iOS never tells an app its own number, so this is the only way to address
   * the test message to the user without them picking themselves every time.
   */
  ownPhoneNumber: 'own_phone_number',
  /** Last valid Shortcuts link from GET /api/config — see features/sms/logic/shortcutLink.ts. */
  smsShortcutUrl: 'sms_shortcut_url',
  /** Cursor for incremental catalog pulls — the last row's `updated_at`|`id`. */
  catalogCursor: 'catalog_cursor',
  /** When the catalog last synced, for the Settings status line. */
  catalogSyncedAt: 'catalog_synced_at',
  /** Comma-separated ids of enabled mini apps — see core/miniApps.ts. */
  miniApps: 'mini_apps',
  /**
   * Comma-separated add-on ids in the order the user dragged them into on the
   * home grid. Separate from `miniApps` so toggling one off and on keeps its
   * place. A settings row, so it travels in backups and Drive sync.
   */
  miniAppsOrder: 'mini_apps_order',
  /** 'off' hides the Reminders add-on's next-reminder Live Activity. */
  remindersLiveActivity: 'reminders_live_activity',
  /** JSON list of recent search queries, newest first — see features/search. */
  searchHistory: 'search_history',
  /** JSON list of result keys recently opened from search, newest first. */
  searchOpened: 'search_opened',
  /**
   * ISO timestamp of the last successful Drive upload.
   *
   * Stored rather than read back from Drive so the "last backed up" line
   * renders instantly and offline — asking Drive would make the screen depend
   * on a network round trip to say something it already knows.
   */
  lastCloudBackupAt: 'last_cloud_backup_at',
  /** 'false' turns the daily Drive backup off; absent means on. */
  autoBackup: 'auto_backup_enabled',
  /** 'daily' | 'weekly' | 'monthly'; absent means daily. */
  autoBackupFrequency: 'auto_backup_frequency',
  /** ISO timestamp of the last local backup file written. */
  lastLocalBackupAt: 'last_local_backup_at',

  /*
   * `rate_auto_fetch`, `rate_mode`, `rate_history` and `rate_fetched_at` were
   * removed here.
   *
   * They belonged to the ORIGINAL single-scalar rate, which `bank_rates`
   * replaced: rates are now per bank, refreshed daily, and captioned with
   * their own timestamp. Nothing had read or written these four in a long
   * while, so on a real board `rate_history` sat frozen at one reading from
   * three weeks earlier while `bank_rates` updated every morning — two rate
   * systems on screen, one of them dead, with nothing saying which was which.
   *
   * The rows themselves are left in the database rather than migrated away:
   * they are inert, a delete would be the one destructive step in an otherwise
   * additive change, and a downgrade to an older build still finds its data.
   */

  /**
   * JSON list of per-BANK rates, as last fetched — see features/rates.
   *
   * Cached so the rates screen renders instantly and offline. The figures are
   * captioned with their own timestamp, so stale data is shown as stale rather
   * than passed off as current.
   */
  bankRates: 'bank_rates',
  /**
   * Per-currency cache keys, for a board holding more than one foreign
   * currency.
   *
   * `bankRates` alone was a single slot, so viewing EUR rates overwrote the USD
   * ones the board converts with. Namespacing by currency lets each stand on
   * its own — and USD keeps the unsuffixed key, so an existing cache survives
   * the change rather than being refetched on first launch.
   */
  bankRatesFor: (currency: string) =>
    currency.toUpperCase() === 'USD' ? 'bank_rates' : `bank_rates_${currency.toLowerCase()}`,
  bankRatesFetchedAtFor: (currency: string) =>
    currency.toUpperCase() === 'USD'
      ? 'bank_rates_fetched_at'
      : `bank_rates_fetched_at_${currency.toLowerCase()}`,
  /** ISO timestamp of the last successful per-bank fetch. */
  bankRatesFetchedAt: 'bank_rates_fetched_at',
  /**
   * The last salary-bank rate the app successfully resolved.
   *
   * Kept separately from the full `bankRates` blob so the fallback survives
   * anything that invalidates that cache — a source that drops the bank, a
   * schema change, a corrupt write. Rates move by fractions of a percent a
   * day, so yesterday's figure is far closer to the truth than any default.
   */
  lastBankRate: 'last_bank_rate',
  /**
   * The account a USD salary lands in, as a card id.
   *
   * Null means "infer it" — the app picks the USD account with income planned
   * against it (see `resolveSalaryCardId`), which is right for the common case
   * of exactly one. Set explicitly only when that inference is wrong, so most
   * users never see this and the rest can correct it.
   */
  salaryCardId: 'salary_card_id',
  /**
   * Whether to hide messages about accounts the user does not hold.
   *
   * For a phone number the carrier reassigned: the new owner stays on some
   * bank's alert list and receives a stranger's credits forever. OFF by
   * default — the feature discards messages, and defaulting to discard would
   * hide a real transaction from anyone whose accounts are not all entered
   * yet, with nothing on screen to explain the gap.
   */
  hideForeignAccounts: 'hide_foreign_accounts',
  /** 'false' turns the Smart Detect lock-screen card off; anything else = on. */
  lockScreenDetect: 'lock_screen_detect',
  /**
   * Account tails (JSON string[]) the user said are not theirs and not a bill —
   * hidden from the board's "messages from ••1234" rows. Settings travel in
   * every backup, so a hidden account stays hidden after a restore.
   */
  ignoredAccountTails: 'ignored_account_tails',
  /**
   * Card ids (JSON string[]) that always match the bank: every SMS balance
   * anchors them, the difference booked as "Unrecorded — per bank".
   */
  alwaysMatchBank: 'always_match_bank',
  /**
   * Card ids (JSON string[]) the user turned "Always match the bank" OFF for.
   * Matching is the default for every bank account since 2026-12-01, so the
   * stored list is the exceptions. Replaces `alwaysMatchBank` (opt-in).
   */
  bankMatchOff: 'bank_match_off',
} as const;
