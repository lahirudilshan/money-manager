import { create } from 'zustand';
import type { UserAnswer } from '~/features/sms/logic/userTeach';
import { settleClearMonths, createSmsSlice, recordBalanceCheckpoints, type LearningSms } from '~/store/smsSlice';
import { fileForMonth } from '~/store/paymentFiling';
import { attributeSmsPayments, repairSmsPaymentTimes, sameEventDuplicatePayments } from '~/features/accounts/logic/attributeSmsPayments';
import { alertMoment, checkpointFromSms } from '~/features/accounts/logic/balanceCheckpoints';
import { moneyInAccount } from '~/features/sms/logic/moneyIn';
import { defaultWallet, isWallet, newCashWallet } from '~/features/accounts/logic/wallets';
import { atmSourceAccount } from '~/features/sms/logic/atmSource';
import { sequenceCheckpoints } from '~/features/accounts/logic/balanceChain';
import { createActionsSelector, type ActionsOf } from '~/store/selectActions';
import { buildSchedule, paymentsElapsed, remainingBalance } from '~/features/loans/logic/amortization';
import { formatMoney, setDisplayCurrency, sumMinor, type Minor } from '~/shared/lib/money';
import type { AccountMove, AccountTransfer, BalanceCheckpoint, BillAccount, BillNotice, Offer } from '~/db/schema';

/** At most this many "offer for you" notifications a day. */
const OFFER_NOTIFY_PER_DAY = 2;

/** YYYY-MM-DD in local time. */
function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
import { billAccountKey } from '~/features/bills/logic/billAccounts';
import { endsLabel, readOffer } from '~/features/offers/logic/offerParser';
import { isForYou, isLive, offerReminders } from '~/features/offers/logic/offers';
import { faceValue, plannedForAccount, toLedgerLines } from '~/features/accounts/logic/accountLedger';
import { fromHomeMinor } from '~/features/accounts/logic/accountCurrency';
import type { PlanId } from '~/features/budget/logic/plans';
import { planForwardRefile } from '~/features/budget/logic/incomeArrival';
import {
  INCOME_CATEGORY_COLOR,
  INCOME_CATEGORY_ICON,
  INCOME_CATEGORY_NAME,
  findIncomeCategory,
  planIncomeCategory,
  planIncomeRepair,
} from '~/features/budget/logic/incomeCategory';
import {
  hasSiblingTie,
  nextSiblingSortOrder,
} from '~/features/budget/logic/sortOrder';
import { isFullyRepaid } from '~/features/buddyloans/logic/buddyLoans';
import {
  accountFragmentOf,
  FOREIGN_SKIP_REASON,
  isForeignAccountMessage,
  matchAccountLeg,
} from '~/features/sms/logic/accountMasks';
import { allocateRepayment, repayableLoans } from '~/features/buddyloans/logic/fromDraft';
import { buddyLoanRepo, buddyRepaymentRepo } from '~/db/repositories/buddyLoans';
import { refillRepo, startUnstartedItems, trackedItemRepo } from '~/db/repositories/trackers';
import { parseHeldBack } from '~/features/sync/logic/holdBack';
import { parseSyncFile, runSync, type SyncResult } from '~/features/sync/logic/syncDrive';
import { findSyncFileRequest, parseSyncFileId } from '~/features/backup/logic/driveSync';
import { exportSnapshot, insertMissingRows } from '~/features/backup/logic/backupRepo';
import { ALL_PARTS, snapshotFilename } from '~/features/backup/logic/backup';
import {
  parseLockAreas,
  parseLockScope,
  serializeLockAreas,
  type LockArea,
  type LockScope,
} from '~/shared/lib/lockPolicy';
import { backupHeader, decodeSyncContents, encodeSnapshotFile, unlockWithPassword } from '~/features/backup/logic/backupCodec';
import { hasBackupPassword, setBackupPassword } from '~/features/backup/logic/backupKey';
import {
  AUTO_BACKUP_LABEL,
  autoBackupFrequency,
  autoBackupsToPrune,
  FREQUENCY_RULE,
  isAutoBackupDue,
} from '~/features/backup/logic/autoBackup';
import { parseImageRef } from '~/shared/lib/imageRef';
import { isKeptLocally, localFile } from '~/shared/lib/imageCache';
import type { RecoveryReport } from '~/features/backup/logic/recoverRows';
import {
  applyUpload,
  attachmentPlacement,
  describeImageSync,
  isRetryable,
  nextBatch,
  pendingUploads,
  type ImageSyncReport,
  type UploadOutcome,
} from '~/features/backup/logic/imageSync';
import {
  deleteDriveBackup,
  downloadAttachment,
  isDriveAvailable,
  isSignedIn,
  listDriveBackupsResult,
  uploadAttachment,
  uploadBackup,
} from '~/features/backup/logic/googleDrive';
import { driveGateway } from '~/features/backup/logic/googleDrive';
import { deletePersistedImage } from '~/shared/lib/imageStorage';

/**
 * A stored repayment row, as the pure logic wants to see it.
 *
 * The logic module deliberately knows nothing about Drizzle's row types, so the
 * two are bridged here rather than by widening its signatures.
 */
function toRepaymentLike(row: BuddyRepayment) {
  return { id: row.id, amountMinor: row.amountMinor, paidOn: row.paidOn };
}

function matchedAccountMovement(
  cards: readonly Card[],
  parsed: ParsedSms,
  accountAmountMinor: number,
) {
  const match = matchAccountLeg(cards, accountFragmentOf(parsed));
  return {
    cardId: match?.account.id ?? null,
    cardLeg: match?.leg === 'foreign' ? ('foreign' as const) : null,
    accountAmountMinor: match ? Math.abs(accountAmountMinor) : null,
  };
}
import {
  calculateRatios,
  daysUntil,
  dueDateFor,
  isFlexibleDueDay,
  isSpend,
  monthlyAmount,
  nextDueDate,
  savingPlanProgress,
  type SavingPlan,
  type SavingPlanProgress,
  nextStatus,
  periodKey,
  resolveCardId,
  summariseBoard,
  summariseCategory,
  urgencyFor,
  type BoardTotals,
  type CategorySummary,
  type DueUrgency,
  type PlannedCategory,
  type Ratios,
  type SubcategoryStatus,
} from '~/features/budget/logic/planning';
import { accountLabel, resolveBrand } from '~/shared/data/banks';
import { foreignLineRate, isForeignLine, staleForeignEstimates } from '~/features/budget/logic/foreignPlan';
import { valueForeignIncome, type ForeignIncomeValue } from '~/features/budget/logic/foreignIncomeValue';
import { suggestCategoryIcon } from '~/shared/data/categoryIcons';
import { groupColors } from '~/shared/theme';
import {
  extractStatementBill,
  isRejectedAsNoise,
  looksTruncated,
  parseSms,
  readBalanceAlert,
  splitItemisedFee,
  type ParsedSms,
} from '~/features/sms/logic/smsParser';
import {
  declaredIncomeFor,
  isBankChargeLine,
  orderDraftsWithFees,
  reconcileSms,
  type SmsDraft,
} from '~/features/sms/logic/smsReconcile';
import {
  isGenericTypeLabel,
  merchantKey,
  planRuleUpsert,
  transferAmountKey,
  type MerchantRule,
} from '~/features/sms/logic/merchantRules';
import { observationsFrom, planCatalogMerge } from '~/features/sms/logic/catalogSync';
import { shareableSender } from '~/features/sms/logic/smsSender';
import {
  findGroupForProposal,
  findLineForHint,
  proposalDeclined,
  proposalForHint,
  proposalKeyFor,
} from '~/features/sms/logic/hintCatalog';
import type { CategoryHint } from '~/features/sms/logic/smsCategoryHints';
import { logSmsIntake } from '~/features/sms/logic/smsIntakeLog';
import { isCatalogConfigured, pullRules, pushObservations } from '~/shared/lib/catalogApi';
import { getDeviceId } from '~/shared/lib/deviceId';
import { syncBudgetStyles } from '~/features/budget/services/budgetStyles';
import { categoryKinds } from '~/features/budget/logic/trackOnly';
import { recoverSkippedBills, recoverUnreadable, reloadTemplates, seedAndReloadTemplates, syncTemplates, teachSmartDetect } from '~/features/sms/services/smartLearn';
import { onForeground, onNetworkRestored } from '~/shared/lib/network';
import {
  cancelInternalTransfers,
  cancelReversals,
  inferOwnAccounts,
  splitMergedMessages,
  EMPTY_SUMMARY,
  fingerprintMessage,
  type DrainSummary,
} from '~/features/sms/logic/smsInbox';
import {
  countWaiting,
  drainInbox,
  ensureInboxExists,
  migrateLegacyInbox,
  watchInbox,
} from '~/features/sms/logic/smsInboxFile';
import { clearTables, DEBT_CATEGORY_ID, expoDb, initialiseDatabase } from '../db/client';
import { journal, journalChanged, offerUndo, rollBack, type Journal } from '~/shared/lib/undo';
import {
  tablesToClear,
  type ResetAreaKey,
  type ResetMode,
} from '~/features/backup/logic/resetPlan';
import {
  cardRepo,
  categoryRepo,
  houseRepo,
  accountTransferRepo,
  accountMoveRepo,
  balanceCheckpointRepo,
  categoryStateRepo,
  fundingRepo,
  incomeRepo,
  loanRepo,
  merchantRuleRepo,
  billAccountRepo,
  offerRepo,
  billNoticeRepo,
  meterReadingRepo,
  settingsRepo,
  smsInboxRepo,
  smsLogRepo,
  attachmentRepo,
  stateRepo,
  subcategoryRepo,
  vehicleRepo,
  maintenanceMarkRepo,
  fuelEntryRepo,
  healthPersonRepo,
  transactionRepo,
  transactionSplitRepo,
  SETTINGS_KEYS,
} from '../db/repositories';
import { isFuelLine } from '~/features/fuel/logic/fuelCharge';
import { applyFuelChoice, keepFillInStep, syncFuelNote, type FuelChoice } from '~/features/fuel/services/fuelCharges';
import { seedHealthSample } from '~/features/health/logic/seedHealth';
import { syncAllMaintenanceReminders } from '~/features/fuel/services/maintenanceReminders';
import {
  cancelAllReminders,
  syncCycleReminders,
  notifyDraftsImported,
  notifyNewOffer,
  syncOfferReminders,
} from '~/shared/lib/notifications';
import {
  isOngoing,
  LOAN_LINE_ICON,
  supportsSavingPlan,
  type NewVehicle,
  type MaintenanceMark,
  type NewMaintenanceMark,
  type Vehicle,
  type HealthPerson,
  type TrackedItem,
  type NewTrackedItem,
  type NewRefill,
  type RefillRow,
  type BuddyLoan,
  type BuddyRepayment,
  type NewBuddyLoan,
  type NewBuddyRepayment,
  type NewHealthPerson,
} from '../db/schema';
import { isHouseScopedHint, isHouseScopedName, PLACEHOLDER_HOUSES } from '~/features/budget/logic/houses';
import { mergeSubsetOrder } from '~/shared/lib/reorder';
import { parseEnabled, reorderMiniApps, toggleMiniApp, type MiniAppId } from '~/shared/lib/miniApps';
import { readCachedRates } from '~/features/rates/logic/bankRatesApi';
import {
  parseRateTable,
  withLegacyUsdRate,
  type RateTable,
} from '~/features/rates/logic/rateTable';
import { defaultCurrencyForRegion } from '~/features/rates/logic/currencies';
import { deviceRegion } from '~/features/rates/logic/deviceRegion';
import { salaryRateCurrency } from '~/features/rates/logic/useSalaryRate';
import { BANK_RATE_CURRENCIES, type BankRate, type BankRatesByCurrency } from '~/features/rates/logic/bankRates';
import { standardRateFor } from '~/features/rates/logic/standardRate';
import { billAccumulatesPerHouse } from '~/features/budget/logic/houses';
import type {
  Card,
  Category,
  House,
  NewHouse,
  CategoryFundingStatus,
  CategoryState,
  Income,
  Loan,
  NewCard,
  NewCategory,
  NewIncome,
  NewLoan,
  NewSubcategory,
  NewTransaction,
  Subcategory,
  SubcategoryState,
  Transaction,
} from '../db/schema';

/**
 * Screen state. SQLite reads here are synchronous and fast, so the store keeps
 * plain arrays and re-reads after every mutation — derived values can never
 * drift from the database, at the cost of a full refresh per write.
 */

export interface AppState {
  ready: boolean;
  needsOnboarding: boolean;
  period: string;
  cards: Card[];
  /**
   * Properties whose bills the user pays — see `houses` in db/schema.ts.
   *
   * Empty on a setup that has never used the feature, and length 1 for the
   * overwhelmingly common single-home case; the UI keys off the count to stay
   * invisible until a second house exists (see core/houses.ts).
   */
  houses: House[];
  categories: Category[];
  subcategories: Subcategory[];
  states: Map<string, SubcategoryState>;
  /** Per-category bulk-transfer status for the current period. */
  categoryStates: Map<string, CategoryState>;
  fundingTotals: Map<string, Minor>;
  /**
   * SUM of child transactions per subcategory, for the period. A foreign
   * income line's sum is its VALUE (see `foreignIncome`), not what its
   * arrivals were booked at.
   */
  transactionTotals: Map<string, Minor>;
  /**
   * Foreign-currency income lines that received money this month, valued as
   * converted-at-the-rate-got + held-at-today's-rate (`valueForeignIncome`).
   */
  foreignIncome: Map<string, ForeignIncomeValue>;
  /**
   * This month's spend per HOUSE, from anywhere on the board.
   *
   * Lets a property's own line report what that property really cost —
   * transfers sent to it PLUS the bills tagged to it, which previously sat
   * under Living and were counted nowhere against the house.
   */
  houseTotals: Map<string, Minor>;
  /**
   * Every month's money movements — what the running account balances are
   * built from (see `features/accounts/logic/accountLedger`).
   *
   * The fields above are the VIEWED month only, which is right for the board
   * and wrong for a balance: an account holds the sum of every month, not the
   * one on screen.
   */
  history: {
    states: SubcategoryState[];
    transactions: Transaction[];
    transfers: AccountTransfer[];
    /** Bank-confirmed moves between the user's own accounts. */
    moves: AccountMove[];
    /** Every line and category, ARCHIVED ones too: their payments still moved money. */
    lines: Subcategory[];
    categories: Category[];
    /** Balances the bank reported (or the user typed) — the ledger's anchors. */
    checkpoints: BalanceCheckpoint[];
    /** The user's explicit salary-account pick, when they made one. */
    chosenSourceCardId: string | null;
  };
  incomes: Income[];
  loans: Loan[];
  currency: string;
  usdRate: number;
  /**
   * Rates for every currency held, keyed by code (see core/rateTable.ts).
   *
   * Kept ALONGSIDE `usdRate` rather than replacing it outright: the rate-fetch
   * screens and the salary conversion still speak in terms of one headline
   * pair, while every cross-currency sum reads this. `refreshSettings` folds
   * the scalar in, so the two can never disagree about USD.
   */
  rates: RateTable;
  /**
   * Per-bank USD rates, as last fetched — see features/rates.
   *
   * Held in STORE state, not read straight from settings at the point of use.
   * The launch refresh writes them after the dashboard has already mounted, and
   * a screen reading the settings row directly has nothing to tell it the value
   * changed — so the dollar figure beside "money to move" stayed blank until
   * the next cold start. Putting them here makes that arrival a re-render.
   */
  bankRates: BankRate[];
  /**
   * Every cached currency's bank rows — "USD", "AED", "EUR"… A board paid in
   * more than one currency converts each line at ITS currency's bank rate;
   * `bankRates` above is only the salary currency's slice.
   */
  bankRatesByCurrency: BankRatesByCurrency;
  /** 'system' follows the OS; 'light'/'dark' force a mode. */
  themeMode: 'system' | 'light' | 'dark';
  /**
   * Whether Face ID / Touch ID / passcode is required before the app's contents
   * are shown. Off by default — this is a local-only budgeting app, and locking
   * it should be the user's choice rather than a hurdle everyone inherits.
   */
  appLockEnabled: boolean;
  /** How much of the app the lock covers — whole app, private areas, or a custom pick. */
  appLockScope: LockScope;
  /** The areas a `custom` scope locks. */
  appLockAreas: LockArea[];
  /**
   * Subscription tier. Local-only for now — there is no billing behind it, so
   * it shapes what the UI offers rather than enforcing anything.
   */
  plan: PlanId;

  /**
   * Parsed-from-SMS transactions awaiting the user's Yes/Edit/No. Held in
   * memory only — a draft is either confirmed into the board or dismissed, so
   * there is nothing to persist. Newest first.
   */
  smsDrafts: SmsDraft[];
  /**
   * The account each bank message of the last 60 days named — reviewed or not.
   * What `selectUnknownAccounts` reads: an account the user never added keeps
   * texting even once its messages have been dealt with.
   */
  recentAccountFragments: string[];
  /** The recent bank messages those fragments came from, same order. */
  recentAccountMessages: ParsedSms[];
  /** Tails hidden from the unknown-account rows — see `ignoreUnknownAccount`. */
  ignoredAccountTails: string[];
  /**
   * Accounts the user took OFF "Always match the bank" — on by default for
   * every bank account. Read through `matchedBankIds`. See SETTINGS_KEYS.bankMatchOff.
   */
  bankMatchOff: string[];
  setAlwaysMatchBank: (cardId: string, on: boolean) => void;

  /**
   * The learned merchant → line map, mirrored from the database so
   * `ingestSmsText` can reconcile synchronously. Grows whenever the user
   * resolves a draft (see `confirmDraft`).
   */
  merchantRules: MerchantRule[];

  /**
   * Bill accounts the user has named — nickname and house per electricity /
   * water / phone account. See features/bills/logic/billAccounts.
   */
  billAccounts: BillAccount[];

  /** Shop and card offers read from promotion SMS — see features/offers. */
  offers: Offer[];
  refreshOffers: () => void;
  /**
   * Read a message the transaction classifier rejected as an offer. Stores it,
   * notifies when it is new and for this user, and re-plans the reminders.
   * Returns whether it was an offer.
   */
  captureOffer: (raw: string, receivedAt?: Date) => boolean;
  /** "Remind me" before it ends. */
  saveOffer: (id: string, saved: boolean) => void;
  dismissOffer: (id: string) => void;
  /**
   * Name a bill account and say which house it is for. Re-matches the queue so
   * waiting drafts pick the house up.
   */
  saveBillAccount: (input: {
    accountNumber: string;
    biller: string | null;
    nickname: string | null;
    houseId: string | null;
  }) => void;

  /**
   * Bills the biller says are owed — payment reminders and statements. Read
   * through `selectOpenBillNotices`; see features/bills/logic/billNotices.
   */
  billNotices: BillNotice[];
  refreshBillNotices: () => void;
  /** Hide a notice — paid some other way, or not the user's bill. */
  dismissBillNotice: (id: string) => void;
  /** Say which bill line a notice is for; every later notice from that account follows. */
  setBillNoticeLine: (id: string, subcategoryId: string | null) => void;

  /**
   * Whether this device exchanges anonymous merchant→category data with the
   * shared catalog.
   *
   * No UI toggles it: syncing is invisible and always on, because the payload
   * carries no personal data — a merchant key and a coarse amount band — and a
   * switch would only invite someone to turn off the thing making their own
   * detection better. Kept as a settings key so it can be disabled without a
   * new build if that ever becomes necessary.
   */
  catalogSyncEnabled: boolean;
  /** ISO timestamp of the last successful sync. Diagnostic only. */
  catalogSyncedAt: string | null;
  /** True while a sync is in flight, so a second cannot start alongside it. */
  catalogSyncing: boolean;

  /**
   * Enabled mini-app ids, exactly as stored — see core/miniApps.ts.
   *
   * Kept as the raw string rather than a parsed set so the store holds one
   * primitive: every reader goes through `enabledMiniApps`, which validates
   * against the registry on the way out.
   */
  miniApps: string;
  setMiniAppEnabled: (id: MiniAppId, on: boolean) => void;
  /** Saved home-grid order of add-on ids, raw — see `enabledMiniApps`. */
  miniAppsOrder: string;
  /** Persist the home grid's new arrangement of the visible add-ons. */
  setMiniAppsOrder: (visibleIds: string[]) => void;

  /** Vehicles for the fuel mini-app. Empty unless it has been used. */
  vehicles: Vehicle[];
  /** Family members tracked by the health add-on — see core/miniApps.ts. */
  healthPeople: HealthPerson[];
  /**
   * Tracked items only — never their refills.
   *
   * The list is small and every screen needs it for a header; refills are read
   * from the repository by the screen showing them, as the fuel add-on does
   * with fill-ups.
   */
  trackedItems: TrackedItem[];
  /**
   * Money lent to people — see core/miniApps.ts.
   *
   * Unlike the health add-on's records, these DO live in the store: the
   * dashboard's "Coming up" section needs them on every render to show a debt
   * falling due beside the bills, so reading them per-screen would leave the
   * reminder out of the one place it matters. Both tables are small — a handful
   * of rows each — so the cost is negligible even for the majority who never
   * enable it, where they are simply empty.
   */
  buddyLoans: BuddyLoan[];
  buddyRepayments: BuddyRepayment[];
  addBuddyLoan: (input: Omit<NewBuddyLoan, 'id'>) => BuddyLoan;
  updateBuddyLoan: (id: string, patch: Partial<NewBuddyLoan>) => void;
  deleteBuddyLoan: (id: string) => void;
  /** Settle or write off a debt, stamping the date it was closed. */
  closeBuddyLoan: (id: string, status: 'paid' | 'written_off') => void;
  /** Move a settled or written-off debt back to outstanding. */
  reopenBuddyLoan: (id: string) => void;
  /**
   * Log a part payment. Settles the loan automatically once the repayments
   * cover it, so the user is never left with "LKR 0 left" still outstanding.
   */
  addBuddyRepayment: (input: Omit<NewBuddyRepayment, 'id'>) => void;
  deleteBuddyRepayment: (id: string) => void;
  addVehicle: (input: Omit<NewVehicle, 'id'>) => Vehicle;
  updateVehicle: (id: string, patch: Partial<NewVehicle>) => void;
  deleteVehicle: (id: string) => void;
  /** "Done here" / "does not apply" against the maintenance schedule. */
  addMaintenanceMark: (input: Omit<NewMaintenanceMark, 'id'>) => MaintenanceMark;
  removeMaintenanceMark: (id: string) => void;
  /**
   * Merge this phone's data with the other paired device, through Drive.
   *
   * Returns the result rather than storing it: the screen shows what moved, and
   * a failure needs a message the user can act on.
   */
  runDriveSync: () => Promise<SyncResult>;
  /** Whether the shared sync file is password-encrypted ('none' when there is no file yet). */
  probeSyncFile: () => Promise<'encrypted' | 'plain' | 'none' | 'offline'>;
  /**
   * Give this phone the backup password for sync: unlocks the shared file's
   * key when it is encrypted, otherwise sets `password` as the new one.
   */
  unlockSync: (password: string) => Promise<boolean>;
  /**
   * Push any photo not yet in Drive, a batch at a time.
   *
   * Separate from `runDriveSync` because attachments are binary files rather
   * than rows in the shared JSON, and because this runs unattended: the photo
   * is already saved locally and the user is not waiting on it.
   */
  uploadPendingImages: () => Promise<ImageSyncReport>;
  /**
   * Add the given tables' missing rows from the Drive sync file — see
   * recoverRows.ts. Used to bring back buddy loans, which no backup carried.
   */
  recoverFromDriveSync: (tables: readonly string[]) => Promise<RecoveryReport>;
  /** The automatic Drive backup, if due at the chosen frequency — see autoBackup.ts. */
  runAutoBackup: (appVersion: string) => Promise<'done' | 'skipped' | 'failed'>;
  /**
   * Fetch photos and PDFs that are in Drive but not on this phone — after a
   * restore or on a second phone. Bounded per pass; returns how many arrived.
   */
  downloadMissingImages: () => Promise<number>;
  /**
   * Add an item AND start its first one — adding it means one is in use from
   * `startedOn` (today unless given). Logging the next one ends this one and
   * records exactly how long it lasted.
   */
  addTrackedItem: (input: Omit<NewTrackedItem, 'id'>, startedOn?: Date) => TrackedItem;
  updateTrackedItem: (id: string, patch: Partial<NewTrackedItem>) => void;
  /** Archive keeps the price history; only an explicit delete discards it. */
  archiveTrackedItem: (id: string, archived: boolean) => void;
  deleteTrackedItem: (id: string) => void;
  /**
   * Record a replacement.
   *
   * `logAs` is optional and off by default: Smart Detect usually catches the
   * same purchase from the bank SMS, so writing a transaction here too would
   * double-count it. When given, the expense is written and its id kept on the
   * refill so deleting one cleans up the other.
   */
  addRefill: (
    input: Omit<NewRefill, 'id' | 'transactionId'>,
    /** `cardId`: the account it was PAID FROM (a cash wallet, a card) when not the line's own. */
    logAs?: { subcategoryId: string; name: string; cardId?: string | null } | null,
  ) => RefillRow;
  updateRefill: (id: string, patch: Partial<NewRefill>) => void;
  deleteRefill: (id: string) => void;
  addHealthPerson: (input: Omit<NewHealthPerson, 'id'>) => HealthPerson;
  updateHealthPerson: (id: string, patch: Partial<NewHealthPerson>) => void;
  deleteHealthPerson: (id: string) => void;

  initialise: () => Promise<void>;
  /**
   * Reload every slice. The launch/restore path, and the safe default when a
   * mutation's blast radius is not obvious.
   */
  refresh: () => void;
  /**
   * Reload only the board: cards, houses, categories, lines, this period's
   * states and totals, incomes and loans.
   *
   * Most mutations touch nothing else, and the full `refresh` also re-reads a
   * dozen settings keys, the merchant-rule table and the mini-app tables — so
   * calling this instead keeps a bill tap from re-reading data it cannot have
   * changed. Splitting on these lines (rather than per-table) keeps the
   * invariant the store is built on: derived board values are always read back
   * together, so they cannot drift from each other.
   */
  refreshBoard: () => void;
  /**
   * Re-derive the home-currency plan of every line set in another currency
   * ("Salary, USD 2,500") from today's rate. See features/budget/logic/foreignPlan.
   */
  reestimateForeignLines: () => void;
  /** Re-value this month's foreign income (converted at the rate got, the rest at today's). */
  revalueForeignIncome: () => void;
  /** Reload the settings-backed slice, and republish the display currency. */
  refreshSettings: () => void;
  /** Reload the mini-app tables (vehicles, health people). */
  refreshMiniAppData: () => void;
  /** Reload the learned merchant → line map. */
  refreshMerchantRules: () => void;
  setPeriod: (period: string) => void;
  setCurrency: (currency: string) => void;
  setUsdRate: (rate: number) => void;
  setThemeMode: (mode: 'system' | 'light' | 'dark') => void;
  setAppLockEnabled: (enabled: boolean) => void;
  /** Set what the lock covers. Callers confirm identity first when it weakens the lock. */
  setAppLockScope: (scope: LockScope, areas: LockArea[]) => void;
  setPlan: (plan: PlanId) => void;
  /**
   * Mirror the shared catalog locally, then push this device's corrections.
   * Never throws; returns null when it did not run.
   */
  syncCatalog: () => Promise<{ inserted: number; updated: number; shared: number } | null>;
  /** Offer one resolved draft, with its transaction shape, to the catalog. */
  contributeDraft: (draft: SmsDraft, subcategoryId: string) => Promise<void>;
  /**
   * Create the board line a draft's hint points at, then log the draft against
   * it. Returns the line's id, or null when the hint has no catalog home.
   */
  createLineForDraft: (
    draftId: string,
    overrides?: { amountMinor?: Minor; fuel?: FuelChoice },
  ) => string | null;
  resetAllData: () => Promise<void>;
  /**
   * Erase part of the data: the records only (setup kept), or chosen areas.
   * `everything` goes through `resetAllData`, which also restarts setup.
   */
  clearData: (mode: ResetMode, areas?: readonly ResetAreaKey[]) => Promise<void>;
  completeOnboarding: () => void;

  /** Toggle a bill between pending and paid. */
  cycleStatus: (subcategoryId: string) => void;
  setStatus: (subcategoryId: string, status: SubcategoryStatus) => void;
  setActual: (subcategoryId: string, actualMinor: Minor | null) => void;
  logTransaction: (
    subcategoryId: string,
    input: {
      status: SubcategoryStatus;
      actualMinor?: Minor | null;
      note?: string | null;
      imageUri?: string | null;
      /** When it happened. Decides the month; defaults to the viewed period. */
      date?: Date;
      /** Which property this payment was for — see core/houses.ts. */
      houseId?: string | null;
      /** The month it is FOR, when the user picked one. Absent: the same rule as Smart Detect. */
      period?: string;
      /** The user saw and chose the month — no NEEDS YOU question afterwards. */
      monthChecked?: boolean;
    },
  ) => void;
  /** Mark every bill in a category paid or pending at once. */
  markCategory: (categoryId: string, status: SubcategoryStatus) => void;

  /** Set the category's bulk-transfer status (the salary→account move). */
  setCategoryTransfer: (categoryId: string, status: CategoryFundingStatus) => void;
  /** Toggle the category's bulk-transfer status. */
  /**
   * Mark an account's money as moved, or undo it. The dashboard's "money to
   * move" action — see the implementation for why this writes through to the
   * categories the account funds.
   */
  toggleAccountTransfer: (cardId: string) => void;
  /**
   * Money moved between the user's own accounts, recorded by hand: a top-up,
   * a rebalance, a USD→LKR conversion at the rate the bank gave. `sentMinor`
   * in the sending leg's currency, `receivedMinor` in the receiving one's —
   * they differ exactly when currencies do. `fromCardId` null: from outside.
   */
  moveMoney: (move: {
    fromCardId: string | null;
    fromLeg?: 'foreign' | null;
    toCardId: string;
    toLeg?: 'foreign' | null;
    sentMinor: number;
    receivedMinor: number;
    at: Date;
    note?: string | null;
  }) => void;
  /** Undo a hand-recorded move. */
  removeMove: (id: string) => void;
  /** Create a Cash wallet account (money in hand). See `features/accounts/logic/wallets`. */
  addCashWallet: (nickname?: string) => Card;
  /**
   * An ATM withdrawal from Smart Detect, filed as what it is: a MOVE from the
   * bank into a cash wallet (made on the spot if there is none), not spending.
   * The cash is spent later, each purchase "paid from" the wallet.
   */
  moveDraftToWallet: (draftId: string, walletId?: string | null) => void;
  /**
   * A transfer that arrived in one of your accounts, with no line to file it
   * on: record it as money in to that account (from outside Dayly). False when
   * the message names no account of yours. See `moneyInAccount`.
   */
  logDraftAsMoneyIn: (draftId: string) => boolean;
  /**
   * Record money moved INTO an account for the viewed month, as the user
   * states it: how much (in the receiving account's currency), when, and from
   * which account — a card id, `EXTERNAL_SOURCE`, or null for the salary account.
   */
  recordAccountTransfer: (
    cardId: string,
    move: { amountMinor: number; at: Date; fromCardId: string | null; matchedAmountMinor?: number | null },
    /** The month this funds — next month's, sent early on the 30th. Default: the board's month. */
    period?: string,
  ) => void;
  /**
   * The user says this account holds `balanceMinor` NOW — from their banking
   * app. Recorded as a checkpoint the ledger anchors to.
   */
  /** `leg: 'foreign'` sets the card's second-currency balance, in that currency. */
  /**
   * The user's own figure for an account. `at` dates it in the past — "use the
   * bank's balance from its last SMS" anchors at that message, so entries
   * recorded after it still count. `note` labels the statement line.
   */
  setAccountBalance: (
    cardId: string,
    balanceMinor: Minor,
    leg?: 'foreign',
    options?: { at?: Date; note?: string },
  ) => void;
  /**
   * Mark every category an account funds as transferred — one-way, for the
   * automatic confirmation from a matching bank credit. Returns whether
   * anything actually changed.
   */
  markAccountTransferred: (cardId: string, matchedAmountMinor?: number | null) => boolean;
  /** Per-account transfer state for the viewed period, keyed by cardId. */
  accountTransferStates: Map<string, AccountTransfer>;

  fundCategory: (categoryId: string, amountMinor: Minor, note?: string) => void;
  unfundCategory: (categoryId: string) => void;

  reorderCategories: (orderedIds: string[]) => void;
  /**
   * Reorder accounts. `orderedIds` may be a SUBSET (the Accounts list shows
   * bank accounts, not credit cards); the rest keep their slots.
   */
  reorderCards: (orderedIds: string[]) => void;
  /**
   * Reorder the bills inside ONE category.
   *
   * Scoped to a single category on purpose — `sortOrder` on a subcategory is
   * only ever compared against its siblings, so the ids passed must all share a
   * parent.
   */
  reorderSubcategories: (categoryId: string, orderedIds: string[]) => void;

  /**
   * `color` is OPTIONAL, not omitted.
   *
   * The user now picks one in the category form (see `categoryColors.ts`), and
   * that choice must survive; the rotating palette below remains for the
   * callers that create a category without a user in the loop — the SMS
   * auto-file path and the learned-category path.
   */
  addCategory: (input: Omit<NewCategory, 'id' | 'color'> & { color?: string }) => Category;
  updateCategory: (id: string, patch: Partial<NewCategory>) => void;
  /**
   * Track a category without a budget (true), or keep budgeting it (false).
   * Either answer is kept so Dayly never asks again, and — when sharing is on —
   * offered to other users as a vote on that KIND of spending (never its name).
   */
  setCategoryTrackOnly: (id: string, trackOnly: boolean) => void;
  /**
   * Move every category and expense line funded by one account onto another.
   *
   * For splitting a single account into a foreign "salary lands here" account
   * and a local "bills are paid from here" one. Income is left where it is.
   */
  moveAccountFunding: (fromCardId: string, toCardId: string) => void;
  /**
   * Delete a category and its lines. Refuses — reporting why — when it holds a
   * loan installment, since removing that would leave the debt owed with no
   * bill on the board. Callers should surface `reason` rather than assume the
   * delete happened.
   */
  deleteCategory: (id: string) => { ok: boolean; reason?: string };

  addSubcategory: (input: {
    name: string;
    categoryId: string;
    plannedMinor: Minor;
    type?: 'income' | 'expense';
    frequency?: NewSubcategory['frequency'];
    icon?: string;
    cardId?: string | null;
    dueDay?: number | null;
    loanId?: string | null;
    /** Saving-plan fields; see `subcategories` in schema.ts. */
    planTargetMinor?: Minor | null;
    planDueDate?: Date | null;
    planStartDate?: Date | null;
    /**
     * Which month a one-time cost belongs to, as a period key.
     *
     * Only meaningful on a `one_time` line. Left unset it defaults to the
     * board's current period — the month the user is looking at while adding
     * it, which is the one they mean.
     */
    onceInPeriod?: string | null;
    /** Whether payments on this line are attributed to a house. */
    houseScoped?: boolean;
    /** Default house for this line's payments — see core/houses.ts. */
    houseId?: string | null;
    /** A figure set in another currency — see features/budget/logic/foreignPlan. */
    foreignAmountMinor?: Minor | null;
    foreignCurrency?: string | null;
    /** An income that funds next month — see `fundsNextMonth` in paymentMonth.ts. */
    fundsNextMonth?: boolean | null;
  }) => Subcategory;
  updateSubcategory: (id: string, patch: Partial<Subcategory>) => void;
  deleteSubcategory: (id: string) => void;
  /** Move a subcategory under a different parent category. */
  changeSubcategoryParent: (id: string, newCategoryId: string) => void;

  /** Add an entry to an ongoing subcategory. Period is derived from `date`. */
  addTransaction: (input: {
    subcategoryId: string;
    name: string;
    amountMinor: Minor;
    date: Date;
    note?: string | null;
    imageUri?: string | null;
    /** Which property this spend was for — see core/houses.ts. */
    houseId?: string | null;
    /** The account it moved through, when not the line's own. */
    cardId?: string | null;
    /** Which vehicle a fuel payment was for, and its fill-up if typed. */
    fuel?: FuelChoice;
    /** Add beside the month's payments: a second tank is not a correction of the first. */
    keepOthers?: boolean;
    /** The month it is FOR, when the user picked one. Absent: the same rule as Smart Detect. */
    period?: string;
    /** The user saw and chose the month — no NEEDS YOU question afterwards. */
    monthChecked?: boolean;
    /** What moved in the account's other currency (USD 2,500), with `amountMinor` its home value. */
    foreignAmountMinor?: Minor | null;
    foreignCurrency?: string | null;
    /** Moved on the card's foreign-currency leg (DFCC USD …7427). */
    cardLeg?: 'foreign' | null;
  }) => void;
  /** Set or clear the vehicle of a fuel payment. */
  setTransactionFuel: (id: string, choice: FuelChoice) => void;
  updateTransaction: (id: string, patch: Partial<NewTransaction>) => void;
  /**
   * Answer NEEDS YOU's "which month is this for?" on an early/late payment:
   * keep it in its month or move it to `period`. Clears `monthCheck` either way.
   */
  settleMonthCheck: (transactionId: string, period: string) => void;
  /**
   * Replace an existing transaction's splits — an empty list removes them and
   * returns the entry to a single line.
   */
  setTransactionSplits: (
    transactionId: string,
    parts: readonly { subcategoryId: string; amountMinor: number; note?: string | null }[],
  ) => void;
  deleteTransaction: (id: string) => void;

  addCard: (input: Omit<NewCard, 'id' | 'color'>) => Card;
  updateCard: (id: string, patch: Partial<NewCard>) => void;
  /**
   * Re-pair and re-match every queued message after an account's identifying
   * numbers change, so a correction reaches messages that already arrived.
   */
  recheckQueueAfterAccountChange: () => void;
  deleteCard: (id: string) => void;

  addIncome: (input: Omit<NewIncome, 'id'>) => void;
  updateIncome: (id: string, patch: Partial<NewIncome>) => void;
  deleteIncome: (id: string) => void;

  /** `payDay` is the loan line's due day (1–31; 0 = flexible). Omitted → follows the Debt category. */
  addLoan: (input: Omit<NewLoan, 'id'>, payDay?: number) => void;
  /** Change a loan's terms; the board line's installment is re-derived. */
  updateLoan: (id: string, patch: Partial<NewLoan>, payDay?: number) => void;
  deleteLoan: (id: string) => void;

  /**
   * Parse an incoming SMS (from a deep link, share sheet, or paste) into a
   * draft transaction and queue it for confirmation.
   *
   * Returns the new draft's id; `null` when the text was not a recognisable
   * money movement; or the literal `'duplicate'` when an identical raw text is
   * already queued. The three are distinguished because callers report the
   * outcome to the user, and a duplicate is a success (the draft exists) while
   * null is a failure (nothing was understood).
   */
  /** `sender`: who sent it, from the Shortcuts action — see smsSender.ts. */
  ingestSmsText: (text: string, sender?: string | null) => string | 'duplicate' | null;
  /**
   * Import everything the Shortcuts automation has appended to the inbox file,
   * then clear it. Safe to call when the feature is off or the file is missing.
   */
  drainSmsInbox: () => DrainSummary;
  /**
   * Rebuild the review queue from the `sms_inbox` table, re-matching each row
   * against the board as it stands now.
   */
  loadSmsDrafts: () => void;
  /**
   * Retroactively apply the intake rules (noise rejection, own-account transfer
   * pairing) to rows already queued. Returns how many were retired.
   */
  pruneSmsQueue: () => number;
  /**
   * Watch the inbox folder and drain as messages land, for updates while the
   * app is open. Returns an unsubscribe function. Does not replace the
   * launch/foreground drains — iOS fires no events while the app is suspended.
   */
  watchSmsInbox: () => () => void;
  /**
   * Drain the inbox, re-pair the queue and refresh the review list in one call —
   * the whole detection cycle, for a screen that has just come into view.
   *
   * Exists so the dashboard can sync on focus without reproducing the ordering
   * the foreground handler already gets right (drain, then prune across the
   * WHOLE queue, then load). Cheap and idempotent when nothing arrived: the
   * drain's re-entrancy guard absorbs an overlapping call, and a drain that
   * imports nothing does no writes.
   */
  syncSmsNow: () => void;
  /**
   * Reload the board only if the database was written since it last loaded.
   * Returns whether it reloaded. Cheap: one SQLite counter read.
   */
  refreshBoardIfChanged: () => boolean;
  /**
   * Bank messages that arrived but are not readable YET — a format Smart
   * Detect has not learned. Shown on the dashboard as "reading…" so a message
   * that is being learned is never simply absent. Each leaves the list on the
   * drain after its format is learned, when it becomes a normal draft.
   */
  smsLearning: LearningSms[];
  /** "Not a transaction" — stop retrying and showing this unreadable message. */
  dismissLearningSms: (fingerprint: string) => void;
  /** Ask the AI about this message's format again, right now. */
  retryLearningSms: (fingerprint: string) => void;
  /**
   * The user says what an unreadable message is. Smart Detect learns the
   * format from the answer (offline) and the message takes effect: a bill
   * reminder becomes a notice, money moved becomes a draft — or, when the
   * format cannot be learned, 'manual' says to open the add screen instead.
   */
  teachLearningSms: (fingerprint: string, answer: UserAnswer) => 'learned' | 'recorded' | 'manual' | 'gone';
  /** Messages waiting in the inbox file, without consuming them. */
  smsInboxWaiting: number;
  /** Re-read the waiting count from disk. */
  refreshInboxCount: () => void;
  /**
   * Confirm a queued draft: log it against the chosen bill for the current
   * period (reusing logTransaction), then remove it from the queue. Overrides
   * let the confirm card apply the user's edits before logging. A no-op if the
   * draft has no target subcategory.
   */
  confirmDraft: (
    draftId: string,
    overrides?: {
      /** Which vehicle a fuel payment was for, and its fill-up if typed. */
      fuel?: FuelChoice;
      subcategoryId?: string;
      amountMinor?: Minor;
      /**
       * What the payment WAS, in the user's words.
       *
       * The bank's merchant string is a starting point, not an answer — a
       * transfer or an unnamed debit arrives as "SMS transaction", which tells
       * the user nothing when they read the line back. Manual entry has always
       * asked "What was it?"; this is the same question on the confirm path.
       */
      name?: string;
      note?: string | null;
      /**
       * WHEN the payment happened.
       *
       * The confirm screen seeds this from the message and lets the user
       * correct it, so an undated alert no longer logs silently as "now" —
       * see `draftDate`. Absent means "use the message's own date", which is
       * what every caller that does not ask the user still wants.
       */
      date?: Date;
      /** Which property this payment was for — see core/houses.ts. */
      houseId?: string | null;
      /**
       * The month ("YYYY-MM") the payment is FOR, when the user picked one.
       * Absent: worked out by `paymentMonth` (a late salary is last month's).
       */
      period?: string;
      /**
       * The user SAW and chose the month (the confirm screen's month picker),
       * so an early/late filing needs no NEEDS YOU question afterwards.
       */
      monthChecked?: boolean;
      /** The lines of the hand-typed entries this message pairs with (a split typed as two). */
      pairLines?: readonly string[];
      /**
       * SPLIT this payment across several budget lines.
       *
       * One 5,000 shop is one debit and one SMS, but often not one budget line
       * — 3,000 groceries and 2,000 pet food. When supplied, the parts must sum
       * to the payment (`validateSplit` enforces it at the UI boundary) and the
       * money is recorded as ONE transaction whose allocation lives in
       * `transaction_splits`, so the app still agrees with the bank statement.
       *
       * Absent for the ordinary case, which is unchanged.
       */
      splits?: readonly { subcategoryId: string; amountMinor: Minor; note?: string | null }[];
    },
  ) => void;
  /** Discard a queued draft without logging it. */
  dismissDraft: (draftId: string) => void;
  /** The message was money moving between the user's own accounts, recorded as a move — not income or spend. */
  resolveDraftAsMove: (draftId: string, reason?: string) => void;
  /**
   * "This account is my <bill>": teach every account named by these messages
   * to land on that line — a card's payment receipts on the card's bill, the
   * electricity account's statements and receipts on Electricity — then
   * re-match the queue so drafts already waiting pick it up.
   */
  linkAccountToBill: (accounts: readonly string[], subcategoryId: string) => void;
  /** Hide an unknown account's row for good ("not mine, not a bill"). */
  ignoreUnknownAccount: (tail: string) => void;
  /**
   * Record a detected transfer as a LOAN instead of an expense.
   *
   * Money lent to a friend is an asset coming back, not spending — logging it
   * as a transaction overstated the month by the whole amount, and dismissing
   * the message lost the record. This writes the buddy-loan row and resolves
   * the draft WITHOUT touching `transactions`.
   *
   * The draft resolves as `dismissed` rather than `confirmed`: nothing was
   * added to the board, and the status enum has no third option. Its
   * fingerprint still blocks the same message from re-importing.
   */
  logDraftAsBuddyLoan: (
    draftId: string,
    input: Omit<NewBuddyLoan, 'id'>,
  ) => BuddyLoan | null;
  /**
   * Record a detected transfer as paying BACK an open loan with `personName`
   * — money out against what the user borrowed, money in against what they
   * lent. Spread over that person's open loans oldest first (see
   * `allocateRepayment`). Writes no transaction and resolves the draft.
   * Returns false, writing nothing, when the person is owed less than this.
   */
  logDraftAsBuddyRepayment: (
    draftId: string,
    input: { personName: string; amountMinor: number; paidOn: Date; note?: string | null },
  ) => boolean;

  /** Add a property whose bills are tracked separately. See core/houses.ts. */
  addHouse: (input: Omit<NewHouse, 'id'>) => House;
  updateHouse: (id: string, patch: Partial<NewHouse>) => void;
  /** Mark one house as the user's own home — demotes any previous holder. */
  setPrimaryHouse: (id: string) => void;
  /**
   * Remove a house. Payments that referenced it keep their amounts and simply
   * become unattributed, so deleting a label never changes a month's total.
   */
  deleteHouse: (id: string) => void;
}

/**
 * Bring back messages skipped as "not one of your accounts" that no longer are.
 *
 * The skip was final: a payment hidden because ••5891 was not yet added stayed
 * hidden after the account WAS added, or after "Ignore other people's
 * accounts" was switched off — on the real device, eight of the user's own
 * card payments (fuel, groceries, dinner) were lost this way. Run whenever
 * the answer can change: an account added or edited, or the toggle changed.
 */
export function requeueSkippedForeign(get: () => AppState): number {
  const hideForeign = settingsRepo.get(SETTINGS_KEYS.hideForeignAccounts) === 'true';
  const owned = get().cards.map((card) => ({
    id: card.id,
    accountNumber: card.accountNumber,
    last4: card.last4,
    foreignAccountNumber: card.foreignAccountNumber,
    foreignLast4: card.foreignLast4,
  }));

  let requeued = 0;
  /*
   * IGNORED rows too: "not a transaction" was the parser's verdict at the
   * time, and a parser fix should recover what it used to miss — NWSDB's
   * water bill sat ignored until the classifier learned it. A row the current
   * parser still rejects is left exactly as it is.
   */
  const candidates = [
    ...smsLogRepo.recent(5000, 'skipped').filter((row) => row.reason === FOREIGN_SKIP_REASON),
    ...smsLogRepo.recent(5000, 'ignored'),
  ];
  for (const row of candidates) {
    const parsed = parseSms(row.raw);
    if (!parsed) continue;
    if (hideForeign && isForeignAccountMessage({ accounts: owned, fragment: parsed.account })) {
      continue;
    }
    const result = get().ingestSmsText(row.raw);
    if (result === null) continue;
    smsLogRepo.record({
      raw: row.raw,
      fingerprint: fingerprintMessage(row.raw),
      outcome: 'queued',
      reason:
        row.outcome === 'ignored'
          ? 'Brought back — now recognised as a transaction'
          : 'Brought back — the account is yours now',
      amountMinor: parsed.amountMinor,
      merchant: parsed.merchant,
      kind: parsed.kind,
      occurredOn: parsed.date,
    });
    requeued += 1;
  }
  return requeued;
}

/**
 * Icons that mean "nothing better was found", not "the user chose this".
 *
 * Categories created before the icon catalog was filled out were assigned one
 * of these as a fallback, so a board can end up with four different bills all
 * showing a shopping basket — which makes the category grid unscannable, since
 * the icon is the first thing the eye lands on.
 */
const PLACEHOLDER_ICONS = new Set(['basket-outline', 'repeat-outline', 'albums-outline']);


/**
 * Re-suggest icons for categories still sitting on a placeholder.
 *
 * Only placeholders are touched: an icon the user picked deliberately, or one
 * the catalog already matched well, is left exactly as it is. Idempotent — once
 * a category has a real icon it never qualifies again, so this is a no-op on
 * every launch after the first.
 */
function repairGenericCategoryIcons(): void {
  for (const category of categoryRepo.all()) {
    if (!PLACEHOLDER_ICONS.has(category.icon)) continue;
    const suggested = suggestCategoryIcon(category.name);
    // Only replace when the catalog has something genuinely different to say.
    if (suggested && suggested !== category.icon) {
      categoryRepo.update(category.id, { icon: suggested });
    }
  }
}

/**
 * Give tied categories a stable order.
 *
 * `sort_order` defaults to 0 in the DDL, so every category created without an
 * explicit one shares position 0 and their relative order is left to whatever
 * SQLite returns — which can change between launches, making the board appear
 * to reshuffle itself. On the user's device Income, Debt and an auto-created
 * "Bank & fees" were all at 0, so a category holding a 25-rupee bank fee could
 * sort above their salary.
 *
 * Only ties are touched, and existing relative order is preserved (the query is
 * already ordered), so a board the user has deliberately arranged is renumbered
 * to exactly the order it is already displaying. Idempotent: once every
 * category has a distinct index there is nothing left to change.
 */
/**
 * Drop learned rules that send a whole merchant to the Bank charges line.
 *
 * A split fee is named after its parent — "HNB ATM Withdrawal" for both the
 * 10,000 withdrawal and its 30.00 charge — so confirming the fee taught
 * "hnb atm withdrawal -> Bank charges", and every later withdrawal from that
 * merchant inherited it. A learned rule outranks the parser, the kind and the
 * keywords, so the withdrawals sat on the charges line no matter what the
 * parser said about them.
 *
 * `confirmDraft` no longer writes such a rule, but that only stops NEW ones:
 * a device that already learned it stays wrong forever, because nothing
 * revisits a stored rule. This clears the ones already written.
 *
 * Deliberately narrow. Only rules pointing at a bank-charges line, and only
 * where the pattern is not itself fee vocabulary — a rule the user genuinely
 * taught for a merchant that only ever charges fees ("cefts transfer charges")
 * is correct and stays. What is removed is a rule whose pattern names a
 * transaction ("atm withdrawal", "transfer") but resolves to charges.
 */
function repairFeePoisonedMerchantRules(): void {
  const chargeLineIds = new Set(
    subcategoryRepo
      .all()
      .filter((sub) => isBankChargeLine(sub.name))
      .map((sub) => sub.id),
  );
  if (chargeLineIds.size === 0) return;

  for (const rule of merchantRuleRepo.all()) {
    if (rule.source !== 'learned') continue;
    if (!rule.subcategoryId || !chargeLineIds.has(rule.subcategoryId)) continue;
    // A pattern that names a fee belongs on the charges line; leave it.
    if (/\b(?:charge|charges|fee|fees|stamp duty|commission)\b/i.test(rule.pattern)) continue;
    // A pattern that names a movement does not.
    if (!/\b(?:atm|withdrawal|withdraw|transfer|purchase|pos|cash)\b/i.test(rule.pattern)) continue;
    merchantRuleRepo.remove(rule.id);
  }
}

/**
 * Teach the transfer-amount tier from transfers the user already filed.
 *
 * `transferAmountKey` rules are learned on confirm, so a device that filed its
 * sister's 11,000 allowance by hand twice before that tier existed would still
 * get no suggestion for the third. Reading the confirmed queue back fills it.
 *
 * Insert-only: an existing rule is never strengthened or re-pointed here, so
 * running on every launch changes nothing after the first.
 */
function learnTransferAmountsFromHistory(): void {
  const lines = new Set(subcategoryRepo.all().map((sub) => sub.id));
  const known = new Set(merchantRuleRepo.all().map((rule) => rule.pattern));
  for (const { raw, subcategoryId } of smsInboxRepo.confirmedWithLine()) {
    if (!subcategoryId || !lines.has(subcategoryId)) continue;
    const parsed = parseSms(raw);
    if (!parsed || !isGenericTypeLabel(parsed.merchant)) continue;
    // Transfers only — a fee is filed by its own kind, never by its amount.
    if (parsed.kind !== 'transfer_out' && parsed.kind !== 'transfer_in') continue;
    const key = transferAmountKey(parsed.account, parsed.amountMinor);
    if (!key || known.has(key)) continue;
    const upsert = planRuleUpsert(key, subcategoryId, null, [], true);
    if (upsert) merchantRuleRepo.apply(upsert);
    known.add(key);
  }
}

/**
 * Anchor every account to the balances its stored bank messages reported.
 *
 * Checkpoints are recorded as messages arrive, so a device that received its
 * alerts before they existed would otherwise keep its wrong, inferred balances
 * until the next message for each account. Every message is still on the
 * device — queue and log — so the history is read back once. Insert-only and
 * de-duplicated by message, so running it on every launch adds nothing new.
 */
function learnBalancesFromHistory(get: () => AppState): void {
  // A message Smart Detect could not read still states the balance — read
  // just that (dated messages only: a re-read has no arrival time).
  const entries = smsInboxRepo.everyRawMessage().flatMap((raw) => {
    const sms = parseSms(raw) ?? readBalanceAlert(raw);
    return sms ? [{ raw, sms }] : [];
  });
  recordBalanceCheckpoints(get, entries);
  /*
   * Own-account transfers never enter Smart Detect — they live only in the
   * log — but their alerts still anchored a balance. Give those checkpoints
   * their amounts too (update only: the log never creates a balance here).
   */
  const { cards, currency } = get();
  for (const row of smsLogRepo.recent(5000, 'skipped')) {
    const sms = parseSms(row.raw);
    if (!sms) continue;
    const cp = checkpointFromSms(sms, cards, currency);
    if (!cp) continue;
    balanceCheckpointRepo.rehome(fingerprintMessage(row.raw), cp.cardId, cp.leg);
    if (cp.amountMinor != null) balanceCheckpointRepo.fillAmount(fingerprintMessage(row.raw), cp.amountMinor);
  }
}

/**
 * Re-derive each account's stored "last 4" from the number it belongs to.
 *
 * The tail is what several matchers fall back on, and two of the user's were
 * wrong: Salary (…5584) held its USD leg's 7427, and Online (…6796) an old
 * 3824. Every message for those accounts then matched nothing by tail.
 */
function repairAccountTails(): void {
  for (const card of cardRepo.all()) {
    const tail = (card.accountNumber ?? '').replace(/\D/g, '').slice(-4);
    const foreignTail = (card.foreignAccountNumber ?? '').replace(/\D/g, '').slice(-4);
    const patch: { last4?: string; foreignLast4?: string } = {};
    if (tail.length === 4 && card.last4 !== tail) patch.last4 = tail;
    if (foreignTail.length === 4 && card.foreignLast4 !== foreignTail) patch.foreignLast4 = foreignTail;
    if (Object.keys(patch).length > 0) cardRepo.update(card.id, patch);
  }
}

/**
 * Payments saved from an SMS before account matching worked, moved onto the
 * account their message names (see attributeSmsPayments). Idempotent: once a
 * payment carries its account it is never looked at again.
 */
function repairSmsPaymentAccounts(): void {
  const lines = new Map(subcategoryRepo.all().map((line) => [line.id, line]));
  const categoryCard = new Map(categoryRepo.all().map((category) => [category.id, category.cardId]));
  const patches = attributeSmsPayments({
    payments: transactionRepo.all(),
    lineAccount: (id) => {
      const line = lines.get(id);
      return line ? (line.cardId ?? categoryCard.get(line.categoryId) ?? null) : null;
    },
    accounts: cardRepo.all(),
    homeCurrency: settingsRepo.get(SETTINGS_KEYS.currency) || 'LKR',
    parse: parseSms,
  });
  for (const patch of patches) transactionRepo.update(patch.id, { cardId: patch.cardId, cardLeg: patch.cardLeg });
}

/** SMS payments whose time was lost to a UTC-midnight date — see `repairSmsPaymentTimes`. */
function repairSmsPaymentTimesAtLaunch(): void {
  const patches = repairSmsPaymentTimes({
    payments: transactionRepo.all(),
    parse: parseSms,
    moment: alertMoment,
  });
  for (const patch of patches) transactionRepo.update(patch.id, { date: patch.date });
}

/**
 * Undo a skip rule that was wrong (2026-11-30): the second of DFCC's two
 * loan deductions was hidden as "the rest of an installment already counted".
 * Both are real deductions; the hidden one goes back to Smart Detect.
 * Idempotent: once reopened, the row is pending and the log says so.
 */
function reopenWronglySkippedLoanDeductions(): void {
  for (const fingerprint of smsInboxRepo.skippedWithReason(
    'Rest of a loan installment already counted in full on the earlier alert',
  )) {
    if (smsInboxRepo.reopen(fingerprint)) {
      smsLogRepo.setOutcome(fingerprint, 'queued', 'Back for review: a real loan deduction');
    }
  }
}

/** Payments saved twice from one re-sent bank event — see `sameEventDuplicatePayments`. */
function removeSameEventDuplicatesAtLaunch(): void {
  for (const id of sameEventDuplicatePayments({ payments: transactionRepo.all(), parse: parseSms })) {
    transactionRepo.remove(id);
  }
}

/**
 * Every board has an Income category, at the top, in green/blue — everyone has
 * at least one income. Created empty when missing; see `planIncomeCategory`.
 */
/**
 * Every user has a Cash wallet — it is not optional.
 *
 * ATM cash moves INTO it and cash purchases are paid FROM it, so a missing
 * wallet would leave a withdrawal with nowhere to go but "spending". Run on
 * every board read (it is one array check when the wallet is there), which
 * also covers a fresh install, a restore and a sync that brought none.
 *
 * The id is fixed so two devices that each made one converge on a single row
 * when synced, and a once-archived default comes back instead of a duplicate.
 */
const DEFAULT_WALLET_ID = 'cash-wallet';
function ensureCashWallet(live: Card[]): Card[] {
  if (defaultWallet(live)) return live;
  const existing = cardRepo.byId(DEFAULT_WALLET_ID);
  if (existing) cardRepo.update(DEFAULT_WALLET_ID, { archivedAt: null });
  else cardRepo.create({ ...newCashWallet(live.length), id: DEFAULT_WALLET_ID, color: nextColor(live.length) });
  return cardRepo.all();
}

function ensureIncomeCategory(): void {
  const categories = categoryRepo.all();
  const plan = planIncomeCategory(categories, subcategoryRepo.all());
  if (plan.create) {
    const created = categoryRepo.create({
      name: INCOME_CATEGORY_NAME,
      icon: INCOME_CATEGORY_ICON,
      color: INCOME_CATEGORY_COLOR,
      defaultFrequency: 'monthly',
      sortOrder: 0,
    });
    categoryRepo.reorder([created.id, ...categories.map((category) => category.id)]);
    return;
  }
  if (plan.recolorId) categoryRepo.update(plan.recolorId, { color: INCOME_CATEGORY_COLOR });
  if (plan.reorder) categoryRepo.reorder(plan.reorder);
}

/**
 * Once: give each declared income its own line in the Income category, move
 * its arrivals there, and archive "Bank transfers in" (not income). See
 * `planIncomeRepair`.
 */
export function repairIncomeCategory(): void {
  if (settingsRepo.get(SETTINGS_KEYS.incomeRepairDone) === 'true') return;
  const categories = categoryRepo.all();
  const lines = subcategoryRepo.all();
  const incomeCategory = findIncomeCategory(categories, lines);
  if (!incomeCategory) return;
  const plan = planIncomeRepair({
    incomeCategoryId: incomeCategory.id,
    incomes: incomeRepo.all(),
    lines,
    transactions: transactionRepo.all(),
    rules: merchantRuleRepo.all(),
  });
  const lineFor = new Map<string, string>();
  for (const income of incomeRepo.all()) {
    const own = lines.find(
      (line) => line.type === 'income' && line.archivedAt == null && line.name.trim().toLowerCase() === income.name.trim().toLowerCase(),
    );
    if (own) lineFor.set(income.id, own.id);
  }
  for (const create of plan.createLines) {
    const created = subcategoryRepo.create({
      name: create.name,
      type: 'income',
      categoryId: incomeCategory.id,
      plannedMinor: create.plannedMinor,
      cardId: create.cardId,
      icon: create.icon,
      dueDay: 25,
      frequency: 'monthly',
      sortOrder: -1,
    });
    lineFor.set(create.incomeId, created.id);
  }
  for (const move of plan.moveTxns) {
    const target = lineFor.get(move.incomeId);
    if (target) transactionRepo.update(move.txnId, { subcategoryId: target });
  }
  for (const move of plan.moveRules) {
    const target = lineFor.get(move.incomeId);
    if (target) merchantRuleRepo.retarget(move.ruleId, target);
  }
  for (const id of plan.dropRules) merchantRuleRepo.remove(id);
  for (const id of plan.archiveLines) subcategoryRepo.archive(id);
  settingsRepo.set(SETTINGS_KEYS.incomeRepairDone, 'true');
}

/**
 * Once: move a forward income's arrivals (salary on the 25th) into the month
 * they fund — see `planForwardRefile`.
 */
function refileForwardIncome(): void {
  if (settingsRepo.get(SETTINGS_KEYS.incomeForwardRefileDone) === 'true') return;
  for (const move of planForwardRefile(subcategoryRepo.all(), transactionRepo.all())) {
    transactionRepo.update(move.txnId, { period: move.period });
  }
  settingsRepo.set(SETTINGS_KEYS.incomeForwardRefileDone, 'true');
}

function repairCategorySortOrder(): void {
  const categories = categoryRepo.all();
  if (!hasSiblingTie(categories)) return;

  categoryRepo.reorder(categories.map((category) => category.id));
}

/**
 * The same repair for the BILLS inside each category.
 *
 * `repairCategorySortOrder` fixed the top level and the identical fault one
 * level down went unnoticed, because a tie there is invisible until you try to
 * drag: onboarding assigns board-wide offsets, so "Living" was created holding
 * 4..9, and a bill added afterwards took the sibling count (7) and collided
 * with two rows already at 7. `byCategory` orders by `sort_order` alone, so
 * SQLite returns tied rows in whatever order it likes — the list draws one
 * arrangement, the drag writes indexes computed against it, and the next read
 * disagrees. The bill appears to spring back.
 *
 * Each category is renumbered INDEPENDENTLY and only when it actually holds a
 * tie: positions are compared between siblings and nowhere else, so one
 * category's dense range says nothing about another's, and an untied category
 * must not be rewritten just because its neighbour was. The rows are passed in
 * the order they are already displayed, so this makes the current arrangement
 * explicit without rearranging anything the user chose.
 */
function repairSubcategorySortOrder(): void {
  const categories = categoryRepo.all();

  for (const category of categories) {
    // Already ordered by `sort_order` — i.e. the arrangement being displayed.
    const siblings = subcategoryRepo.byCategory(category.id);
    if (!hasSiblingTie(siblings)) continue;

    subcategoryRepo.reorder(siblings.map((sibling) => sibling.id));
  }
}

/** Round-robin tint so every new item stays visually distinct with zero picker. */
function nextColor(existingCount: number): string {
  return groupColors[existingCount % groupColors.length];
}

/**
 * Whether a drain is in flight.
 *
 * Module-level rather than store state on purpose: it must be readable and
 * writable synchronously within one drain, and putting it in the store would
 * publish a meaningless flag to every subscriber and re-render the board twice
 * per import. See the guard in `drainSmsInbox`.
 */

/**
 * Fingerprints of messages already reported as unreadable this session.
 *
 * A message the parser cannot read is now LEFT IN THE FILE rather than
 * destroyed, so it is re-encountered on every poll tick. This keeps the
 * diagnostics panel showing it once instead of ten identical rows.
 *
 * Module-level and never pruned: it holds at most a handful of short strings
 * for the life of the process, and clearing it on drain would defeat the point.
 */

/**
 * What the dashboard is asking the user to move onto one account this month,
 * in that account's own currency — the figure a manual tick records.
 *
 * The same `plannedForAccount` that `selectAccountTransfers` shows, so the
 * amount recorded is the amount that was on screen when the user tapped.
 */
function plannedTransferFor(state: AppState, cardId: string): Minor {
  const card = state.cards.find((c) => c.id === cardId);
  if (!card) return 0;
  const lines = toLedgerLines(state.subcategories, state.categories);
  return fromHomeMinor(plannedForAccount(lines, cardId, state.period), card, state.currency, state.rates);
}

/**
 * What ticking a bill paid costs when no figure is typed: its face value as the
 * plan stands NOW, frozen onto the month so a later plan edit cannot rewrite it.
 */
function paidAmountFor(state: AppState, subcategoryId: string): Minor | null {
  const line = state.subcategories.find((s) => s.id === subcategoryId);
  if (!line || isOngoing(line.frequency)) return null;
  return faceValue(line);
}

export { learnTransferAmountsFromHistory, learnBalancesFromHistory, repairAccountTails, repairSmsPaymentAccounts, repairSmsPaymentTimesAtLaunch, removeSameEventDuplicatesAtLaunch };

/** True while an automatic backup runs, so a launch and a resume cannot overlap. */
let autoBackupRunning = false;

/**
 * How many Drive photos one download pass fetches. A restore of a year of
 * receipts would otherwise be one long burst; the rest come on the next pass.
 */
const IMAGE_DOWNLOAD_BATCH = 25;

/** The pass `uploadPendingImages` is running, so a second call joins it. */
let uploadInFlight: Promise<ImageSyncReport> | null = null;

const MAX_UPLOAD_PASSES = 20;

/** One bounded upload pass — see `uploadPendingImages`. */
async function runUploadPass(get: () => AppState): Promise<ImageSyncReport> {
  const pending = pendingUploads(attachmentRepo.withImages());
  // Only what this phone can send: a file that is gone held a place in every
  // batch, and ten of them stopped every photo behind them for good.
  const batch = nextBatch(pending.filter((item) => localFile(item.localUri) !== null));
  if (batch.length === 0) return { uploaded: 0, failed: 0, remaining: 0 };

  const outcomes: UploadOutcome[] = [];
  for (const item of batch) {
    // Health papers are filed by person, kind and year — see attachmentPlacement.
    const placement = attachmentPlacement(
      item,
      item.table === 'health_documents' ? attachmentRepo.healthDocumentMeta(item.rowId) : undefined,
      // Documents add-on files mirror the user's own folders in Drive.
      item.table === 'doc_files' ? attachmentRepo.docFileMeta(item.rowId) : undefined,
    );
    const result = await uploadAttachment(localFile(item.localUri) ?? item.localUri, placement.filename, placement.folders);

    if (!result.ok) {
      outcomes.push({
        ok: false,
        table: item.table,
        rowId: item.rowId,
        error: result.error,
        retryable: isRetryable(result),
      });
      continue;
    }

    const outcome = applyUpload(item, result.id);
    if (outcome.ok) attachmentRepo.setImageRef(item.table, item.rowId, outcome.nextStored);
    outcomes.push(outcome);
  }

  /*
   * No refresh unless something was written. The rows that changed hold a
   * new reference to the SAME photo, so nothing on screen looks different —
   * re-reading every slice to redraw identical pixels is work for nothing.
   */
  const report = describeImageSync(outcomes, pending.length);
  if (report.uploaded > 0) get().refreshBoard();
  return report;
}

/**
 * Batches, until every photo is in Drive or a batch gets nowhere (offline,
 * signed out). The cap stops a Drive that keeps answering oddly from looping.
 */
async function uploadUntilDone(get: () => AppState): Promise<ImageSyncReport> {
  let report = await runUploadPass(get);
  let sent = report.uploaded;
  for (let pass = 1; pass < MAX_UPLOAD_PASSES && report.uploaded > 0 && report.remaining > 0; pass += 1) {
    report = await runUploadPass(get);
    sent += report.uploaded;
  }
  return { ...report, uploaded: sent };
}

/** The shared sync file's contents, null when there is none, 'offline' when Drive is unreachable. */
async function locateSyncFile(): Promise<{ fileId: string; contents: string } | null | 'offline'> {
  const token = await driveGateway.token();
  if (!token) return 'offline';
  let fileId: string | null | undefined = settingsRepo.get(SETTINGS_KEYS.syncFileId);
  if (!fileId) {
    const folder = await driveGateway.folder(token);
    if (!folder) return 'offline';
    const found = await driveGateway.send(findSyncFileRequest(token, folder));
    if (!found) return 'offline';
    fileId = parseSyncFileId(found);
  }
  if (!fileId) return null;
  const downloaded = await driveGateway.download(fileId);
  if (!downloaded.ok || !downloaded.contents) return 'offline';
  return { fileId, contents: downloaded.contents };
}

/**
 * Pin the payments of the chosen lines to the account they were paid from
 * (their CURRENT resolved account), just before something changes which
 * account the line uses. Entries and ticks with no account of their own read
 * the line's — so without this, giving Rent a new bank moved every past rent
 * payment to that bank and rewrote both balances back to the first month.
 * Same as a bank: changing where a standing order pays from never edits the
 * statements already printed.
 */
function pinLinesToTheirAccount(
  pick: (line: Subcategory, account: string | null) => boolean,
): void {
  const categoryCard = new Map(
    categoryRepo.allIncludingArchived().map((category) => [category.id, category.cardId ?? null]),
  );
  for (const line of subcategoryRepo.allIncludingArchived()) {
    const account = resolveCardId(line.cardId, categoryCard.get(line.categoryId) ?? null);
    if (!account || !pick(line, account)) continue;
    transactionRepo.pinAccount(line.id, account);
    stateRepo.pinAccount(line.id, account);
  }
}

/**
 * Run a store action so it can be undone EXACTLY.
 *
 * Every table is journalled around the action (see `journal`): whatever it
 * wrote — the payment, its split parts, a learned merchant rule, a log row,
 * the Smart Detect message's status — is recorded with its before-image.
 * Undo rolls all of it back in one database transaction, refuses if any of
 * those rows changed since (so it never overwrites a later edit), and then
 * reloads every slice of app state, so screen and database agree.
 */
function undoable(
  action: () => void,
  describe: () => { message: string; detail?: string; finalize?: () => void } | null,
): void {
  const changes = journal(expoDb, 'all', action);
  if (!journalChanged(changes)) return;
  const offer = describe();
  if (!offer) return;
  offerUndo(offer.message, () => undoJournal(changes), offer.detail, offer.finalize);
}

function undoJournal(changes: Journal): boolean {
  let done = false;
  try {
    done = rollBack(expoDb, changes);
  } catch (error) {
    console.warn('[undo] rollback failed', error);
    done = false;
  }
  if (done) {
    const st = useAppStore.getState();
    st.refresh();
    st.loadSmsDrafts();
  }
  return done;
}

/**
 * Rows this connection has written since it opened — SQLite's `total_changes()`.
 * Every write the app makes goes through this one connection, so an unchanged
 * count means the board on screen is still exactly what the database holds.
 */
function databaseWrites(): number {
  try {
    return (expoDb.getFirstSync('SELECT total_changes() AS n') as { n: number } | null)?.n ?? -1;
  } catch {
    return -1;
  }
}

/** The write count and month the board was last loaded at; see `refreshBoardIfChanged`. */
let boardLoadedAt: { writes: number; period: string } = { writes: -2, period: '' };

export const useAppStore = create<AppState>((set, get, api) => ({
  ready: false,
  needsOnboarding: false,
  period: periodKey(new Date()),
  cards: [],
  houses: [],
  categories: [],
  subcategories: [],
  states: new Map(),
  categoryStates: new Map(),
  accountTransferStates: new Map(),
  fundingTotals: new Map(),
  transactionTotals: new Map(),
  foreignIncome: new Map(),
  houseTotals: new Map(),
  history: {
    states: [],
    transactions: [],
    transfers: [],
    moves: [],
    lines: [],
    categories: [],
    checkpoints: [],
    chosenSourceCardId: null,
  },
  incomes: [],
  loans: [],
  currency: 'LKR',
  usdRate: 300,
  rates: {},
  bankRates: [],
  bankRatesByCurrency: {},
  themeMode: 'system',
  appLockEnabled: false,
  appLockScope: 'all',
  appLockAreas: [],
  // Premium for now: the paid tier is enabled by default until billing exists.
  plan: 'premium',
  smsDrafts: [],
  recentAccountFragments: [],
  recentAccountMessages: [],
  ignoredAccountTails: [],
  bankMatchOff: [],
  merchantRules: [],
  billAccounts: [],
  offers: [],
  billNotices: [],
  catalogSyncEnabled: true,
  catalogSyncedAt: null,
  catalogSyncing: false,
  miniApps: '',
  miniAppsOrder: '',
  vehicles: [],
  healthPeople: [],
  trackedItems: [],
  buddyLoans: [],
  buddyRepayments: [],

  async initialise() {
    initialiseDatabase();
    // Ship the well-known merchants before the first refresh reads them, so a
    // fresh install already recognises the common chains.
    merchantRuleRepo.seed();
    repairGenericCategoryIcons();
    repairCategorySortOrder();
    ensureIncomeCategory();
    repairIncomeCategory();
    refileForwardIncome();
    repairSubcategorySortOrder();
    // Items added before "adding = first one in use" get their first entry.
    try {
      startUnstartedItems();
    } catch {
      // The tracker tables are created on first use; nothing to start yet.
    }
    repairFeePoisonedMerchantRules();
    repairAccountTails();
    // After the tails: matching reads them.
    repairSmsPaymentAccounts();
    /*
     * Once per install: these re-read every saved payment's message, and only
     * rows saved by older versions need them — new intake prevents both.
     */
    if (settingsRepo.get(SETTINGS_KEYS.smsPaymentRepairDone) !== 'true') {
      repairSmsPaymentTimesAtLaunch();
      removeSameEventDuplicatesAtLaunch();
      reopenWronglySkippedLoanDeductions();
      settingsRepo.set(SETTINGS_KEYS.smsPaymentRepairDone, 'true');
    }
    learnTransferAmountsFromHistory();
    get().refresh();
    // Needs the cards loaded (it matches messages to them), hence after refresh.
    learnBalancesFromHistory(get);
    get().refreshBoard();
    set({
      ready: true,
      needsOnboarding: settingsRepo.get(SETTINGS_KEYS.onboarded) !== 'true',
    });

    /*
     * Move a pre-rename inbox to the current path first, so anything queued at
     * the old location is picked up by the drain below rather than stranded.
     * A no-op on every device that never used the old path.
     */
    migrateLegacyInbox();

    /*
     * Import anything the Shortcuts automation queued while the app was closed.
     *
     * Synchronous and BEFORE the sync: this is local file work measured in
     * milliseconds, and it is the reason someone opened the app — seeing their
     * transactions waiting is the whole feature.
     */
    /*
     * Put the placeholder houses on a board that has none.
     *
     * Houses were introduced as an onboarding step, which silently excluded
     * everybody who had already finished onboarding: they end up with zero
     * houses, so the picker can never appear and the feature is invisible.
     * Seeding here gives an existing install a working set immediately, and the
     * names are placeholders the user renames (or replaces at re-onboarding).
     *
     * Guarded on the table being EMPTY, so it runs at most once and can never
     * re-add a house the user deliberately deleted.
     */
    if (houseRepo.all().length === 0) {
      for (const house of PLACEHOLDER_HOUSES) get().addHouse(house);
    }

    get().drainSmsInbox();

    // Messages an earlier build or setting wrongly set aside — see
    // `requeueSkippedForeign`. Cheap: only skipped/ignored log rows are read.
    try {
      requeueSkippedForeign(get);
    } catch (error) {
      console.warn('Skipped-message requeue failed:', error);
    }

    /*
     * Retire queued rows the CURRENT rules would never have queued.
     *
     * Runs after the drain so this launch's arrivals are pruned alongside
     * whatever was already waiting — the two halves of a transfer are commonly
     * split across sessions, and pairing needs both in the same pass.
     *
     * Idempotent, so the usual case is a no-op scan of a short list.
     */
    get().pruneSmsQueue();

    /*
     * Show anything still awaiting review from previous sessions.
     *
     * This is what the durable queue buys: before, a draft the user did not act
     * on before closing the app was gone, because the file had already been
     * cleared and the draft only ever lived in memory.
     */
    // Templates AI taught this device must be in the parser before the queue
    // is re-parsed, or a learned format reads as unreadable until next launch.
    seedAndReloadTemplates();
    get().loadSmsDrafts();
    settleClearMonths(get);

    /*
     * React to messages that arrive while the app is open. Never unsubscribed:
     * it lives exactly as long as the store, which lives as long as the app.
     */
    get().watchSmsInbox();

    /*
     * Refresh the catalog at launch, deliberately UN-AWAITED.
     *
     * The app is already fully usable at this point — detection reads the
     * catalog SQLite already holds — so a first launch on a dead connection
     * must not sit behind a download. Data lands whenever it lands.
     */
    void get().syncCatalog();

    /*
     * Re-read messages an OLDER build could not read. A parser update (the
     * bill-reminder reader, for one) otherwise helps only messages that arrive
     * after it — the reminder already sitting in "Couldn't read" stayed there.
     * Offline and cheap: it parses only the few unreadable rows on record.
     */
    // One-time codes kept by older builds: delete their text for good.
    smsLogRepo.purgeOneTimeCodes();

    try {
      if (recoverUnreadable(() => get()) + recoverSkippedBills(() => get()) > 0) get().pruneSmsQueue();
    } catch {
      // Never worth failing a launch over.
    }

    // Let AI teach Smart Detect from whatever it could not handle offline.
    // Background and self-limiting — see features/sms/services/smartLearn.ts.
    void teachSmartDetect(() => get());

    /*
     * ...and again whenever the app returns to the foreground.
     *
     * Without this, someone who opened the app on a train keeps whatever catalog
     * they had until they fully relaunch. Foregrounding is a good proxy for
     * "might have signal now", and `syncCatalog` is cheap when nothing changed —
     * the cursor means an up-to-date device fetches an empty page.
     *
     * Never unsubscribed: it lives exactly as long as the store, which lives as
     * long as the app.
     */
    /*
     * Catalog only. The SMS inbox has its own foreground handler inside
     * `watchSmsInbox`, so draining here as well would import twice on every
     * return to the app.
     */
    onNetworkRestored(() => {
      void get().syncCatalog();
      void teachSmartDetect(() => get());
    });
  },

  refreshBoardIfChanged() {
    const changes = databaseWrites();
    // -1 = the counter could not be read: reload rather than risk a stale board.
    if (changes >= 0 && changes === boardLoadedAt.writes && get().period === boardLoadedAt.period) return false;
    get().refreshBoard();
    return true;
  },

  refreshBoard() {
    const { period } = get();
    set({
      cards: ensureCashWallet(cardRepo.all()),
      houses: houseRepo.all(),
      categories: categoryRepo.all(),
      subcategories: subcategoryRepo.all(),
      states: stateRepo.byPeriod(period),
      categoryStates: categoryStateRepo.byPeriod(period),
      accountTransferStates: accountTransferRepo.byPeriod(period),
      fundingTotals: fundingRepo.totalsByPeriod(period),
      transactionTotals: transactionRepo.totalsByPeriod(period),
      foreignIncome: new Map(),
      houseTotals: transactionRepo.houseTotalsByPeriod(period),
      history: {
        states: stateRepo.all(),
        transactions: transactionRepo.all(),
        transfers: accountTransferRepo.all(),
        moves: accountMoveRepo.all(),
        lines: subcategoryRepo.allIncludingArchived(),
        categories: categoryRepo.allIncludingArchived(),
        // Same-moment alerts in their real order — see `sequenceCheckpoints`.
        checkpoints: sequenceCheckpoints(balanceCheckpointRepo.all()),
        chosenSourceCardId: settingsRepo.get(SETTINGS_KEYS.salaryCardId) ?? null,
      },
      incomes: incomeRepo.all(),
      loans: loanRepo.all(),
    });
    get().reestimateForeignLines();
    boardLoadedAt = { writes: databaseWrites(), period };
  },

  reestimateForeignLines() {
    const state = get();
    const context = {
      homeCurrency: state.currency || 'LKR',
      bankRatesByCurrency: state.bankRatesByCurrency,
      rates: state.rates,
      savedUsdRate: state.usdRate,
    };
    const bankIdOf = (line: { categoryId: string; cardId: string | null }) => {
      const categoryCardId = state.categories.find((c) => c.id === line.categoryId)?.cardId ?? null;
      const card = state.cards.find((c) => c.id === (line.cardId ?? categoryCardId));
      if (!card) return null;
      const brand = resolveBrand(card);
      return brand.id === 'other' ? null : brand.id;
    };

    let changed = false;

    /*
     * A board income line seeded from a declared foreign income ("Salary",
     * USD 2,500 at 300 → LKR 750,000) learns its currency once, so its plan
     * starts following the rate. Only on an exact name AND amount match — the
     * pair onboarding wrote together — so a line the user re-typed is untouched.
     */
    const foreignCurrency = salaryRateCurrency(state);
    for (const line of state.subcategories) {
      if (line.type !== 'income' || isForeignLine(line)) continue;
      const declared = state.incomes.find(
        (income) =>
          income.isActive &&
          income.foreignAmount != null &&
          income.foreignAmount > 0 &&
          income.name.trim().toLowerCase() === line.name.trim().toLowerCase() &&
          income.amountMinor === line.plannedMinor,
      );
      if (!declared) continue;
      subcategoryRepo.update(line.id, {
        foreignAmountMinor: Math.round(declared.foreignAmount! * 100),
        foreignCurrency: (declared.foreignCurrency || foreignCurrency).toUpperCase(),
      });
      changed = true;
    }

    const lines = changed ? subcategoryRepo.all() : state.subcategories;
    for (const { id, plannedMinor } of staleForeignEstimates(lines, bankIdOf, context)) {
      subcategoryRepo.update(id, { plannedMinor });
      changed = true;
    }
    // Re-entrant by design: the second pass finds nothing stale and stops.
    if (changed) {
      get().refreshBoard();
      return;
    }
    get().revalueForeignIncome();
  },

  revalueForeignIncome() {
    const state = get();
    const home = (state.currency || 'LKR').toUpperCase();
    const context = {
      homeCurrency: home,
      bankRatesByCurrency: state.bankRatesByCurrency,
      rates: state.rates,
      savedUsdRate: state.usdRate,
    };
    const cardOf = (id: string | null) => (id ? state.cards.find((c) => c.id === id) : undefined);
    const lineCardIdOf = (line: Subcategory) =>
      line.cardId ?? state.categories.find((c) => c.id === line.categoryId)?.cardId ?? null;
    const receivesHome = (cardId: string, leg: string | null) =>
      leg !== 'foreign' && (cardOf(cardId)?.currency ?? home).toUpperCase() === home;

    const next = new Map<string, ForeignIncomeValue>();
    for (const line of state.subcategories) {
      if (line.type !== 'income' || !isForeignLine(line)) continue;
      const lineCardId = lineCardIdOf(line);
      const card = cardOf(lineCardId);
      const brand = card ? resolveBrand(card) : null;
      const value = valueForeignIncome({
        line: { id: line.id, cardId: line.cardId, foreignCurrency: line.foreignCurrency },
        period: state.period,
        transactions: state.history.transactions,
        moves: state.history.moves,
        lineCardId,
        receivesHome,
        /*
         * Today's rate only for this month (and ahead). A finished month's
         * held dollars keep the rate they landed at, so past income does not
         * drift with the exchange rate.
         */
        todayRate:
          state.period >= periodKey(new Date())
            ? foreignLineRate(line.foreignCurrency, brand && brand.id !== 'other' ? brand.id : null, context)
            : null,
      });
      if (value) next.set(line.id, value);
    }

    // Swap the old valuation out of the sums and the new one in.
    const totals = new Map(state.transactionTotals);
    let moved = false;
    for (const id of new Set([...state.foreignIncome.keys(), ...next.keys()])) {
      const before = state.foreignIncome.get(id);
      const after = next.get(id);
      const delta = (after ? after.totalHome - after.bookedHome : 0) - (before ? before.totalHome - before.bookedHome : 0);
      if (delta === 0 && Boolean(before) === Boolean(after)) continue;
      totals.set(id, (totals.get(id) ?? 0) + delta);
      moved = true;
    }
    if (moved || state.foreignIncome.size !== next.size) set({ transactionTotals: totals, foreignIncome: next });
    else if (state.foreignIncome.size > 0 || next.size > 0) set({ foreignIncome: next });
  },

  refreshSettings() {
    /*
     * The home currency, defaulted from the DEVICE'S REGION on first launch.
     *
     * Only when nothing is stored: once a currency exists — chosen in settings,
     * or defaulted on a previous launch and persisted below — it is never
     * revisited. Re-deriving it every launch would silently restate an entire
     * board the moment someone changed their phone's region.
     *
     * Region rather than network geolocation, deliberately: an IP lookup would
     * switch a Sri Lankan user's board to AUD the week they are in Sydney and
     * back again after. See core/currencies.ts.
     *
     * It is PERSISTED immediately rather than left implicit, so the value the
     * user sees is the value stored — and the detection cannot change its mind
     * later if the module or the region becomes unavailable.
     */
    const storedCurrency = settingsRepo.get(SETTINGS_KEYS.currency);
    let currency = storedCurrency ?? '';
    if (!currency) {
      currency = defaultCurrencyForRegion(deviceRegion()) ?? 'LKR';
      settingsRepo.set(SETTINGS_KEYS.currency, currency);
    }
    // Publish to shared/lib/money so the ~100 `formatMoney` call sites that
    // render an amount without knowing about settings pick up the user's
    // choice. Done on every settings refresh (not just setCurrency) so a fresh
    // launch is correct too.
    setDisplayCurrency(currency);

    const usdRate = settingsRepo.getNumber(SETTINGS_KEYS.usdRate, 300);

    set({
      currency,
      usdRate,
      /*
       * Stored rates, with the legacy scalar folded in.
       *
       * `withLegacyUsdRate` writes the home currency's entry as the RECIPROCAL
       * of `usd_rate` — the old number meant "home per 1 USD" — so a board that
       * has never fetched a table still converts USD exactly as it did before.
       * An entry that WAS fetched wins over the reconstruction.
       */
      rates: withLegacyUsdRate(
        parseRateTable(settingsRepo.get(SETTINGS_KEYS.rateTable)),
        currency,
        usdRate,
      ),
      /*
       * The SALARY currency's cache, not always USD's.
       *
       * Namespacing the caches per currency left this reading the unsuffixed
       * (USD) key, so a GBP-paid board loaded no rates at all and the
       * dashboard's foreign figure silently vanished. `salaryRateCurrency`
       * resolves the same currency the screens and the launch refresh use.
       */
      bankRates: readCachedRates(
        settingsRepo.get(SETTINGS_KEYS.bankRatesFor(salaryRateCurrency(get()))),
      ),
      bankRatesByCurrency: Object.fromEntries(
        BANK_RATE_CURRENCIES.map((code) => [
          code,
          readCachedRates(settingsRepo.get(SETTINGS_KEYS.bankRatesFor(code))),
        ]).filter(([, rows]) => rows.length > 0),
      ),
      themeMode:
        (settingsRepo.get(SETTINGS_KEYS.themeMode) as 'system' | 'light' | 'dark') ?? 'system',
      // Opt-in, so an absent key means off.
      appLockEnabled: settingsRepo.get(SETTINGS_KEYS.appLock) === 'true',
      appLockScope: parseLockScope(settingsRepo.get(SETTINGS_KEYS.appLockScope)),
      appLockAreas: parseLockAreas(settingsRepo.get(SETTINGS_KEYS.appLockAreas)),
      // Defaults to premium while there is no billing to buy it with.
      plan: (settingsRepo.get(SETTINGS_KEYS.plan) as PlanId) ?? 'premium',
      // Opt-out, so an absent key means on — the opposite default to app lock.
      catalogSyncEnabled: settingsRepo.get(SETTINGS_KEYS.catalogSync) !== 'false',
      catalogSyncedAt: settingsRepo.get(SETTINGS_KEYS.catalogSyncedAt) ?? null,
      miniApps: settingsRepo.get(SETTINGS_KEYS.miniApps) ?? '',
      miniAppsOrder: settingsRepo.get(SETTINGS_KEYS.miniAppsOrder) ?? '',
      bankMatchOff: readIdList(settingsRepo.get(SETTINGS_KEYS.bankMatchOff)),
    });
    // Rates may have moved: foreign-currency lines re-estimate their plan.
    get().reestimateForeignLines();
  },

  setAlwaysMatchBank(cardId, on) {
    const next = on
      ? get().bankMatchOff.filter((id) => id !== cardId)
      : [...new Set([...get().bankMatchOff, cardId])];
    settingsRepo.set(SETTINGS_KEYS.bankMatchOff, JSON.stringify(next));
    set({ bankMatchOff: next });
  },

  refreshMiniAppData() {
    const cards = get().cards;
    let movementLinksAdded = false;
    for (const loan of buddyLoanRepo.all()) {
      if (loan.cardId || loan.method !== 'transfer' || !loan.note) continue;
      const parsed = parseSms(loan.note);
      if (!parsed) continue;
      const movement = matchedAccountMovement(cards, parsed, parsed.amountMinor);
      if (!movement.cardId) continue;
      buddyLoanRepo.update(loan.id, movement);
      movementLinksAdded = true;
    }
    for (const repayment of buddyRepaymentRepo.all()) {
      if (repayment.cardId || !repayment.note) continue;
      const parsed = parseSms(repayment.note);
      if (!parsed) continue;
      const movement = matchedAccountMovement(cards, parsed, parsed.amountMinor);
      if (!movement.cardId) continue;
      buddyRepaymentRepo.update(repayment.id, movement);
      movementLinksAdded = true;
    }

    set({
      vehicles: vehicleRepo.all(),
      buddyLoans: buddyLoanRepo.all(),
      buddyRepayments: buddyRepaymentRepo.all(),
      /*
       * People only — never their records.
       *
       * The store holds what every health screen needs to render a header (who
       * exists), while medicines, doses, visits and readings are read straight
       * from the repositories by the screen that shows them, exactly as the
       * fuel app does with fill-ups. Keeping a family's medical history in the
       * global store would load it on every launch for the majority who never
       * enable this — and would keep it in memory long after the screen closed.
       */
      healthPeople: healthPersonRepo.all(),
      trackedItems: trackedItemRepo.all(),
    });
    if (movementLinksAdded) get().refreshBoard();
  },

  addBuddyLoan(input) {
    const created = buddyLoanRepo.create(input);
    get().refreshMiniAppData();
    get().refreshBoard();
    return created;
  },

  uploadPendingImages() {
    /*
     * One pass at a time. The launch pass and the pass an attach triggers can
     * overlap, and two passes reading the same pending row would upload the
     * same file twice — leaving an orphan copy in the user's Drive.
     */
    if (uploadInFlight) return uploadInFlight;
    uploadInFlight = uploadUntilDone(get).finally(() => {
      uploadInFlight = null;
    });
    return uploadInFlight;
  },

  async recoverFromDriveSync(tables) {
    const empty = { added: {}, found: {} };
    // Every step logs: a recovery that fails silently is the worst outcome
    // for someone trying to get lost data back.
    const log = (message: string) => console.info(`[recover] ${message}`);

    const token = await driveGateway.token();
    if (!token) {
      log('no Google token — not signed in, or sign-in failed');
      return { ok: false, ...empty, error: 'Sign in to Google Drive first (Settings → Backup).' };
    }

    const folder = await driveGateway.folder(token);
    log(`app folder: ${folder ?? 'not found'}`);

    /*
     * Candidate sync files: the id this phone remembers (restored from the old
     * app's settings), then a search by name (current and pre-rename names).
     * The remembered id can name a file that no longer exists, so a failure
     * there falls through to the search rather than ending the recovery.
     */
    const candidates: string[] = [];
    const remembered = settingsRepo.get(SETTINGS_KEYS.syncFileId);
    if (remembered) candidates.push(remembered);
    if (folder) {
      const searched = parseSyncFileId(await driveGateway.send(findSyncFileRequest(token, folder)));
      if (searched && !candidates.includes(searched)) candidates.push(searched);
    }
    log(`sync file candidates: ${candidates.join(', ') || 'none'}`);
    if (candidates.length === 0) {
      return { ok: false, ...empty, error: 'No sync file was found in your Google Drive.' };
    }

    let lastError = 'Could not download the sync file.';
    for (const fileId of candidates) {
      const downloaded = await driveGateway.download(fileId);
      if (!downloaded.ok || !downloaded.contents) {
        lastError = downloaded.error ?? lastError;
        log(`download ${fileId} failed: ${lastError}`);
        continue;
      }
      const decoded = decodeSyncContents(downloaded.contents, parseSyncFile);
      if (!decoded.ok && decoded.needsPassword) {
        lastError = 'The sync file is encrypted with a backup password this phone does not have yet. Enter it in Settings → Backup.';
        log(`file ${fileId} needs the backup password`);
        continue;
      }
      const theirs = decoded.ok ? decoded.value : null;
      if (!theirs) {
        lastError = 'The sync file could not be read.';
        log(`parse ${fileId} failed (${downloaded.contents.length} bytes)`);
        continue;
      }
      log(
        `file ${fileId}: ${Object.entries(theirs)
          .filter(([table]) => tables.includes(table))
          .map(([table, rows]) => `${table}=${rows.length}`)
          .join(' ') || 'none of the requested tables'}`,
      );

      const added: Record<string, number> = {};
      const found: Record<string, number> = {};
      // In the order given — parents before children (loans before repayments).
      for (const table of tables) {
        found[table] = theirs[table]?.length ?? 0;
        added[table] = insertMissingRows(table, theirs[table] ?? []);
      }
      log(`added ${JSON.stringify(added)}`);
      get().refreshMiniAppData();
      return { ok: true, added, found };
    }
    return { ok: false, ...empty, error: lastError };
  },

  async runAutoBackup(appVersion) {
    if (autoBackupRunning) return 'skipped';
    if (!isDriveAvailable() || !(await isSignedIn())) return 'skipped';
    const frequency = autoBackupFrequency(settingsRepo.get(SETTINGS_KEYS.autoBackupFrequency));
    if (
      !isAutoBackupDue(
        settingsRepo.get(SETTINGS_KEYS.lastCloudBackupAt),
        new Date(),
        settingsRepo.get(SETTINGS_KEYS.autoBackup),
        frequency,
      )
    ) {
      return 'skipped';
    }

    // Never upload plaintext: no backup password, no automatic backup.
    if (!hasBackupPassword()) {
      console.warn('[auto-backup] skipped: no backup password set');
      return 'skipped';
    }

    autoBackupRunning = true;
    try {
      // Photos first: the backup records where each photo lives in Drive, so
      // the ones still only on this phone are sent before it is written.
      await get().uploadPendingImages().catch(() => undefined);

      // EVERYTHING — every part, health and the review queue included.
      const snapshot = exportSnapshot(appVersion, { parts: ALL_PARTS, label: AUTO_BACKUP_LABEL });
      const result = await uploadBackup(
        snapshotFilename(new Date(snapshot.createdAt)),
        encodeSnapshotFile(snapshot),
        snapshot.label,
      );
      if (!result.ok) {
        console.warn(`[auto-backup] upload failed: ${result.error ?? 'unknown'}`);
        return 'failed';
      }
      settingsRepo.set(
        SETTINGS_KEYS.lastCloudBackupAt,
        result.uploadedAt ?? new Date().toISOString(),
      );

      // Keep a fortnight of automatic backups; never touch manual ones.
      const listing = await listDriveBackupsResult();
      if (listing.ok) {
        const keep = FREQUENCY_RULE[frequency].keep;
        for (const id of autoBackupsToPrune(listing.files, keep)) await deleteDriveBackup(id);
      }
      return 'done';
    } finally {
      autoBackupRunning = false;
    }
  },

  async downloadMissingImages() {
    if (!isDriveAvailable() || !(await isSignedIn())) return 0;
    let fetched = 0;
    let tried = 0;
    for (const [table, rows] of Object.entries(attachmentRepo.withImages())) {
      for (const row of rows ?? []) {
        const { driveId } = parseImageRef(row.image_uri);
        // A Documents file may be a .docx; it is cached under its own extension.
        const extension = table === 'doc_files' ? attachmentRepo.docFileExtension(row.id) : undefined;
        // In Drive, and no lasting copy is here.
        if (!driveId || isKeptLocally(row.image_uri, extension)) continue;
        if (tried >= IMAGE_DOWNLOAD_BATCH) break;
        tried += 1;
        if (await downloadAttachment(driveId, extension)) fetched += 1;
      }
    }
    // Screens resolve images at render; re-read so they pick the files up.
    if (fetched > 0) {
      get().refreshBoard();
      get().refreshMiniAppData();
    }
    return fetched;
  },

  async probeSyncFile() {
    const located = await locateSyncFile();
    if (located === 'offline') return 'offline';
    if (!located) return 'none';
    return backupHeader(located.contents) ? 'encrypted' : 'plain';
  },

  async unlockSync(password) {
    const located = await locateSyncFile();
    if (located && located !== 'offline' && backupHeader(located.contents)) {
      // makeCurrent: write with the family's key rather than forking it.
      return unlockWithPassword(located.contents, password, true);
    }
    if (located === 'offline') return false;
    await setBackupPassword(password);
    return true;
  },

  async runDriveSync() {
    const cached = settingsRepo.get(SETTINGS_KEYS.syncFileId);
    const result = await runSync(driveGateway, {
      fileId: cached ?? null,
      lastSyncAt: settingsRepo.get(SETTINGS_KEYS.lastSyncAt),
      heldBack: parseHeldBack(settingsRepo.get(SETTINGS_KEYS.syncHeldBack)),
    });

    /*
     * The file id is stored even on a FAILED sync that found or created one:
     * losing it would send the next attempt hunting by name again, and on a
     * first-ever sync that failed at the upload it would create a second file
     * and split the pairing in two.
     */
    if (result.fileId) settingsRepo.set(SETTINGS_KEYS.syncFileId, result.fileId);
    if (result.ok && result.at) settingsRepo.set(SETTINGS_KEYS.lastSyncAt, result.at);
    if (result.ok && result.heldBack) {
      settingsRepo.set(SETTINGS_KEYS.syncHeldBack, JSON.stringify(result.heldBack));
    }

    /*
     * A full refresh, not a narrow one.
     *
     * A sync can touch any table — the merged rows are whatever the other phone
     * had — so every slice must re-read. This is the one place the blanket
     * `refresh()` is the correct choice rather than the lazy one.
     */
    // A merge can remove a duplicate with nothing pulled, so any success re-reads.
    if (result.ok || result.pulled > 0) get().refresh();
    else get().refreshSettings();

    return result;
  },

  addTrackedItem(input, startedOn) {
    const created = trackedItemRepo.create(input);
    refillRepo.create({ itemId: created.id, filledOn: startedOn ?? new Date(), priceMinor: null });
    get().refreshMiniAppData();
    return created;
  },

  updateTrackedItem(id, patch) {
    trackedItemRepo.update(id, patch);
    get().refreshMiniAppData();
  },

  archiveTrackedItem(id, archived) {
    trackedItemRepo.archive(id, archived);
    get().refreshMiniAppData();
  },

  deleteTrackedItem(id) {
    trackedItemRepo.remove(id);
    get().refreshMiniAppData();
  },

  addRefill(input, logAs) {
    /*
     * The expense is written FIRST, so the refill can hold its id. A failure
     * here leaves no refill rather than a refill pointing at a transaction
     * that was never created.
     */
    let transactionId: string | null = null;
    if (logAs && input.priceMinor != null) {
      const created = transactionRepo.create({
        subcategoryId: logAs.subcategoryId,
        period: periodKey(input.filledOn),
        name: logAs.name,
        amountMinor: input.priceMinor,
        date: input.filledOn,
        cardId: logAs.cardId ?? null,
      });
      transactionId = created.id;
    }

    const refill = refillRepo.create({ ...input, transactionId });
    get().refreshMiniAppData();
    // A new expense changes the board's totals; the tracker list does not.
    if (transactionId) get().refreshBoard();
    return refill;
  },

  updateRefill(id, patch) {
    refillRepo.update(id, patch);
    get().refreshMiniAppData();
  },

  deleteRefill(id) {
    /*
     * An expense written BY this refill goes with it. Leaving it behind would
     * put a charge in the budget with nothing left in the app explaining it.
     */
    const existing = refillRepo.byId(id);
    if (existing?.transactionId) transactionRepo.remove(existing.transactionId);

    refillRepo.remove(id);
    get().refreshMiniAppData();
    if (existing?.transactionId) get().refreshBoard();
  },

  logDraftAsBuddyLoan(draftId, input) {
    const draft = get().smsDrafts.find((d) => d.id === draftId);
    if (!draft) return null;

    // The loan first: if this throws, the draft stays in the queue rather than
    // being resolved against a record that was never written.
    const movement = matchedAccountMovement(
      get().cards,
      draft.parsed,
      draft.foreign?.amountMinor ?? draft.parsed.amountMinor,
    );
    const created = buddyLoanRepo.create({
      ...input,
      cardId: movement.cardId ?? input.cardId ?? null,
      cardLeg: movement.cardId ? movement.cardLeg : input.cardLeg ?? null,
      accountAmountMinor: movement.cardId
        ? movement.accountAmountMinor
        : input.accountAmountMinor ?? null,
    });
    get().dismissDraft(draftId);
    get().refreshMiniAppData();
    get().refreshBoard();
    return created;
  },

  logDraftAsBuddyRepayment(draftId, input) {
    const draft = get().smsDrafts.find((d) => d.id === draftId);
    if (!draft) return false;

    // Read from the repositories, not the store: the store can be a refresh
    // behind, and a stale balance would over-apply this payment.
    const open = repayableLoans(
      draft.parsed.kind,
      buddyLoanRepo.all(),
      buddyRepaymentRepo.all(),
      input.personName,
    );
    const parts = allocateRepayment(input.amountMinor, open);
    if (!parts) return false;

    const movement = matchedAccountMovement(
      get().cards,
      draft.parsed,
      draft.foreign?.amountMinor ?? draft.parsed.amountMinor,
    );
    let allocatedAccountMinor = 0;
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1;
      const accountAmountMinor = movement.cardId
        ? last
          ? movement.accountAmountMinor! - allocatedAccountMinor
          : Math.round((movement.accountAmountMinor! * part.amountMinor) / input.amountMinor)
        : null;
      allocatedAccountMinor += accountAmountMinor ?? 0;
      get().addBuddyRepayment({
        loanId: part.loanId,
        amountMinor: part.amountMinor,
        paidOn: input.paidOn,
        cardId: movement.cardId,
        cardLeg: movement.cardLeg,
        accountAmountMinor,
        note: input.note ?? null,
      });
    }
    get().dismissDraft(draftId);
    return true;
  },

  updateBuddyLoan(id, patch) {
    buddyLoanRepo.update(id, patch);
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  deleteBuddyLoan(id) {
    /*
     * The photos go with the record — but only once Undo is no longer
     * possible. Repayment rows cascade in SQL; their images do not, so the
     * files are collected now and removed when the Undo offer expires.
     */
    const loan = buddyLoanRepo.byId(id);
    const photos = [
      loan?.imageUri,
      ...buddyRepaymentRepo.byLoan(id).map((r) => r.imageUri),
    ].filter((uri): uri is string => Boolean(uri));

    undoable(
      () => buddyLoanRepo.remove(id),
      () =>
        loan
          ? {
              message: `Removed the loan with ${loan.personName}`,
              detail: 'Undo brings back the loan, its repayments and photos.',
              finalize: () => photos.forEach((uri) => deletePersistedImage(uri)),
            }
          : null,
    );
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  closeBuddyLoan(id, status) {
    buddyLoanRepo.close(id, status);
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  reopenBuddyLoan(id) {
    buddyLoanRepo.reopen(id);
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  addBuddyRepayment(input) {
    buddyRepaymentRepo.create(input);

    /*
     * Settle the loan the moment the repayments cover it.
     *
     * Read back from the repository rather than from the store, because the
     * store's copy is one refresh behind the row just written — using it would
     * miss the very payment that completes the debt, and leave a record showing
     * nothing left to pay that still counts as outstanding.
     */
    const loan = buddyLoanRepo.byId(input.loanId);
    if (loan && loan.status === 'outstanding') {
      const repayments = buddyRepaymentRepo.byLoan(input.loanId);
      if (isFullyRepaid(loan, repayments.map(toRepaymentLike))) {
        // Dated by the payment that closed it, not by "now" — a repayment
        // logged days later must not stamp today as the settlement date.
        buddyLoanRepo.close(input.loanId, 'paid', input.paidOn);
      }
    }

    get().refreshMiniAppData();
    get().refreshBoard();
  },

  deleteBuddyRepayment(id) {
    const repayment = get().buddyRepayments.find((r) => r.id === id);

    /*
     * Removing a payment can UNSETTLE a loan.
     *
     * The balance is derived, so deleting the payment that completed a debt
     * leaves money owed again — and a record marked paid with an outstanding
     * balance is exactly the kind of quiet inconsistency this add-on exists to
     * avoid. Reopened only when it was closed as PAID: a write-off is the
     * user's decision and is not reversed by bookkeeping.
     *
     * Journalled so Undo restores the payment AND the loan's paid status.
     */
    const photo = repayment?.imageUri ?? null;
    undoable(
      () => {
        if (!repayment) return;
        const loan = buddyLoanRepo.byId(repayment.loanId);
        buddyRepaymentRepo.remove(id);

        if (loan?.status === 'paid') {
          const left = buddyRepaymentRepo.byLoan(repayment.loanId);
          if (!isFullyRepaid(loan, left.map(toRepaymentLike))) {
            buddyLoanRepo.reopen(repayment.loanId);
          }
        }
      },
      () =>
        repayment
          ? {
              message: `Removed a repayment of ${formatMoney(repayment.amountMinor)}`,
              finalize: photo ? () => deletePersistedImage(photo) : undefined,
            }
          : null,
    );
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  refreshMerchantRules() {
    set({ merchantRules: merchantRuleRepo.all(), billAccounts: billAccountRepo.all() });
    // Templates are learned knowledge too, and a restore or a Drive sync can
    // change them — keep the parser's copy in step.
    reloadTemplates();
  },

  saveBillAccount(input) {
    const accountKey = billAccountKey(input.accountNumber);
    if (!accountKey) return;
    billAccountRepo.save({ ...input, accountKey });
    set({ billAccounts: billAccountRepo.all() });
  },

  refreshOffers() {
    const today = new Date();
    offerRepo.purgeEnded(isoDay(new Date(today.getTime() - 86_400_000)), new Date(today.getTime() - 30 * 86_400_000));
    const list = offerRepo.all();
    set({ offers: list });
    void syncOfferReminders(offerReminders(list.filter((o) => isLive(o, today))));
  },

  captureOffer(raw, receivedAt = new Date()) {
    const read = readOffer(raw, receivedAt);
    if (!read) return false;
    const state = get();
    const bankIds = new Set(state.cards.map((card) => card.bankId).filter((id): id is string => Boolean(id)));
    const merchants = [
      ...state.merchantRules.filter((rule) => rule.subcategoryId && !rule.pattern.startsWith('acct:')).map((rule) => rule.pattern),
      ...(state.history?.transactions ?? []).slice(-1500).map((t) => t.name),
    ];
    const forYou = isForYou(read, { bankIds, merchants });
    const isNew = offerRepo.record({
      id: `of_${fingerprintMessage(raw)}`,
      ...read,
      raw,
      forYou,
      receivedAt,
    });
    if (!isNew) return true;
    get().refreshOffers();

    /*
     * Rationed: banks send promos daily. Only an offer that applies to this
     * user and is still running notifies, and at most OFFER_NOTIFY_PER_DAY a
     * day — past that they wait quietly in the list.
     */
    if (forYou && isLive(read, receivedAt)) {
      const today = isoDay(new Date());
      const [day, count] = (settingsRepo.get(SETTINGS_KEYS.offersNotified) ?? '').split('|');
      const sent = day === today ? Number(count) || 0 : 0;
      if (sent < OFFER_NOTIFY_PER_DAY) {
        settingsRepo.set(SETTINGS_KEYS.offersNotified, `${today}|${sent + 1}`);
        const what = [read.discount, read.merchant ? `at ${read.merchant}` : null].filter(Boolean).join(' ');
        void notifyNewOffer(what ? `Offer for you: ${what}` : 'New offer for you', `${read.headline} · ${endsLabel(read.validUntil)}`);
      }
    }
    return true;
  },

  saveOffer(id, saved) {
    offerRepo.setSaved(id, saved);
    get().refreshOffers();
  },

  dismissOffer(id) {
    offerRepo.dismiss(id);
    get().refreshOffers();
  },

  refreshBillNotices() {
    set({ billNotices: billNoticeRepo.all() });
  },

  dismissBillNotice(id) {
    billNoticeRepo.dismiss(id);
    get().refreshBillNotices();
  },

  setBillNoticeLine(id, subcategoryId) {
    billNoticeRepo.setLine(id, subcategoryId);
    get().refreshBillNotices();
  },

  refresh() {
    get().refreshBoard();
    get().refreshSettings();
    get().refreshMerchantRules();
    get().refreshBillNotices();
    get().refreshOffers();
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  setPeriod(period) {
    set({ period });
    get().refreshBoard();
  },

  setMiniAppEnabled(id, on) {
    const next = toggleMiniApp(get().miniApps, id, on);
    settingsRepo.set(SETTINGS_KEYS.miniApps, next);

    /*
     * Seeded on first enable: every health screen is built around history — a
     * timeline, an adherence percentage, a trend chart — and all three are
     * blank with no data, which reads as broken rather than as new. The sample
     * is one clearly-labelled person; deleting them cascades it all away.
     */
    if (on && id === 'health') seedHealthSample();
    // Switching Cycle off must not leave fertile-day reminders queued.
    if (!on && id === 'cycle') void syncCycleReminders([]);

    set({ miniApps: next });
    get().refreshSettings();
  },

  setMiniAppsOrder(visibleIds) {
    const next = reorderMiniApps(get().miniAppsOrder, visibleIds);
    if (next === get().miniAppsOrder) return;
    settingsRepo.set(SETTINGS_KEYS.miniAppsOrder, next);
    // Nothing else reads this, so no refresh — just the one field.
    set({ miniAppsOrder: next });
  },

  addVehicle(input) {
    const created = vehicleRepo.create({ ...input, sortOrder: get().vehicles.length });
    get().refreshMiniAppData();
    return created;
  },

  updateVehicle(id, patch) {
    vehicleRepo.update(id, patch);
    get().refreshMiniAppData();
    // Kind, fuel, "got it on", the service interval — all move the due dates.
    void syncAllMaintenanceReminders(get().vehicles);
  },

  /** Cascades to the vehicle's fill-ups and services — see the schema. */
  deleteVehicle(id) {
    vehicleRepo.remove(id);
    get().refreshMiniAppData();
    // Its scheduled reminders would otherwise still fire for a car that is gone.
    void syncAllMaintenanceReminders(get().vehicles);
  },

  addMaintenanceMark(input) {
    const created = maintenanceMarkRepo.create(input);
    get().refreshMiniAppData();
    void syncAllMaintenanceReminders(get().vehicles);
    return created;
  },

  removeMaintenanceMark(id) {
    maintenanceMarkRepo.remove(id);
    get().refreshMiniAppData();
    void syncAllMaintenanceReminders(get().vehicles);
  },

  addHealthPerson(input) {
    /*
     * `isSelf` is NOT decided here any more.
     *
     * It used to be set silently on the first person added, which guessed at
     * something the user was never asked and could not see. "Myself" is now one
     * of the relations they pick from, and `healthPersonRepo.create` derives
     * the flag from that — so the answer lives in one place, chosen rather than
     * inferred.
     */
    const created = healthPersonRepo.create({
      ...input,
      sortOrder: get().healthPeople.length,
    });
    get().refreshMiniAppData();
    return created;
  },

  updateHealthPerson(id, patch) {
    healthPersonRepo.update(id, patch);
    get().refreshMiniAppData();
    get().refreshBoard();
  },

  /** Cascades to every medicine, dose, visit, document and reading. */
  deleteHealthPerson(id) {
    healthPersonRepo.remove(id);
    get().refreshMiniAppData();
  },

  setCurrency(currency) {
    settingsRepo.set(SETTINGS_KEYS.currency, currency);
    get().refreshSettings();
  },

  setUsdRate(rate) {
    settingsRepo.set(SETTINGS_KEYS.usdRate, String(rate));
    get().refreshSettings();
  },

  setThemeMode(mode) {
    settingsRepo.set(SETTINGS_KEYS.themeMode, mode);
    get().refreshSettings();
  },

  setAppLockEnabled(enabled) {
    settingsRepo.set(SETTINGS_KEYS.appLock, enabled ? 'true' : 'false');
    get().refreshSettings();
  },

  setAppLockScope(scope, areas) {
    settingsRepo.set(SETTINGS_KEYS.appLockScope, scope);
    settingsRepo.set(SETTINGS_KEYS.appLockAreas, serializeLockAreas(areas));
    get().refreshSettings();
  },

  setPlan(plan) {
    settingsRepo.set(SETTINGS_KEYS.plan, plan);
    get().refreshSettings();
  },

  /**
   * Mirror the shared catalog into SQLite, then contribute this device's
   * corrections back.
   *
   * This is the ONLY network call detection depends on, and nothing waits for
   * it. Once the catalog is local, every incoming SMS is categorised on-device
   * with no round trip — which is the point, because an SMS arrives at a fuel
   * pump or in a supermarket queue, exactly where signal is worst.
   *
   * At ~30 bytes per merchant the whole catalog is tens of KB even at a hundred
   * thousand users, and subsequent pulls are incremental, so mirroring costs far
   * less than one API call per transaction would.
   *
   * Resolves to null when nothing happened (no API configured, sharing off,
   * offline, or a run already in flight) and never rejects.
   */
  async syncCatalog() {
    if (!isCatalogConfigured()) return null;
    if (!get().catalogSyncEnabled) return null;
    // A second run while one is in flight would merge against stale local rules
    // and contribute the same corrections twice.
    if (get().catalogSyncing) return null;

    // A fetch with no connectivity fails harmlessly in milliseconds, so there is
    // nothing to gain by checking first — and `onNetworkRestored` in
    // `initialise` retries on the next foreground, which is how a launch on a
    // train still ends up with a catalog.
    set({ catalogSyncing: true });
    try {
      let cursor = settingsRepo.get(SETTINGS_KEYS.catalogCursor) ?? null;
      let inserted = 0;
      let updated = 0;

      /*
       * Page until the server says it is done. The cursor is persisted after
       * each page, so an interrupted sync resumes where it stopped rather than
       * refetching the catalog from scratch.
       *
       * The page cap bounds a first sync against a large catalog — the rest
       * arrives on the next launch, and detection is already better meanwhile.
       */
      for (let page = 0; page < 20; page++) {
        const result = await pullRules(cursor);
        if (result.rules.length === 0) break;

        // Re-read local rules each page: applying page N changes what page N+1
        // should do, and merging both against one stale snapshot would re-insert
        // merchants the previous page just added.
        const plan = planCatalogMerge(result.rules, merchantRuleRepo.all());
        const counts = merchantRuleRepo.applyCatalog(plan);
        inserted += counts.inserted;
        updated += counts.updated;

        if (result.nextSince) {
          cursor = result.nextSince;
          settingsRepo.set(SETTINGS_KEYS.catalogCursor, cursor);
        }
        if (!result.hasMore) break;
      }

      /*
       * Contribute after pulling, so a correction the user made is voted on even
       * if the catalog already held a different answer for that merchant.
       *
       * Only the rule is available here — the transaction shape that produced it
       * was not stored — so `observationsFrom` fills direction and band with
       * defaults. The real shape rides along on future corrections, which is why
       * `confirmDraft` contributes directly rather than waiting for this.
       */
      const observations = observationsFrom(merchantRuleRepo.all().map((rule) => ({ rule })));

      let shared = 0;
      if (observations.length > 0) {
        const deviceId = await getDeviceId();
        // No keystore means no stable identity; skip rather than vote with a
        // per-launch id, which would let one device stuff the ballot.
        if (deviceId) shared = await pushObservations(deviceId, observations);
      }

      /*
       * Message formats too: pull the ones the crowd agreed on (so a new bank
       * format reads offline here without AI), offer the ones this user
       * confirmed. Failure-swallowing like the rest of the sync.
       */
      const templates = await syncTemplates().catch(() => ({ pulled: 0, shared: 0 }));
      if (templates.pulled > 0) get().loadSmsDrafts();

      // Which kinds of spending people track without a budget — see trackOnly.ts.
      await syncBudgetStyles(categoryKinds(get().categories, get().subcategories));

      const syncedAt = new Date().toISOString();
      settingsRepo.set(SETTINGS_KEYS.catalogSyncedAt, syncedAt);

      // Only refresh when the catalog actually changed — an unconditional
      // refresh on every launch re-renders the whole board for nothing.
      if (inserted > 0 || updated > 0) get().refreshSettings();
      else set({ catalogSyncedAt: syncedAt });

      return { inserted, updated, shared };
    } catch {
      // Deliberately swallowed: see the doc comment above.
      return null;
    } finally {
      set({ catalogSyncing: false });
    }
  },

  /**
   * Offer one resolved draft to the shared catalog, with the transaction's
   * shape attached — the direction and a COARSE amount band, never the amount.
   *
   * Done at confirm time rather than only at sync because this is the one moment
   * the shape is known: the rules table stores the mapping, not the message that
   * produced it. This is what lets the catalog learn that a ~2k DIALOG debit is
   * a phone bill while a ~90k one is a handset.
   *
   * Silent by design — the user confirmed a transaction, not a network request.
   */
  async contributeDraft(draft, subcategoryId) {
    if (!isCatalogConfigured() || !get().catalogSyncEnabled) return;

    // The rule just written carries the hint the user effectively endorsed by
    // picking this line.
    const rule = get().merchantRules.find(
      (candidate) =>
        candidate.subcategoryId === subcategoryId &&
        candidate.pattern === merchantKey(draft.parsed.merchant),
    );
    if (!rule?.hint) return;

    const observations = observationsFrom([
      {
        rule,
        // A bill notice is not money leaving yet, but for ranking it behaves
        // like a debit — both describe an expense at this merchant.
        direction: draft.parsed.direction === 'credit' ? 'credit' : 'debit',
        amountMinor: draft.amountMinor,
        // A bank's public short code only — never 'person'. See smsSender.ts.
        sender: shareableSender(draft.sender),
      },
    ]);
    if (observations.length === 0) return;

    const deviceId = await getDeviceId();
    if (deviceId) await pushObservations(deviceId, observations);
  },

  createLineForDraft(draftId, overrides) {
    const draft = get().smsDrafts.find((candidate) => candidate.id === draftId);
    if (!draft) return null;

    /*
     * Fall back to the message-wide read when the narrow hint is null.
     *
     * `draft.hint` only names the ten buckets the shared catalog votes on, so a
     * hospital, pharmacy or restaurant produced no proposal and the user was
     * offered nothing — even though the merchant name said exactly what it was.
     * `guesses` is the wider read (see core/merchantSignals.ts); taking its
     * best entry means "create the line for me" works for those too.
     */
    const category = proposalKeyFor(draft);

    const proposal = proposalForHint(category);
    if (!proposal) return null;
    if (proposalDeclined(category, subcategoryRepo.allIncludingArchived())) return null;

    /*
     * Prefer what the user already has, in two steps, so this can never grow a
     * duplicate board:
     *
     *   1. an existing line that serves this hint — by catalog name or by the
     *      same keyword match detection scores with, so a hand-named "CEB bill"
     *      is reused rather than joined by a second "Electricity";
     *   2. an existing group with the catalog's name, so a new line lands in the
     *      user's own "Housing" instead of creating a second one.
     */
    const existing = findLineForHint(category, get().subcategories, get().categories);
    if (existing) {
      get().confirmDraft(draftId, {
        subcategoryId: existing.id,
        amountMinor: overrides?.amountMinor,
        fuel: overrides?.fuel,
      });
      return existing.id;
    }

    const group =
      findGroupForProposal(proposal, get().categories) ??
      get().addCategory({
        name: proposal.category.name,
        icon: proposal.category.icon,
        defaultFrequency: 'monthly',
      });

    /*
     * Planned amount stays 0: the user has not planned this line, and seeding it
     * from a single SMS would invent a budget from one observation. The amount
     * lands as the logged actual, so the line shows as ongoing spending —
     * the honest reading of "this happened and you had not budgeted for it".
     */
    /*
     * A credit that is a DECLARED income becomes a line named and planned like
     * it, so the month's income counts it once — `selectTotalIncome` pairs a
     * line with its declared twin by name and amount. Planned 0 counted a USD
     * salary twice: 750,000 declared plus 820,125 received.
     */
    const declared = category === 'income' ? declaredIncomeFor(draft.parsed, get().incomes, get().currency) : null;
    const created = get().addSubcategory({
      name: declared?.name ?? proposal.subcategory.name,
      type: proposal.type,
      categoryId: group.id,
      plannedMinor: declared?.amountMinor ?? 0,
      frequency: proposal.subcategory.frequency ?? 'monthly',
      dueDay: proposal.subcategory.dueDay ?? null,
      icon: proposal.subcategory.icon,
      /*
       * A line created from an SMS inherits the same house scoping an
       * onboarding-created one gets, so a CEB bill that first arrives by
       * message behaves identically to one the user picked from the catalog.
       * Without this, the house picker would appear on some electricity lines
       * and not others depending purely on how they came into existence.
       */
      houseScoped: isHouseScopedHint(draft.hint),
      houseId: get().houses.find((house) => house.isPrimary)?.id ?? null,
    });

    get().confirmDraft(draftId, {
      subcategoryId: created.id,
      amountMinor: overrides?.amountMinor,
      fuel: overrides?.fuel,
    });

    return created.id;
  },

  /**
   * "Clear all data" in settings. Wipes every table, cancels any local
   * notifications scheduled for categories that no longer exist, and marks
   * the app as already-onboarded so it comes back empty rather than
   * replaying the onboarding wizard.
   */
  async resetAllData() {
    await cancelAllReminders().catch((error) =>
      console.warn('Reminder cancel skipped:', error),
    );
    clearTables(tablesToClear('everything'));
    // Send the user back through onboarding. Marking the wiped app as already
    // onboarded dropped them onto an empty dashboard with no route back to the
    // setup flow — the same state a fresh install starts from, minus the help.
    settingsRepo.set(SETTINGS_KEYS.onboarded, 'false');
    set({ period: periodKey(new Date()), needsOnboarding: true });
    // A wipe clears every table, so this is one of the few places that really
    // does need all of it — a board-only reload would leave stale settings,
    // merchant rules and mini-app rows pointing at deleted data.
    get().refresh();
  },

  async clearData(mode, areas = []) {
    if (mode === 'everything') return get().resetAllData();
    const tables = tablesToClear(mode, areas);
    if (tables.length === 0) return;
    // Reminders are scheduled per bill; with bills gone they would fire for
    // nothing. Settings → Reminders schedules them again for what is left.
    if (tables.includes('subcategories')) {
      await cancelAllReminders().catch((error) => console.warn('Reminder cancel skipped:', error));
    }
    clearTables(tables);
    // Tracked items kept without their refills restart from today.
    if (tables.includes('refills')) startUnstartedItems();
    get().refresh();
  },

  completeOnboarding() {
    settingsRepo.set(SETTINGS_KEYS.onboarded, 'true');
    set({ needsOnboarding: false });
    // A plan picked without an income line still gets its Income group, first.
    ensureIncomeCategory();
    get().refreshBoard();
  },

  cycleStatus(subcategoryId) {
    const { period, states } = get();
    // Repo already normalises to pending/paid, so the cast is a formality.
    const current = (states.get(subcategoryId)?.status as SubcategoryStatus) ?? 'pending';
    stateRepo.setStatus(subcategoryId, period, nextStatus(current), paidAmountFor(get(), subcategoryId));
    get().refreshBoard();
  },

  setStatus(subcategoryId, status) {
    stateRepo.setStatus(subcategoryId, get().period, status, paidAmountFor(get(), subcategoryId));
    get().refreshBoard();
  },

  setActual(subcategoryId, actualMinor) {
    stateRepo.setActual(subcategoryId, get().period, actualMinor);
    get().refreshBoard();
  },

  logTransaction(subcategoryId, input) {
    // A caller that supplies a date is stating WHEN it happened, so it wins over
    // the month currently on screen — otherwise back-dating an entry would
    // silently file it under whichever period was being viewed.
    let period = input.period ?? (input.date ? periodKey(input.date) : get().period);

    /*
     * A dated payment marked PAID is filed by the same rule as Smart Detect
     * (`fileForMonth`). One that lands early or late becomes an entry — only an
     * entry can carry the NEEDS YOU "which month?" question — exactly as the
     * SMS path records it.
     */
    const dated = get().subcategories.find((s) => s.id === subcategoryId);
    if (dated && input.date && input.status === 'paid' && !isOngoing(dated.frequency)) {
      const filing = fileForMonth(get().history, dated, input.date, {
        period: input.period ?? null,
        monthChecked: input.monthChecked,
      });
      period = filing.period;
      if (filing.monthCheck && !billAccumulatesPerHouse(get().houses, dated.houseScoped)) {
        transactionRepo.create({
          subcategoryId,
          period,
          name: dated.name,
          amountMinor: input.actualMinor ?? faceValue(dated),
          date: input.date,
          note: input.note ?? null,
          imageUri: input.imageUri ?? null,
          houseId: input.houseId ?? null,
          monthCheck: filing.monthCheck,
        });
        get().refreshBoard();
        return;
      }
    }

    /*
     * A house-scoped bill on a multi-house board records an ENTRY per payment.
     *
     * `stateRepo.logTransaction` writes the month's single figure, which holds
     * one amount and one house — so paying the same bill for two properties
     * overwrote the first payment and took its house with it. Same reasoning,
     * and same predicate, as the SMS path in smsSlice; done here so the manual
     * "log a payment" screens cannot lose money the confirm flow now keeps.
     */
    const line = get().subcategories.find((s) => s.id === subcategoryId);
    if (line && !isOngoing(line.frequency) && billAccumulatesPerHouse(get().houses, line.houseScoped)) {
      /*
       * A per-house bill records each PAYMENT as an entry — so only when it is
       * being marked paid. Saving the sheet with the bill pending used to add an
       * entry too, and a payment with no figure typed was stored as LKR 0: the
       * bill read "paid" on screen while no money had moved anywhere.
       */
      if (input.status !== 'paid') {
        get().refreshBoard();
        return;
      }
      const alreadyPaid = transactionRepo
        .bySubcategoryPeriod(subcategoryId, period)
        .some((entry) => entry.amountMinor > 0);
      // Re-saving an already-paid bill without a new figure is not a second payment.
      if (alreadyPaid && input.actualMinor == null) {
        get().refreshBoard();
        return;
      }
      transactionRepo.create({
        subcategoryId,
        period,
        name: line.name,
        amountMinor: input.actualMinor ?? faceValue(line),
        date: input.date ?? new Date(),
        note: input.note ?? null,
        imageUri: input.imageUri ?? null,
        houseId: input.houseId ?? null,
      });
      get().refreshBoard();
      return;
    }

    stateRepo.logTransaction(subcategoryId, period, {
      ...input,
      paidAmountMinor: paidAmountFor(get(), subcategoryId),
    });
    get().refreshBoard();
  },

  markCategory(categoryId, status) {
    const { period, subcategories } = get();
    const ids = subcategories.filter((s) => s.categoryId === categoryId).map((s) => s.id);
    stateRepo.setStatusForSubcategories(ids, period, status, (id) => paidAmountFor(get(), id));
    get().refreshBoard();
  },

  setCategoryTransfer(categoryId, status) {
    categoryStateRepo.setStatus(categoryId, get().period, status);
    get().refreshBoard();
  },

  /**
   * Mark every category funded from an account as transferred, or undo that.
   *
   * This is the real-world action: the salary lands in one place, and the user
   * moves a lump sum to each account according to what it is FOR — savings,
   * living costs, vehicle-and-health. The thing they need to remember is "have
   * I moved money to the vehicle account yet?", which is a fact about the
   * ACCOUNT, not about any one category inside it.
   *
   * Written through to `category_states` rather than stored on the card,
   * deliberately. An account's purpose IS its set of categories here, so a
   * separate per-account record would be a second place to store one fact —
   * and the two could then disagree, leaving an account marked moved while the
   * categories it funds still read as pending in every total on the board.
   * Writing through keeps one source of truth and leaves every existing
   * calculation working untouched.
   *
   * Resolves per LEAF, matching `selectAccountTransfers`: a subcategory can
   * override its category's card, so "categories funded from this account"
   * means any category with at least one line drawing on it.
   */
  /**
   * Mark an account's funding as moved, from the bank's own confirmation.
   *
   * The dashboard says "move LKR 158,347 onto Spending"; the user does it; the
   * bank texts to say it arrived. Without this they must still come back and
   * tick the row by hand, restating something already confirmed.
   *
   * Deliberately one-way: it only ever marks TRANSFERRED, never back to
   * pending. `toggleAccountTransfer` flips, which is right for a tap but wrong
   * here — a second matching credit must not silently un-fund a month.
   *
   * Returns whether anything changed, so the caller can log an auto-mark
   * distinctly from a message that merely happened to be internal.
   */
  markAccountTransferred(cardId, matchedAmountMinor = null) {
    const { period, accountTransferStates } = get();

    /*
     * ONE row, for this account only.
     *
     * This used to mark every CATEGORY the account funds, which was wrong the
     * moment a category is funded by more than one account — and a real board
     * has several. Marking "Living" transferred because money arrived at the
     * NDB account also settled the DFCC and HNB shares of Living, so an
     * account the user had not touched read as moved. `account_transfers`
     * exists precisely so this is a statement about one account.
     */
    if ((accountTransferStates.get(cardId)?.status ?? 'pending') === 'transferred') {
      return false;
    }

    accountTransferRepo.setStatus(
      cardId,
      period,
      'transferred',
      matchedAmountMinor,
      matchedAmountMinor ?? plannedTransferFor(get(), cardId),
    );
    get().refreshBoard();
    return true;
  },

  setAccountBalance(cardId, balanceMinor, leg, options) {
    balanceCheckpointRepo.create({
      cardId,
      balanceMinor,
      at: options?.at ?? new Date(),
      source: 'manual',
      note: options?.note ?? null,
      leg: leg ?? null,
      fingerprint: null,
    });
    get().refreshBoard();
  },

  moveMoney(move) {
    if (move.receivedMinor <= 0) return;
    accountMoveRepo.create({
      fromCardId: move.fromCardId,
      fromLeg: move.fromLeg ?? null,
      toCardId: move.toCardId,
      toLeg: move.toLeg ?? null,
      period: periodKey(move.at),
      amountMinor: move.receivedMinor,
      sentMinor: move.fromCardId ? move.sentMinor : null,
      date: move.at,
      // Hand-recorded: no message to dedupe against. NULLs never collide.
      fingerprint: null,
      note: move.note?.trim() || null,
      standardRate: standardRateOf(get(), move.fromCardId, move.fromLeg ?? null, move.toCardId, move.toLeg ?? null),
    });
    get().refreshBoard();
  },

  addCashWallet(nickname) {
    return get().addCard(newCashWallet(get().cards.length, nickname?.trim() || undefined));
  },

  moveDraftToWallet(draftId, walletId) {
    const draft = get().smsDrafts.find((d) => d.id === draftId);
    if (!draft) return;
    const wallet =
      (walletId ? get().cards.find((c) => c.id === walletId) : null) ??
      defaultWallet(get().cards) ??
      get().addCashWallet();
    const from = atmSourceAccount(get().cards, draft.parsed);
    get().moveMoney({
      fromCardId: from?.account.id ?? null,
      fromLeg: from?.leg === 'foreign' ? 'foreign' : null,
      toCardId: wallet.id,
      sentMinor: draft.parsed.amountMinor,
      receivedMinor: draft.amountMinor,
      at: alertMoment(draft.parsed.date, draft.parsed.time) ?? new Date(draft.createdAt),
      // The bank's own words ("HNB ATM Withdrawal") already say it was cash.
      note: draft.parsed.merchant?.trim() || 'Cash withdrawal',
    });
    get().resolveDraftAsMove(draftId);
  },

  logDraftAsMoneyIn(draftId) {
    const draft = get().smsDrafts.find((d) => d.id === draftId);
    if (!draft) return false;
    const into = moneyInAccount(draft, get().cards);
    if (!into) return false;
    get().moveMoney({
      fromCardId: null,
      fromLeg: null,
      toCardId: into.account.id,
      toLeg: into.leg === 'foreign' ? 'foreign' : null,
      sentMinor: draft.parsed.amountMinor,
      receivedMinor: into.leg === 'foreign' ? draft.parsed.amountMinor : draft.amountMinor,
      at: alertMoment(draft.parsed.date, draft.parsed.time) ?? new Date(draft.createdAt),
      note: draft.parsed.merchant?.trim() || 'Money in',
    });
    get().resolveDraftAsMove(draftId, 'Money in to your account');
    return true;
  },

  removeMove(id) {
    undoable(
      () => accountMoveRepo.remove(id),
      () => ({ message: 'Move deleted', detail: 'Both accounts went back to how they were. Undo restores the move.' }),
    );
    get().refreshBoard();
  },

  recordAccountTransfer(cardId, move, period) {
    accountTransferRepo.setStatus(
      cardId,
      period ?? get().period,
      'transferred',
      move.matchedAmountMinor ?? null,
      move.amountMinor,
      { at: move.at, fromCardId: move.fromCardId },
    );
    get().refreshBoard();
  },

  toggleAccountTransfer(cardId) {
    const { period, accountTransferStates } = get();

    /*
     * One row per account, flipped in place.
     *
     * This used to write through to every CATEGORY the account funds, which
     * settled other accounts' shares of any shared category — see
     * `markAccountTransferred` and the `accountTransfers` table.
     */
    const row = accountTransferStates.get(cardId);
    const current = row?.status ?? 'pending';
    const next = current === 'transferred' ? 'pending' : 'transferred';
    /*
     * A retick puts back what the earlier tick recorded — the bank's amount,
     * time and source stay on an unticked row for exactly this. Only a month
     * never ticked before is valued at the plan.
     */
    const previous = next === 'transferred' && row?.amountMinor != null ? row : null;
    const write = () =>
      previous
        ? accountTransferRepo.setStatus(
            cardId,
            period,
            'transferred',
            previous.matchedAmountMinor,
            previous.amountMinor,
            { at: previous.transferredAt ?? undefined, fromCardId: previous.fromCardId },
          )
        : accountTransferRepo.setStatus(
            cardId,
            period,
            next,
            null,
            // Frozen now, so a later plan edit cannot rewrite what this month moved.
            next === 'transferred' ? plannedTransferFor(get(), cardId) : null,
          );

    if (next === 'pending') {
      /*
       * Unticking is undoable. The row keeps what the tick recorded (amount,
       * time, source), so ticking again restores it too — a stray tap on
       * Savings once turned a confirmed LKR 74,333 into the plan's 109,000.
       */
      const card = get().cards.find((c) => c.id === cardId);
      undoable(write, () => ({
        message: `${card ? accountLabel(card).primary : 'Account'} marked not moved`,
        detail: 'Tick it again, or Undo, to put back the amount and time that were recorded.',
      }));
    } else {
      write();
    }

    get().refreshBoard();
  },



  fundCategory(categoryId, amountMinor, note) {
    if (amountMinor <= 0) return;
    const { period, categories } = get();
    const category = categories.find((c) => c.id === categoryId);

    fundingRepo.create({
      categoryId,
      cardId: category?.cardId ?? null,
      period,
      amountMinor,
      date: new Date(),
      note: note ?? null,
    });

    // Recording the bulk money onto the account *is* the category transfer;
    // it does not touch any individual bill's paid/pending state.
    categoryStateRepo.setStatus(categoryId, period, 'transferred');

    get().refreshBoard();
  },

  unfundCategory(categoryId) {
    const { period } = get();
    fundingRepo.clearForCategory(categoryId, period);
    categoryStateRepo.setStatus(categoryId, period, 'pending');
    get().refreshBoard();
  },

  reorderCards(orderedIds) {
    const full = get().cards.map((card) => card.id);
    const next = mergeSubsetOrder(full, orderedIds);
    if (next.join(',') === full.join(',')) return;
    cardRepo.reorder(next);
    get().refreshBoard();
  },

  reorderCategories(orderedIds) {
    categoryRepo.reorder(orderedIds);
    // Income stays first whatever the drag did.
    ensureIncomeCategory();
    get().refreshBoard();
  },

  reorderSubcategories(categoryId, orderedIds) {
    /*
     * The passed ids are filtered against the category's ACTUAL children rather
     * than trusted.
     *
     * The list screen holds a filtered view (a search, or "unpaid only"), so a
     * drag there produces an order covering only the visible rows. Writing that
     * straight through would renumber three of a category's eight bills to
     * 0,1,2 and collide them with the five it never saw. Reconciling here keeps
     * the hidden lines in their existing relative order behind the ones the
     * user actually arranged.
     */
    const siblings = get().subcategories.filter((sub) => sub.categoryId === categoryId);
    const moved = orderedIds.filter((id) => siblings.some((sub) => sub.id === id));
    const untouched = siblings.filter((sub) => !moved.includes(sub.id)).map((sub) => sub.id);

    subcategoryRepo.reorder([...moved, ...untouched]);
    get().refreshBoard();
  },

  addCategory(input) {
    const created = categoryRepo.create({
      ...input,
      // An explicit choice wins; the rotation is the fallback for the paths
      // that create a category with no user present to pick one.
      color: input.color ?? nextColor(get().categories.length),
      /*
       * Default to the END of the board, not the top.
       *
       * `sort_order` has no DB default beyond 0, so any caller that omits it —
       * the SMS auto-file path and the learned-category path both do — lands a
       * new category at position 0, tied with Income and Debt. That is how a
       * "Bank & fees" category created for a 25-rupee charge ended up sitting
       * above the user's salary, which reads as though the app decided bank
       * fees were the most important thing on their board.
       *
       * An explicit `sortOrder` from the caller (onboarding passes one) still
       * wins, so deliberate ordering is untouched.
       */
      sortOrder: input.sortOrder ?? get().categories.length,
    });
    get().refreshBoard();
    return created;
  },
  updateCategory(id, patch) {
    // A new account for the category: past payments stay on the old one.
    const before = categoryRepo.allIncludingArchived().find((c) => c.id === id);
    if ('cardId' in patch && before && (patch.cardId ?? null) !== (before.cardId ?? null)) {
      pinLinesToTheirAccount((line) => line.categoryId === id && line.cardId == null);
    }
    categoryRepo.update(id, patch);
    get().refreshBoard();
  },

  setCategoryTrackOnly(id, trackOnly) {
    categoryRepo.update(id, { trackOnly });
    get().refreshBoard();
    if (get().catalogSyncEnabled) {
      void syncBudgetStyles(categoryKinds(get().categories, get().subcategories));
    }
  },

  /**
   * Repoint every category and line funded by one account at another.
   *
   * The case this exists for: someone holds a foreign-currency account that
   * RECEIVES their salary and a local one their bills are actually paid from.
   * Setting the first to USD restates its funding total in dollars, which is
   * correct and almost never intended — the fix is to move the bills, and
   * doing that one at a time across a real board is 25 trips through a picker.
   *
   * Both levels are moved, and they are not the same thing. A CATEGORY names
   * the account its bills inherit; a LINE may override that. Moving only
   * categories would leave every overriding line behind on the old account,
   * which is exactly the half-migration that makes the totals stop adding up.
   *
   * Income is deliberately untouched. A salary LANDS in the foreign account —
   * that is the whole point of holding it — so sweeping income lines across
   * would undo the arrangement this is meant to support.
   */
  moveAccountFunding(fromCardId, toCardId) {
    if (fromCardId === toCardId) return;

    const { categories, subcategories } = get();

    // Moved for the FUTURE: what was paid from the old account stays there.
    pinLinesToTheirAccount((line, account) => account === fromCardId && line.type !== 'income');

    for (const category of categories) {
      if (category.cardId === fromCardId) categoryRepo.update(category.id, { cardId: toCardId });
    }

    for (const sub of subcategories) {
      // Only explicit overrides. A line with a null `cardId` inherits from its
      // category, which has just been moved — rewriting it would convert an
      // inheritance into an override and quietly pin it to this account.
      if (sub.type === 'income') continue;
      if (sub.cardId === fromCardId) subcategoryRepo.update(sub.id, { cardId: toCardId });
    }

    get().refreshBoard();
  },
  deleteCategory(id) {
    /*
     * Deleting a category cascades to its lines. For the shared Debt category
     * that would silently destroy every loan's board line while leaving the
     * loans themselves behind — a bill vanishing from the plan with the debt
     * still owed. Loans are removed from the Loans screen, which cleans up both.
     *
     * The refusal is REPORTED rather than silent. A bare `return` here read to
     * the user as "delete is broken": the confirm alert accepted their Delete,
     * the screen popped, and the category was still on the board with nothing
     * said. Callers now get the reason and can show it.
     */
    const holdsLoan = get().subcategories.some(
      (sub) => sub.categoryId === id && sub.loanId,
    );
    if (holdsLoan) {
      return {
        ok: false,
        reason:
          'This category holds a loan installment. Delete the loan from the Loans tab — that removes its bill here too.',
      };
    }

    // Same rule as a line: history keeps the category (and its lines) archived.
    const lineIds = subcategoryRepo.allIncludingArchived()
      .filter((sub) => sub.categoryId === id)
      .map((sub) => sub.id);
    if (subcategoryRepo.hasHistory(lineIds)) {
      for (const lineId of lineIds) subcategoryRepo.archive(lineId);
      categoryRepo.archive(id);
    } else {
      categoryRepo.remove(id);
    }
    get().refreshBoard();
    return { ok: true };
  },

  addSubcategory(input) {
    const siblings = get().subcategories.filter((s) => s.categoryId === input.categoryId);
    const category = get().categories.find((c) => c.id === input.categoryId);
    // Resolved once: the anchor below depends on which cadence actually won,
    // which may come from the category rather than the caller.
    const frequency = input.frequency ?? category?.defaultFrequency ?? 'monthly';
    const created = subcategoryRepo.create({
      name: input.name,
      type: input.type ?? 'expense',
      categoryId: input.categoryId,
      plannedMinor: input.plannedMinor,
      // Fall back to the category's default cadence, not a blanket "monthly".
      frequency,
      /*
       * A one-time line counts in exactly one month, and needs to say which.
       *
       * Without an anchor the detail screen back-fills it from `createdAt`
       * (see app/subcategory/[id].tsx), so a one-time bill added while looking
       * at NEXT month silently landed in this one. Any other cadence recurs
       * and must carry no anchor at all.
       */
      onceInPeriod:
        frequency === 'one_time' ? (input.onceInPeriod ?? get().period) : null,
      dueDay: input.dueDay ?? null,
      icon: input.icon ?? 'pricetag-outline',
      color: category?.color ?? nextColor(siblings.length),
      cardId: input.cardId ?? null,
      loanId: input.loanId ?? null,
      planTargetMinor: input.planTargetMinor ?? null,
      planDueDate: input.planDueDate ?? null,
      planStartDate: input.planStartDate ?? null,
      houseScoped: input.houseScoped ?? false,
      // Only meaningful on a house-scoped line; stored regardless so turning
      // scoping on later does not lose a default the caller already knew.
      houseId: input.houseId ?? null,
      foreignAmountMinor: input.foreignAmountMinor ?? null,
      foreignCurrency: input.foreignCurrency ?? null,
      fundsNextMonth: input.fundsNextMonth ?? null,
      /*
       * The END of the sibling list, derived from the highest position in use
       * rather than from the sibling COUNT.
       *
       * A count is only the same number when the existing bills occupy a dense
       * `0..n-1` range, and onboarding does not produce one — it walks its
       * catalog handing out board-wide offsets, so "Living" was created holding
       * 4..9. Eight rows then made the next line 7, tying with the two already
       * there. Every read of `sort_order` orders by that column alone, so a tie
       * is undefined order: the list draws one arrangement, a drag writes
       * indexes against it, and the next read comes back different — which is
       * why reordering a bill appeared to do nothing.
       */
      sortOrder: nextSiblingSortOrder(siblings),
    });
    get().refreshBoard();
    return created;
  },
  updateSubcategory(id, patch) {
    // Saving plans belong only to yearly lines (product rule). If this edit
    // moves the line off yearly, wipe the plan fields so no stale sinking-fund
    // data lingers on a monthly/one-time/ongoing line.
    const current = get().subcategories.find((s) => s.id === id);
    const nextFrequency = patch.frequency ?? current?.frequency;
    const clearPlan =
      nextFrequency !== undefined && !supportsSavingPlan(nextFrequency)
        ? { planTargetMinor: null, planDueDate: null, planStartDate: null }
        : {};

    /*
     * Switching an ONGOING line to a dated bill collapses its entries into one.
     *
     * An ongoing line accumulates many charges; a dated bill holds exactly one. Left
     * alone, a "Groceries" line with five entries became a bill claiming those
     * five sum to a single payment — and, since any entry settles a bill, one
     * that silently marked itself paid.
     *
     * The entries are merged rather than dropped: the money was really spent,
     * and deleting a month of records because a picker changed would be the
     * worst possible reading of the gesture. The survivor keeps the total and
     * says where it came from.
     */
    const becomingPlanned =
      patch.frequency !== undefined &&
      !isOngoing(patch.frequency) &&
      current != null &&
      isOngoing(current.frequency);

    if (becomingPlanned) {
      const period = get().period;
      const entries = transactionRepo.bySubcategoryPeriod(id, period);
      if (entries.length > 0) {
        /*
         * Sum the entries into the month's typed actual, then drop them.
         *
         * A dated bill shows one amount field and no entry list, so entries
         * left in place would still count toward the total (see `billActual`)
         * while being invisible and uneditable on the screen. Their sum is
         * carried into the field that IS shown, with what they were kept as a
         * note so the detail is not simply lost.
         */
        const total = entries.reduce((sum, entry) => sum + entry.amountMinor, 0);
        const detail = entries
          .map((entry) => `${entry.name}: ${entry.amountMinor / 100}`)
          .join(', ');
        for (const entry of entries) transactionRepo.remove(entry.id);
        stateRepo.logTransaction(id, period, {
          status: 'paid',
          actualMinor: total,
          note:
            entries.length > 1
              ? `Combined from ${entries.length} entries — ${detail}`
              : (entries[0].note ?? null),
        });
      }
    }

    /*
     * Switching a BILL to an ongoing line carries its actual across as an entry.
     *
     * A paid bill often has no transaction at all — the paid toggle and a
     * confirmed SMS both write a per-month state row instead. An ongoing line reads
     * only its entries, so without this the line would flip to "nothing spent"
     * and lose a payment the user had already recorded.
     */
    const becomingBudget =
      patch.frequency !== undefined &&
      isOngoing(patch.frequency) &&
      current != null &&
      !isOngoing(current.frequency);

    if (becomingBudget) {
      const period = get().period;
      const actual = get().states.get(id)?.actualMinor ?? null;
      const alreadyLogged = transactionRepo.bySubcategoryPeriod(id, period).length > 0;
      if (actual != null && actual > 0 && !alreadyLogged) {
        transactionRepo.create({
          subcategoryId: id,
          period,
          name: current!.name,
          amountMinor: actual,
          date: new Date(),
          note: 'Carried over when this line became ongoing',
          houseId: null,
        });
      }
    }

    // A new account for the line: past payments stay on the account that paid them.
    if ('cardId' in patch && current && (patch.cardId ?? null) !== (current.cardId ?? null)) {
      pinLinesToTheirAccount((line) => line.id === id);
    }

    subcategoryRepo.update(id, { ...patch, ...clearPlan });
    get().refreshBoard();
  },
  deleteSubcategory(id) {
    // A line that has paid anything is archived, so its history stays true.
    if (subcategoryRepo.hasHistory([id])) subcategoryRepo.archive(id);
    else subcategoryRepo.remove(id);
    get().refreshBoard();
  },

  /** Move a subcategory under a different parent category, appending it to the
   * end of the target's list so ordering stays sensible. */
  changeSubcategoryParent(id, newCategoryId) {
    const siblings = get().subcategories.filter((s) => s.categoryId === newCategoryId);
    // An inheriting line takes the new category's account from now on — but
    // what it already paid was paid from the old one.
    pinLinesToTheirAccount((line) => line.id === id && line.cardId == null);
    // Past the target's highest position, not its count — see `addSubcategory`.
    subcategoryRepo.update(id, {
      categoryId: newCategoryId,
      sortOrder: nextSiblingSortOrder(siblings),
    });
    get().refreshBoard();
  },

  addTransaction(input) {
    /*
     * Filed by the SAME rule as a Smart Detect confirm (`fileForMonth`): rent
     * typed on 29 Nov is December's, and an early/late guess is asked about in
     * NEEDS YOU. A payment typed by hand and the same payment from the bank's
     * SMS must land in the same month.
     */
    const lineForMonth = get().subcategories.find((s) => s.id === input.subcategoryId);
    const filing =
      lineForMonth && !isOngoing(lineForMonth.frequency)
        ? fileForMonth(get().history, lineForMonth, input.date, {
            reversed: input.amountMinor < 0,
            period: input.period ?? null,
            monthChecked: input.monthChecked,
          })
        : { period: input.period ?? periodKey(input.date), monthCheck: null };
    const period = filing.period;

    /*
     * A DATED line holds ONE entry a month — it is a single bill paid once
     * (rent, the electricity bill, a subscription), so a second entry for the
     * same month is a correction of the first, not another payment.
     *
     * Replacing rather than refusing is deliberate: the second entry usually
     * arrives from Smart Detect confirming the very payment the user had
     * already typed in, and rejecting it would leave the accurate bank figure
     * on the floor while keeping the hand-typed guess.
     *
     * An ongoing line accumulates instead, which is the whole point of it.
     */
    const line = get().subcategories.find((s) => s.id === input.subcategoryId);
    /*
     * A refund (negative) is not a correction of the month's payment — it sits
     * beside it. Replacing the rent entry with its 2,000 refund would erase the
     * 60,000 that was actually paid.
     */
    if (line && !isOngoing(line.frequency) && input.amountMinor > 0 && input.keepOthers) {
      // Entries win over the month's typed figure, so that figure becomes one first.
      const month = get().history.states.find((st) => st.subcategoryId === line.id && st.period === period);
      const held = month?.status === 'paid' ? (month.actualMinor ?? 0) : 0;
      if (month && held > 0 && transactionRepo.bySubcategoryPeriod(line.id, period).length === 0) {
        transactionRepo.create({
          subcategoryId: line.id,
          period,
          name: line.name,
          amountMinor: held,
          date: month.completedAt ?? month.updatedAt ?? input.date,
          note: month.note ?? null,
          houseId: month.houseId ?? null,
        });
      }
    } else if (line && !isOngoing(line.frequency) && input.amountMinor > 0) {
      const paid = transactionRepo.bySubcategoryPeriod(line.id, period).filter((t) => t.amountMinor > 0);
      // Correcting a tank edits it, so it keeps its vehicle and fill-up.
      if (paid.length === 1 && isFuelLine(line) && parseEnabled(get().miniApps).has('fuel')) {
        const { id } = paid[0];
        keepFillInStep(id, () =>
          transactionRepo.update(id, {
            amountMinor: input.amountMinor,
            date: input.date,
            name: input.name,
            ...(input.note ? { note: input.note } : {}),
            ...(input.imageUri ? { imageUri: input.imageUri } : {}),
            ...(input.cardId ? { cardId: input.cardId } : {}),
            ...(input.houseId ? { houseId: input.houseId } : {}),
          }),
        );
        if (input.fuel) applyFuelChoice(id, input.fuel);
        else syncFuelNote(id);
        get().refreshBoard();
        get().refreshMiniAppData();
        return;
      }
      for (const existing of transactionRepo.bySubcategoryPeriod(input.subcategoryId, period)) {
        if (existing.amountMinor > 0) transactionRepo.remove(existing.id);
      }
    }

    const created = transactionRepo.create({
      subcategoryId: input.subcategoryId,
      period,
      name: input.name,
      amountMinor: input.amountMinor,
      date: input.date,
      note: input.note ?? null,
      imageUri: input.imageUri ?? null,
      houseId: input.houseId ?? null,
      cardId: input.cardId ?? null,
      monthCheck: filing.monthCheck,
      foreignAmountMinor: input.foreignAmountMinor ?? null,
      foreignCurrency: input.foreignCurrency ?? null,
      cardLeg: input.cardLeg ?? null,
    });
    if (input.fuel) {
      applyFuelChoice(created.id, input.fuel);
      get().refreshMiniAppData();
    }
    get().refreshBoard();
  },
  setTransactionFuel(id, choice) {
    applyFuelChoice(id, choice);
    get().refreshBoard();
    get().refreshMiniAppData();
  },
  /**
   * Re-split an existing transaction, or collapse it back to one line.
   *
   * A split is normally decided when a bank message is confirmed, but that is
   * the worst moment to know: the receipt is in the other hand, and the
   * categories only become obvious later. This lets the decision be made — or
   * corrected — from the entry itself.
   *
   * An empty `parts` list REMOVES the split rather than leaving one behind.
   * The transaction stays whole either way; splits are how its amount is
   * attributed, never a second copy of the money (see `transactionSplits`).
   */
  setTransactionSplits(transactionId, parts) {
    const hasFill = keepFillInStep(transactionId, () =>
      transactionSplitRepo.replace(
        transactionId,
        parts.map((part) => ({
          subcategoryId: part.subcategoryId,
          amountMinor: part.amountMinor,
          note: part.note ?? null,
        })),
      ),
    );

    /*
     * The transaction's OWN line follows the first part.
     *
     * Its `subcategoryId` is what the board reads when nothing is split, and
     * leaving it on the old category would make an entry that reads as
     * belonging somewhere none of its parts do.
     */
    if (parts.length > 0) {
      transactionRepo.update(transactionId, { subcategoryId: parts[0].subcategoryId });
    }

    get().refreshBoard();
    // The fuel screens re-read fill-ups only when the mini-app data changes.
    if (hasFill) get().refreshMiniAppData();
  },

  updateTransaction(id, patch) {
    // Keep the period in sync if the date moved to another month.
    const next = patch.date ? { ...patch, period: periodKey(patch.date) } : patch;
    const hasFill = keepFillInStep(id, () => transactionRepo.update(id, next));
    get().refreshBoard();
    if (hasFill) get().refreshMiniAppData();
  },
  settleMonthCheck(transactionId, period) {
    const entry = transactionRepo.byId(transactionId);
    if (!entry) return;
    if (period !== entry.period) {
      /*
       * The month it moves INTO may hold the line's single month figure (a
       * bill ticked paid with an amount, no entries). Once an entry lands
       * there the board and the ledger read entries only (`billActual`, the
       * ledger's dated-bill pass), so that figure would silently vanish. Make
       * it an entry first — the same step confirmDraft takes for a second
       * payment — so both payments count, once each.
       */
      const held = get().history.states.find(
        (st) => st.subcategoryId === entry.subcategoryId && st.period === period,
      );
      const heldFigure = held?.status === 'paid' ? (held.actualMinor ?? 0) : 0;
      if (held && heldFigure > 0 && transactionRepo.bySubcategoryPeriod(entry.subcategoryId, period).length === 0) {
        const line = get().subcategories.find((s) => s.id === entry.subcategoryId);
        transactionRepo.create({
          subcategoryId: entry.subcategoryId,
          period,
          name: line?.name ?? entry.name,
          amountMinor: heldFigure,
          date: held.completedAt ?? held.updatedAt ?? new Date(),
          note: held.note?.startsWith('From SMS: ') ? held.note.slice('From SMS: '.length) : (held.note ?? null),
          houseId: held.houseId ?? null,
          cardId: null,
        });
      }
    }
    // `period` only — the date stays the day the money moved, so balances do not shift.
    transactionRepo.update(transactionId, { period, monthCheck: null });
    get().refreshBoard();
  },
  deleteTransaction(id) {
    const hasFill = fuelEntryRepo.byTransaction(id) !== null;
    const removed = get().history.transactions.find((t) => t.id === id);
    // Journalled: the payment, its split parts (cascade) and the fill /
    // service / visit rows whose link to it is nulled all come back on Undo.
    undoable(
      () => transactionRepo.remove(id),
      () => ({ message: `Removed ${removed?.name ?? 'payment'}`, detail: 'Undo puts it back on its line and account.' }),
    );
    get().refreshBoard();
    if (hasFill) get().refreshMiniAppData();
  },

  addCard(input) {
    const created = cardRepo.create({ ...input, color: nextColor(get().cards.length) });
    get().refreshBoard();
    // A new account can be the missing half of a transfer already sitting in
    // the queue — see `recheckQueueAfterAccountChange`.
    get().recheckQueueAfterAccountChange();
    return created;
  },
  updateCard(id, patch) {
    const before = get().cards.find((card) => card.id === id);
    cardRepo.update(id, patch);
    get().refreshBoard();

    /*
     * Re-evaluate the queue when the numbers that IDENTIFY this account change.
     *
     * Matching happens on arrival, so a message that arrived while an account
     * number was wrong stays mis-classified forever — the correction never
     * reaches it. Observed on a real device: an NDB account carried a stale
     * last-4, so a LKR 282,534 transfer from DFCC sat in the queue as two
     * separate spends, and fixing the number changed nothing.
     *
     * Only when an identifying field actually moved. A rename or a colour
     * change cannot alter what matches, and re-pruning on every keystroke of a
     * nickname would be wasted work on the whole inbox.
     */
    const identityChanged = (
      ['accountNumber', 'last4', 'foreignAccountNumber', 'foreignLast4'] as const
    ).some((key) => key in patch && patch[key] !== before?.[key]);

    /*
     * Deferred a tick, so the recheck sees the SAVED card.
     *
     * `refreshBoard` above republishes the store, but the recheck reads
     * `selectAccountTransfers`, which is derived from that state — running it
     * synchronously in the same call read the pre-save snapshot, so a corrected
     * account number was still the old one at the moment it mattered and
     * nothing matched. Observed on a real device: the transfer paired and was
     * hidden, but the account it funded was never marked moved.
     */
    if (identityChanged) {
      setTimeout(() => get().recheckQueueAfterAccountChange(), 0);
    }
  },
  /**
   * Re-run pairing and auto-marking over everything already queued.
   *
   * `pruneSmsQueue` is the pass that does the work: it re-pairs internal
   * transfers, retires both halves, and marks a matching account moved. This
   * only wraps it so callers say WHY rather than how, and so a failure to
   * re-check can never break saving an account.
   */
  recheckQueueAfterAccountChange() {
    try {
      requeueSkippedForeign(get);
    } catch (error) {
      console.warn('Skipped-message requeue failed:', error);
    }
    try {
      get().pruneSmsQueue();
    } catch (error) {
      console.warn('Queue recheck skipped:', error);
    }
  },
  deleteCard(id) {
    // The last Cash wallet stays — see `ensureCashWallet`.
    const target = get().cards.find((c) => c.id === id);
    if (target && isWallet(target) && get().cards.filter((c) => isWallet(c)).length <= 1) return;
    /*
     * An account that ever moved money is ARCHIVED, not deleted.
     *
     * A hard delete set every `card_id` naming it to NULL, and a null account
     * on an entry means "the line's account" — so its past payments silently
     * re-booked onto whatever account the line uses next, and the cascades
     * took the moves and ticks INTO it out of the salary account's history.
     * Archived, its own movements leave the books with it, while the other
     * side of every transfer (money that really left or arrived elsewhere)
     * stays. Same rule as a line or a category with history.
     */
    pinLinesToTheirAccount((_line, account) => account === id);
    const history = get().history;
    const used =
      transactionRepo.namesAccount(id) ||
      history.states.some((st) => st.cardId === id) ||
      history.transfers.some((t) => t.cardId === id || t.fromCardId === id) ||
      (history.moves ?? []).some((m) => m.toCardId === id || m.fromCardId === id) ||
      (history.checkpoints ?? []).some((cp) => cp.cardId === id);
    if (used) {
      // What the deletion's SET NULL did for the plan: lines need a new account.
      for (const category of categoryRepo.allIncludingArchived()) {
        if (category.cardId === id) categoryRepo.update(category.id, { cardId: null });
      }
      for (const line of subcategoryRepo.allIncludingArchived()) {
        if (line.cardId === id) subcategoryRepo.update(line.id, { cardId: null });
        if (line.paysCardId === id) subcategoryRepo.update(line.id, { paysCardId: null });
      }
      for (const income of get().incomes) {
        if (income.cardId === id) incomeRepo.update(income.id, { cardId: null });
      }
      cardRepo.update(id, { archivedAt: new Date() });
    } else {
      cardRepo.remove(id);
    }
    get().refreshBoard();
  },

  addIncome(input) {
    incomeRepo.create(input);
    get().refreshBoard();
  },
  updateIncome(id, patch) {
    incomeRepo.update(id, patch);
    get().refreshBoard();
  },
  deleteIncome(id) {
    incomeRepo.remove(id);
    get().refreshBoard();
  },

  /**
   * Record a loan and put its installment on the board as a line under the one
   * shared "Debt" category.
   *
   * Every loan is the same kind of commitment, so they belong together as
   * sibling lines rather than a category each — which is also what the ratio
   * block already assumed (it treats "contains a loan-linked line" as debt).
   * Creating the line here means a loan can never again exist without appearing
   * in the plan, which is how a loan could previously be invisible in PLANNED.
   */
  addLoan(input, payDay) {
    const loan = loanRepo.create(input);

    // The installment is derived, never stored, so the line always agrees with
    // the loan's terms (see core/amortization.ts).
    const { installmentMinor } = buildSchedule({
      principalMinor: loan.principalMinor,
      annualRatePct: loan.annualRatePct,
      termMonths: loan.termMonths,
      interestMethod: loan.interestMethod,
    });

    /*
     * Icons match the catalog's Debt category (see categoryCatalog.ts): a
     * banknote for the group, and the loan's own kind for each line. They are
     * repeated rather than read from the catalog because this row is created by
     * a migration path too — see `consolidateDebtCategories` in db/client.ts,
     * which must agree with this.
     */
    const debtCategory =
      get().categories.find((category) => category.id === DEBT_CATEGORY_ID) ??
      categoryRepo.create({
        id: DEBT_CATEGORY_ID,
        name: 'Debt',
        color: '#B7791F',
        icon: 'cash-outline',
        dueDay: 1,
      });

    subcategoryRepo.create({
      name: loan.name,
      categoryId: debtCategory.id,
      plannedMinor: installmentMinor,
      frequency: 'monthly',
      // Per KIND, so a lease and a mortgage are told apart at a glance rather
      // than every debt line wearing the same mark as its parent.
      icon: LOAN_LINE_ICON[loan.kind] ?? 'cash-outline',
      /*
       * The LENDER'S colour, so the line on the board and the card on the Loans
       * tab are recognisably the same debt. Three loans under one Debt category
       * otherwise render as three identical amber rows, and the user has to
       * read each name to tell which bank they are looking at.
       */
      color: loan.bankId ? resolveBrand({ bankId: loan.bankId }).color : debtCategory.color,
      loanId: loan.id,
      ...(payDay !== undefined ? { dueDay: payDay } : null),
    });

    get().refreshBoard();
  },
  /**
   * Change a loan's terms, and re-derive the board line that follows from them.
   *
   * The installment is never stored on the loan — it is computed from principal,
   * rate and term — so editing any of those has to rewrite the subcategory's
   * `plannedMinor` too. Skipping that would leave the plan quietly funding the
   * OLD installment, which is the kind of wrong figure nobody notices until the
   * money is short.
   */
  updateLoan(id, patch, payDay) {
    const updated = loanRepo.update(id, patch);
    if (!updated) return;

    const { installmentMinor } = buildSchedule({
      principalMinor: updated.principalMinor,
      annualRatePct: updated.annualRatePct,
      termMonths: updated.termMonths,
      interestMethod: updated.interestMethod,
    });

    // Renaming the loan renames its line as well, so the two never disagree on
    // the board.
    for (const sub of get().subcategories.filter((s) => s.loanId === id)) {
      subcategoryRepo.update(sub.id, {
        name: updated.name,
        plannedMinor: installmentMinor,
        // Moving the loan to a different lender re-colours its line too, or the
        // board would keep showing the old bank's hue.
        ...(updated.bankId ? { color: resolveBrand({ bankId: updated.bankId }).color } : null),
        icon: LOAN_LINE_ICON[updated.kind] ?? 'cash-outline',
        ...(payDay !== undefined ? { dueDay: payDay } : null),
      });
    }

    get().refreshBoard();
  },

  /** Remove a loan and the board line it created, so no orphan bill remains. */
  deleteLoan(id) {
    for (const sub of get().subcategories.filter((s) => s.loanId === id)) {
      subcategoryRepo.remove(sub.id);
    }
    loanRepo.remove(id);
    get().refreshBoard();
  },

  ...createSmsSlice(set, get, api),


  addHouse(input) {
    const created = houseRepo.create({
      ...input,
      // First house is the user's own home unless they said otherwise: with one
      // house every payment belongs to it, and having no primary would leave
      // `defaultHouseId` with nothing to fall back on.
      isPrimary: input.isPrimary ?? get().houses.length === 0,
      sortOrder: input.sortOrder ?? get().houses.length,
    });

    /*
     * Mark existing per-property lines as house-scoped, once a SECOND house
     * makes the distinction meaningful.
     *
     * A board created before this feature has every line at `house_scoped = 0`,
     * because scoping is set at creation from a catalog id or an SMS hint that
     * older lines never had. Without this, a user could add their parents'
     * house, go to tag the electricity bill, and find no picker anywhere — the
     * feature would look broken while working exactly as written.
     *
     * Runs on the second house rather than the first because that is the moment
     * the question becomes answerable, and only touches lines still at the
     * default — a line the user has deliberately unscoped stays unscoped.
     */
    const houses = houseRepo.all();
    /*
     * Backfill once the SECOND house exists — the moment "which house?" becomes
     * a real question. `>= 2` rather than `=== 2` because houses can also be
     * seeded in a batch (see `ensureHousesSeeded`), where the count jumps past
     * two and an equality check would silently skip the backfill entirely.
     */
    if (houses.length >= 2) {
      for (const sub of get().subcategories) {
        if (sub.houseScoped) continue;

        const category = get().categories.find((c) => c.id === sub.categoryId);
        if (!isHouseScopedName(`${sub.name} ${category?.name ?? ''}`)) continue;

        subcategoryRepo.update(sub.id, {
          houseScoped: true,
          // Default to the user's own home; the picker is what changes it.
          houseId: houses.find((house) => house.isPrimary)?.id ?? null,
        });
      }
    }

    get().refreshBoard();
    return created;
  },

  updateHouse(id, patch) {
    houseRepo.update(id, patch);
    get().refreshBoard();
  },

  setPrimaryHouse(id) {
    houseRepo.setPrimary(id);
    get().refreshBoard();
  },

  deleteHouse(id) {
    houseRepo.remove(id);

    /*
     * Promote another house when the primary one is removed.
     *
     * Without this, deleting the home leaves every house unflagged and
     * `defaultHouseId` falls through to null — so new payments silently stop
     * being attributed to anything on a setup that still has houses in it.
     */
    const remaining = houseRepo.all();
    if (remaining.length > 0 && !remaining.some((house) => house.isPrimary)) {
      houseRepo.setPrimary(remaining[0].id);
    }

    get().refreshBoard();
  },

}));

/*
 * Undo for the Smart Detect decisions — confirm, dismiss, and "it was a buddy
 * loan / repayment". Each writes across several tables, so each is journalled
 * (see `journal` in shared/lib/undo) and Undo rolls back exactly what that one
 * tap wrote, then puts the message back in review. Wrapped here, once, rather
 * than at every button, so the home card, the detail screen and anything
 * added later all get the same Undo.
 */
function withSmartDetectUndo<
  K extends
    | 'confirmDraft'
    | 'dismissDraft'
    | 'logDraftAsBuddyLoan'
    | 'logDraftAsBuddyRepayment'
    | 'moveDraftToWallet'
    | 'logDraftAsMoneyIn',
>(
  name: K,
  describe: (draftName: string, state: AppState, args: Parameters<AppState[K]>, draft: SmsDraft) => string,
): void {
  const original = useAppStore.getState()[name] as (...args: unknown[]) => unknown;
  const wrapped = (...args: unknown[]) => {
    const draftId = args[0] as string;
    const draft = useAppStore.getState().smsDrafts.find((d) => d.id === draftId);
    if (!draft) return original(...args);
    let result: unknown;
    // Every table: the payment, the ticked bill, learned rules, the message's
    // own status and log row — all of it goes back, and the message returns
    // to Smart Detect.
    undoable(
      () => {
        result = original(...args);
      },
      () => ({
        message: describe(draft.parsed.merchant?.trim() || 'Payment', useAppStore.getState(), args as Parameters<AppState[K]>, draft),
        detail: 'Undo puts the message back in Smart Detect.',
      }),
    );
    return result;
  };
  useAppStore.setState({ [name]: wrapped } as Partial<AppState>);
}

withSmartDetectUndo('confirmDraft', (label, state, [, overrides], draft) => {
  const lineId = overrides?.subcategoryId ?? draft.subcategoryId;
  const line = lineId ? state.subcategories.find((s) => s.id === lineId) : undefined;
  return line ? `Logged ${label} to ${line.name}` : `Logged ${label}`;
});
withSmartDetectUndo('dismissDraft', (label) => `Dismissed ${label}`);
withSmartDetectUndo('moveDraftToWallet', (_label, state, [, walletId], draft) => {
  const wallet = (walletId ? state.cards.find((c) => c.id === walletId) : null) ?? defaultWallet(state.cards);
  return `${formatMoney(draft.amountMinor)} put in ${wallet ? accountLabel(wallet).primary : 'your cash wallet'}`;
});
withSmartDetectUndo('logDraftAsMoneyIn', (_label, state, _args, draft) => {
  const into = moneyInAccount(draft, state.cards);
  return `+${formatMoney(draft.amountMinor)} into ${into ? accountLabel(into.account).primary : 'your account'}`;
});
withSmartDetectUndo('logDraftAsBuddyLoan', (_label, _s, [, input]) => `Recorded as a loan with ${input.personName}`);
withSmartDetectUndo('logDraftAsBuddyRepayment', (_label, _s, [, input]) => `Recorded as ${input.personName ?? 'a'} repayment`);

// --------------------------------------------------------------- subscribing
//
// `useAppStore()` with no argument subscribes a component to EVERY field, so
// any mutation anywhere re-renders it. These hooks narrow that.

/**
 * The store's actions, with a stable identity.
 *
 * Actions are created once inside `create()` and never reassigned, so this
 * object's contents never change — subscribing to it therefore never triggers
 * a re-render. Use it wherever a component only dispatches and does not read:
 *
 *   const { addTransaction } = useAppActions();
 *
 * Prefer this over `useAppStore()` for handlers and effects; it also makes the
 * dependency honest, since an action in a `useEffect` dep list is now stable
 * rather than a fresh reference each render.
 */
/**
 * The function-valued half of AppState. Derived rather than hand-listed, so
 * adding an action to the interface adds it here automatically.
 */
export type AppActions = ActionsOf<AppState>;

/** See selectActions.ts for why this is cached and how it is tested. */
const selectActions = createActionsSelector<AppState>();

export function useAppActions(): AppActions {
  return useAppStore(selectActions);
}

/**
 * Subscribe to one derived slice.
 *
 * Equivalent to `useAppStore(selector)`, named so call sites read as an intent
 * ("I need the card views") rather than a store access, and so the selector
 * form is the obvious default in a file that already imports this.
 */
export function useAppSelector<T>(selector: (state: AppState) => T): T {
  return useAppStore(selector);
}

/**
 * Derived views live in selectors.ts; re-exported so the ~47 files that read
 * `selectCardViews` and friends from this module keep working, and so there is
 * one obvious import for "the store and what you compute from it".
 */
/** The bank's published rate for a conversion being recorded now — see `standardRateFor`. */
export function standardRateOf(
  state: Pick<AppState, 'cards' | 'currency' | 'rates' | 'bankRatesByCurrency'>,
  fromCardId: string | null,
  fromLeg: string | null,
  toCardId: string,
  toLeg: string | null,
): number | null {
  return standardRateFor({
    cards: state.cards,
    home: state.currency,
    rates: state.rates,
    bankRatesByCurrency: state.bankRatesByCurrency,
    fromCardId,
    fromLeg,
    toCardId,
    toLeg,
  });
}

export * from './selectors';

/**
 * Re-exported from the SMS slice, which owns it. `export ... from` forwards the
 * live binding, so a reader here sees each drain's update rather than the value
 * captured at import time — which a `const` copy would freeze at null.
 */
export { lastDrainReport } from './smsSlice';

/** A JSON string[] setting, tolerant of a missing or hand-edited value. */
function readIdList(raw: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}
