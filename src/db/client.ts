import * as SQLite from 'expo-sqlite';
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { Directory, File, Paths } from 'expo-file-system';
import * as schema from './schema';
import { openEncryptedDatabase } from './encryption';
import { isSealed, sealValue, SEALED_COLUMNS } from '~/shared/lib/crypto/secretField';

/**
 * The SQLite file, inside the com.lahirudilshan.dayly app container.
 */
const DATABASE_NAME = 'dayly.db';

/**
 * Where the database lives — deliberately NOT the default.
 *
 * expo-sqlite defaults to `Documents/SQLite`, and this app sets
 * `UIFileSharingEnabled` so the Shortcuts automation can drop SMS files into
 * Documents (see services/smsInboxFile.ts). Those two facts together put the
 * entire database — every balance, account number and stored bank message —
 * in a folder the Files app lists, where anyone holding the unlocked phone can
 * read, copy or delete it. App Lock does not help: it guards the UI, not a file
 * another app can open.
 *
 * `Library/Application Support` is the Apple-designated home for app data the
 * user should not manage by hand, and it is never exposed by file sharing. It
 * is also backed up, unlike Caches, which the system may delete under storage
 * pressure — losing the user's entire board.
 *
 * A path string rather than a `Paths` constant because expo-file-system exposes
 * only cache/bundle/document; `openDatabaseSync` joins this to the filename
 * verbatim, so deriving it from the document directory is the reliable route.
 */
const DATABASE_DIRECTORY = (() => {
  const documents = Paths.document.uri.replace(/\/$/, '');
  const container = documents.replace(/\/Documents$/, '');

  /*
   * If the path did not end in `/Documents` the platform layout is not what
   * this assumed, and a blind `.replace()` would silently leave the database
   * inside the shared folder — the exact exposure this exists to prevent. A
   * private subfolder of Documents is the safe fallback: still not ideal, but
   * `.no-sync`-style naming keeps it out of the way and the data stays intact.
   */
  if (container === documents) return `${documents}/.private`;

  return `${container}/Library/Application Support`;
})();

/**
 * Move a database that predates {@link DATABASE_DIRECTORY} out of Documents.
 *
 * Must run BEFORE the database is opened: opening at the new path would create
 * an empty database and the user's real data would silently vanish from the app
 * while still sitting, exposed, in the old location.
 *
 * All three SQLite files move together. `-wal` holds committed transactions not
 * yet folded into the main file, so moving `.db` alone can discard the most
 * recent writes; `-shm` is disposable but is moved for tidiness rather than
 * left behind to confuse the next reader.
 *
 * Best-effort by design: a device that cannot complete the move keeps working
 * from the old location (the fallback below), because failing to start is far
 * worse than staying where we were.
 */
function migrateDatabaseLocation(): string {
  const legacyDir = new Directory(Paths.document, 'SQLite');
  const targetDir = new Directory(DATABASE_DIRECTORY);

  try {
    if (!targetDir.exists) targetDir.create({ intermediates: true });

    const target = new File(targetDir, DATABASE_NAME);
    // Already migrated (or a fresh install): nothing in the old spot to move.
    if (target.exists || !legacyDir.exists) return DATABASE_DIRECTORY;

    const legacy = new File(legacyDir, DATABASE_NAME);
    if (!legacy.exists) return DATABASE_DIRECTORY;

    /*
     * `moveSync`, never `move`: the async variant returns a Promise, and this
     * function's return value is passed straight to `openDatabaseSync` below.
     * An un-awaited move would race the open, which would find a missing (or
     * half-written) file and silently create an empty database in its place.
     */
    for (const suffix of ['', '-wal', '-shm']) {
      const from = new File(legacyDir, `${DATABASE_NAME}${suffix}`);
      if (from.exists) from.moveSync(new File(targetDir, `${DATABASE_NAME}${suffix}`));
    }

    // Only when empty, so anything unexpected the user parked there survives.
    if (legacyDir.list().length === 0) legacyDir.delete();

    return DATABASE_DIRECTORY;
  } catch {
    /*
     * Fall back to wherever the data actually is. Returning the new directory
     * after a half-finished move would open an empty database and present the
     * user with an app that has lost everything.
     */
    try {
      if (new File(legacyDir, DATABASE_NAME).exists) return legacyDir.uri;
    } catch {
      // Fall through to the new directory: there is nothing to preserve.
    }
    return DATABASE_DIRECTORY;
  }
}

/**
 * Single shared connection. expo-sqlite handles concurrency internally, and
 * opening the database twice risks divergent WAL state.
 */
const expoDb = openEncryptedDatabase(DATABASE_NAME, migrateDatabaseLocation(), (name, dir, primary) =>
  SQLite.openDatabaseSync(name, primary ? { enableChangeListener: true } : {}, dir),
);

export const db = drizzle(expoDb, { schema });
export type Database = typeof db;
export { expoDb, DATABASE_NAME };

/**
 * Schema is applied as raw `IF NOT EXISTS` DDL rather than generated migration
 * files: for a local-only app this removes a codegen step while staying
 * explicit. `user_version` gates destructive upgrades.
 */
const SCHEMA_VERSION = 10;

const DDL = [
  /*
   * Every row deleted from a synced table, so the delete can travel.
   *
   * Sync merges this phone's rows with the Drive file's, newest wins. A row
   * deleted here is simply ABSENT, and absence loses to the file's live copy —
   * so every delete (a loan, a payment, a bill) came back on the next sync.
   * Filled by AFTER DELETE triggers (see `ensureDeletionLog`) rather than by
   * each repository, so a cascaded child row is recorded too and no delete
   * path can forget. `exportForSync` turns these into tombstones.
   */
  `CREATE TABLE IF NOT EXISTS sync_deletions (
    table_name TEXT NOT NULL,
    row_id TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,
    PRIMARY KEY (table_name, row_id)
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL DEFAULT 'bank',
    bank_id TEXT,
    bank_name TEXT,
    nickname TEXT,
    last4 TEXT,
    color TEXT NOT NULL DEFAULT '#6366F1',
    icon TEXT NOT NULL DEFAULT 'card-outline',
    is_card INTEGER NOT NULL DEFAULT 0,
    card_number TEXT,
    cvv TEXT,
    expiry TEXT,
    account_number TEXT,
    branch TEXT,
    holder_name TEXT,
    bank_code TEXT,
    -- What the account holds, as an ISO code. Null means the home currency;
    -- see the cards table in schema.ts and accountCurrency().
    currency TEXT,
    -- The FOREIGN leg of a dual-currency relationship: a second number, the
    -- currency behind it, and its last 4 for SMS matching. All null on a
    -- single-currency account. See the cards table in schema.ts.
    foreign_account_number TEXT,
    foreign_currency TEXT,
    foreign_last4 TEXT,
    target_minor INTEGER,
    opening_balance_minor INTEGER NOT NULL DEFAULT 0,
    archived_at INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS loans (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'personal',
    bank_id TEXT,
    principal_minor INTEGER NOT NULL,
    annual_rate_pct REAL NOT NULL,
    -- How the lender charges the rate: reducing balance (emi) or flat. See
    -- the loans table in schema.ts. Declared here AND in ensureAdditiveColumns,
    -- since that pass only touches tables that already exist.
    interest_method TEXT NOT NULL DEFAULT 'emi',
    term_months INTEGER NOT NULL,
    start_date INTEGER NOT NULL,
    color TEXT NOT NULL DEFAULT '#F97316',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // The primary object — funded as a unit, owns its own card/due day (see schema.ts).
  `CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    color TEXT NOT NULL DEFAULT '#6366F1',
    icon TEXT NOT NULL DEFAULT 'albums-outline',
    due_day INTEGER NOT NULL DEFAULT 1,
    default_frequency TEXT NOT NULL DEFAULT 'monthly',
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at INTEGER,
    -- Tracked, not budgeted; NULL = never asked. See schema.ts.
    track_only INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // The real budget line — the board's leaf.
  `CREATE TABLE IF NOT EXISTS subcategories (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'expense',
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    color TEXT NOT NULL DEFAULT '#6366F1',
    icon TEXT NOT NULL DEFAULT 'pricetag-outline',
    planned_minor INTEGER NOT NULL DEFAULT 0,
    frequency TEXT NOT NULL DEFAULT 'monthly',
    due_day INTEGER,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    loan_id TEXT REFERENCES loans(id) ON DELETE SET NULL,
    pays_card_id TEXT,
    foreign_amount_minor INTEGER,
    foreign_currency TEXT,
    once_in_period TEXT,
    plan_target_minor INTEGER,
    plan_due_date INTEGER,
    plan_start_date INTEGER,
    plan_remind_days_before INTEGER NOT NULL DEFAULT 14,
    -- Per-property attribution. A plain flag with no foreign key, so it is safe
    -- to declare here even though houses is created later in this same list.
    -- house_id is deliberately NOT here: it references houses, and adding it
    -- alongside its index is left to ensureAdditiveColumns, which now runs
    -- after the DDL as well as before it.
    house_scoped INTEGER NOT NULL DEFAULT 0,
    funds_next_month INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS subcategory_states (
    id TEXT PRIMARY KEY NOT NULL,
    subcategory_id TEXT NOT NULL REFERENCES subcategories(id) ON DELETE CASCADE,
    period TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    actual_minor INTEGER,
    -- What a tick cost, frozen at the time. See schema.ts.
    paid_amount_minor INTEGER,
    transferred_at INTEGER,
    completed_at INTEGER,
    note TEXT,
    image_uri TEXT,
    -- The account a past payment came from, once the line's account changed.
    card_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // Individual entries under an `ongoing` subcategory — see schema.ts.
  `CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY NOT NULL,
    subcategory_id TEXT NOT NULL REFERENCES subcategories(id) ON DELETE CASCADE,
    period TEXT NOT NULL,
    name TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    date INTEGER NOT NULL,
    note TEXT,
    image_uri TEXT,
    vehicle_id TEXT,
    fuel_skipped INTEGER,
    -- 'late' | 'early' while the user has not confirmed the month — see schema.ts.
    month_check TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // The parts of a split payment — see `transactionSplits` in schema.ts. A
  // transaction with no rows here is unsplit, which is every row that predates
  // the table, so nothing needs backfilling.
  `CREATE TABLE IF NOT EXISTS transaction_splits (
    id TEXT PRIMARY KEY NOT NULL,
    transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    subcategory_id TEXT NOT NULL REFERENCES subcategories(id) ON DELETE CASCADE,
    amount_minor INTEGER NOT NULL,
    note TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS transaction_splits_txn_idx ON transaction_splits(transaction_id)`,
  `CREATE INDEX IF NOT EXISTS transaction_splits_sub_idx ON transaction_splits(subcategory_id)`,
  `
  CREATE TABLE IF NOT EXISTS account_transfers (
    id TEXT PRIMARY KEY NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    -- "YYYY-MM".
    period TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    transferred_at INTEGER,
    -- What a bank message confirmed, when the tick was automatic. Null for a
    -- manual one. See the accountTransfers table in schema.ts.
    matched_amount_minor INTEGER,
    -- What was moved, in the receiving account's currency. See schema.ts.
    amount_minor INTEGER,
    -- Where it came from: a card id, 'external', or null (legacy: salary account).
    from_card_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  );
CREATE TABLE IF NOT EXISTS category_states (
    id TEXT PRIMARY KEY NOT NULL,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    period TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    transferred_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS fundings (
    id TEXT PRIMARY KEY NOT NULL,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    period TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    date INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS incomes (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    foreign_amount REAL,
    foreign_rate REAL,
    foreign_currency TEXT,
    icon TEXT NOT NULL DEFAULT 'cash-outline',
    color TEXT NOT NULL DEFAULT '#0F8A4D',
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // Fuel mini-app — see core/miniApps.ts. Opt-in, so these stay empty on a
  // device that never enables it.
  `CREATE TABLE IF NOT EXISTS vehicles (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    registration TEXT,
    kind TEXT NOT NULL DEFAULT 'car',
    fuel_type TEXT NOT NULL DEFAULT 'petrol',
    tank_litres REAL,
    odometer_unit TEXT NOT NULL DEFAULT 'km',
    color TEXT NOT NULL DEFAULT '#0E9F6E',
    icon TEXT NOT NULL DEFAULT 'car-sport-outline',
    image_uri TEXT,
    condition TEXT,
    acquired_odometer REAL,
    acquired_at INTEGER,
    make TEXT,
    model TEXT,
    year INTEGER,
    engine TEXT,
    transmission TEXT,
    service_interval_km REAL,
    service_interval_months INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS fuel_entries (
    id TEXT PRIMARY KEY NOT NULL,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    filled_at INTEGER NOT NULL,
    odometer REAL NOT NULL,
    litres REAL NOT NULL,
    is_full_tank INTEGER NOT NULL DEFAULT 1,
    missed_previous INTEGER NOT NULL DEFAULT 0,
    price_per_litre_minor INTEGER,
    total_minor INTEGER,
    transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
    station TEXT,
    topped_up INTEGER,
    top_up_litres REAL,
    odometer_reset INTEGER,
    note TEXT,
    image_uri TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS fuel_entries_vehicle_idx ON fuel_entries(vehicle_id)`,
  `CREATE INDEX IF NOT EXISTS fuel_entries_odometer_idx ON fuel_entries(vehicle_id, odometer)`,
  `CREATE TABLE IF NOT EXISTS vehicle_services (
    id TEXT PRIMARY KEY NOT NULL,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    serviced_at INTEGER NOT NULL,
    odometer REAL,
    kind TEXT NOT NULL DEFAULT 'service',
    title TEXT NOT NULL,
    cost_minor INTEGER,
    transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
    next_due_odometer REAL,
    next_due_date INTEGER,
    note TEXT,
    image_uri TEXT,
    coverage_confirmed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS vehicle_services_vehicle_idx ON vehicle_services(vehicle_id)`,
  `CREATE TABLE IF NOT EXISTS service_items (
    id TEXT PRIMARY KEY NOT NULL,
    service_id TEXT NOT NULL REFERENCES vehicle_services(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 1,
    unit_price_minor INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'part',
    note TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    item_key TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS service_items_service_idx ON service_items(service_id)`,
  `CREATE TABLE IF NOT EXISTS maintenance_marks (
    id TEXT PRIMARY KEY NOT NULL,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,
    action TEXT NOT NULL DEFAULT 'done',
    done_at INTEGER NOT NULL,
    odometer REAL,
    service_id TEXT REFERENCES vehicle_services(id) ON DELETE SET NULL,
    note TEXT,
    brand TEXT,
    spec TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS maintenance_marks_vehicle_idx ON maintenance_marks(vehicle_id, item_key)`,
  `CREATE TABLE IF NOT EXISTS maintenance_overrides (
    id TEXT PRIMARY KEY NOT NULL,
    vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,
    title TEXT,
    item_group TEXT,
    action TEXT,
    every_km REAL,
    every_months INTEGER,
    applies INTEGER NOT NULL DEFAULT 1,
    recommended TEXT,
    detail TEXT,
    source TEXT NOT NULL DEFAULT 'user',
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS maintenance_overrides_vehicle_idx ON maintenance_overrides(vehicle_id)`,
  // Health mini-app — see core/miniApps.ts. Opt-in, so these stay empty on a
  // device that never enables it. Column comments live in schema.ts.
  `CREATE TABLE IF NOT EXISTS health_people (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    -- One of the keys in PERSON_RELATIONS, 'self' included. Declared here AND in
    -- ensureAdditiveColumns, since that pass only touches existing tables.
    relation TEXT,
    relation_label TEXT,
    born_on INTEGER,
    blood_group TEXT,
    allergies TEXT,
    conditions TEXT,
    sex TEXT,
    height_cm REAL,
    waist_cm REAL,
    length_unit TEXT,
    note TEXT,
    color TEXT NOT NULL DEFAULT '#D6336C',
    icon TEXT NOT NULL DEFAULT 'person-outline',
    image_uri TEXT,
    is_self INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS health_visits (
    id TEXT PRIMARY KEY NOT NULL,
    person_id TEXT NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
    visited_at INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'consultation',
    doctor TEXT,
    facility TEXT,
    speciality TEXT,
    reason TEXT,
    diagnosis TEXT,
    note TEXT,
    cost_minor INTEGER,
    transaction_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
    follow_up_on INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS health_visits_person_idx ON health_visits(person_id, visited_at)`,
  `CREATE INDEX IF NOT EXISTS health_visits_follow_up_idx ON health_visits(follow_up_on)`,
  // A prescription line, not a dose tracker — see `healthMedicines` in schema.ts.
  `CREATE TABLE IF NOT EXISTS health_medicines (
    id TEXT PRIMARY KEY NOT NULL,
    person_id TEXT NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    dosage TEXT,
    generic_name TEXT,
    form TEXT NOT NULL DEFAULT 'tablet',
    instructions TEXT,
    started_on INTEGER,
    ended_on INTEGER,
    prescribed_by TEXT,
    visit_id TEXT REFERENCES health_visits(id) ON DELETE SET NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS health_medicines_person_idx ON health_medicines(person_id)`,
  `CREATE INDEX IF NOT EXISTS health_medicines_visit_idx ON health_medicines(visit_id)`,
  `CREATE TABLE IF NOT EXISTS health_documents (
    id TEXT PRIMARY KEY NOT NULL,
    person_id TEXT NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
    visit_id TEXT REFERENCES health_visits(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'report',
    image_uri TEXT,
    document_date INTEGER NOT NULL,
    summary TEXT,
    note TEXT,
    tags TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS health_documents_person_idx ON health_documents(person_id, document_date)`,
  `CREATE INDEX IF NOT EXISTS health_documents_visit_idx ON health_documents(visit_id)`,
  `CREATE TABLE IF NOT EXISTS health_readings (
    id TEXT PRIMARY KEY NOT NULL,
    person_id TEXT NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
    visit_id TEXT REFERENCES health_visits(id) ON DELETE SET NULL,
    metric TEXT NOT NULL DEFAULT 'blood_pressure',
    value REAL NOT NULL,
    value_secondary REAL,
    unit TEXT,
    measured_at INTEGER NOT NULL,
    context TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS health_readings_person_idx ON health_readings(person_id, metric, measured_at)`,
  // AI lab-report analysis — column comments live in schema.ts.
  `CREATE TABLE IF NOT EXISTS health_analyses (
    id TEXT PRIMARY KEY NOT NULL,
    person_id TEXT NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
    document_ids TEXT NOT NULL DEFAULT '[]',
    headline TEXT NOT NULL,
    summary TEXT NOT NULL,
    overall_json TEXT NOT NULL DEFAULT '{}',
    model TEXT,
    report_date INTEGER NOT NULL,
    analysed_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS health_analyses_person_idx ON health_analyses(person_id, report_date)`,
  `CREATE TABLE IF NOT EXISTS health_lab_results (
    id TEXT PRIMARY KEY NOT NULL,
    person_id TEXT NOT NULL REFERENCES health_people(id) ON DELETE CASCADE,
    analysis_id TEXT NOT NULL REFERENCES health_analyses(id) ON DELETE CASCADE,
    document_id TEXT REFERENCES health_documents(id) ON DELETE SET NULL,
    test_key TEXT NOT NULL,
    test_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    value REAL,
    value_text TEXT NOT NULL,
    unit TEXT,
    ref_low REAL,
    ref_high REAL,
    ref_text TEXT,
    status TEXT NOT NULL DEFAULT 'unknown',
    meaning TEXT,
    if_high TEXT,
    if_low TEXT,
    body_area TEXT,
    explanation TEXT,
    search_terms TEXT NOT NULL DEFAULT '',
    measured_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS health_lab_results_person_idx ON health_lab_results(person_id, test_key, measured_at)`,
  `CREATE INDEX IF NOT EXISTS health_lab_results_analysis_idx ON health_lab_results(analysis_id)`,
  // Buddy loans mini-app — see shared/lib/miniApps.ts. Opt-in, so these stay
  // empty on a device that never enables it. Column comments live in schema.ts.
  `CREATE TABLE IF NOT EXISTS buddy_loans (
    id TEXT PRIMARY KEY NOT NULL,
    person_name TEXT NOT NULL,
    person_contact TEXT,
    amount_minor INTEGER NOT NULL,
    direction TEXT NOT NULL DEFAULT 'lent',
    method TEXT NOT NULL DEFAULT 'cash',
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    card_leg TEXT,
    account_amount_minor INTEGER,
    lent_on INTEGER NOT NULL,
    -- Nullable: a loan with no promised date never becomes a reminder.
    due_on INTEGER,
    status TEXT NOT NULL DEFAULT 'outstanding',
    closed_on INTEGER,
    image_uri TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS buddy_loans_status_idx ON buddy_loans(status, due_on)`,
  `CREATE TABLE IF NOT EXISTS buddy_repayments (
    id TEXT PRIMARY KEY NOT NULL,
    loan_id TEXT NOT NULL REFERENCES buddy_loans(id) ON DELETE CASCADE,
    amount_minor INTEGER NOT NULL,
    paid_on INTEGER NOT NULL,
    card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    card_leg TEXT,
    account_amount_minor INTEGER,
    image_uri TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS buddy_repayments_loan_idx ON buddy_repayments(loan_id, paid_on)`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // Properties whose bills the user pays — see `houses` in schema.ts.
  `CREATE TABLE IF NOT EXISTS houses (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    color TEXT NOT NULL DEFAULT '#0F6FDE',
    icon TEXT NOT NULL DEFAULT 'home-outline',
    note TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    archived_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // NOTE: the house_id indexes are NOT created here. On an upgraded device the
  // column is added by `ensureAdditiveColumns`, which runs after this DDL — so
  // indexing it here would fail on exactly the devices that need the migration.
  // They are created alongside the column instead.
  // A bill's account named by the user — see `billAccounts` in schema.ts.
  `CREATE TABLE IF NOT EXISTS bill_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    account_key TEXT NOT NULL,
    account_number TEXT NOT NULL,
    biller TEXT,
    nickname TEXT,
    house_id TEXT REFERENCES houses(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS bill_accounts_key_idx ON bill_accounts(account_key)`,
  // Offers read from promotion SMS — see `offers` in schema.ts.
  `CREATE TABLE IF NOT EXISTS offers (
    id TEXT PRIMARY KEY NOT NULL,
    merchant TEXT,
    headline TEXT NOT NULL,
    discount TEXT,
    valid_from TEXT,
    valid_until TEXT,
    bank_id TEXT,
    code TEXT,
    raw TEXT NOT NULL,
    for_you INTEGER NOT NULL DEFAULT 0,
    saved_at INTEGER,
    dismissed_at INTEGER,
    received_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS offers_until_idx ON offers(valid_until)`,
  // Learned merchant -> line associations; see `merchantRules` in schema.ts.
  `CREATE TABLE IF NOT EXISTS merchant_rules (
    id TEXT PRIMARY KEY NOT NULL,
    pattern TEXT NOT NULL,
    subcategory_id TEXT REFERENCES subcategories(id) ON DELETE CASCADE,
    hint TEXT,
    source TEXT NOT NULL DEFAULT 'learned',
    hit_count INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS categories_card_idx ON categories(card_id)`,
  `CREATE INDEX IF NOT EXISTS subcategories_category_idx ON subcategories(category_id)`,
  `CREATE INDEX IF NOT EXISTS subcategory_states_period_idx ON subcategory_states(period)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS subcategory_states_lookup_idx
     ON subcategory_states(subcategory_id, period)`,
  /*
   * UNIQUE, not a plain index.
   *
   * `accountTransferRepo.setStatus` upserts with ON CONFLICT (card_id,
   * period), and SQLite rejects that clause outright unless a UNIQUE
   * constraint matches it — "ON CONFLICT clause does not match any PRIMARY KEY
   * or UNIQUE constraint". A plain index compiles and then fails at runtime on
   * the first write, which is exactly how this was found.
   */
  `CREATE UNIQUE INDEX IF NOT EXISTS account_transfers_lookup_idx
     ON account_transfers(card_id, period)`,
  // Bank-confirmed moves between the user's own accounts — see schema.ts.
  `
  CREATE TABLE IF NOT EXISTS account_moves (
    id TEXT PRIMARY KEY NOT NULL,
    from_card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
    to_card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    period TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    sent_minor INTEGER,
    date INTEGER NOT NULL,
    fingerprint TEXT,
    -- Which currency leg each end is ('foreign' or null) and the user's note.
    from_leg TEXT,
    to_leg TEXT,
    note TEXT,
    -- The bank's published rate when a currency conversion was recorded.
    standard_rate REAL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS account_moves_to_idx ON account_moves(to_card_id, period)`,
  // Bank-reported balances the account ledger is anchored to — see schema.ts.
  `
  CREATE TABLE IF NOT EXISTS balance_checkpoints (
    id TEXT PRIMARY KEY NOT NULL,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    balance_minor INTEGER NOT NULL,
    at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'sms',
    note TEXT,
    leg TEXT,
    amount_minor INTEGER,
    fingerprint TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS balance_checkpoints_card_idx ON balance_checkpoints(card_id, at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS balance_checkpoints_fingerprint_idx ON balance_checkpoints(fingerprint)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS account_moves_fingerprint_idx ON account_moves(fingerprint)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS category_states_lookup_idx
     ON category_states(category_id, period)`,
  `CREATE INDEX IF NOT EXISTS fundings_lookup_idx ON fundings(category_id, period)`,
  `CREATE INDEX IF NOT EXISTS transactions_sub_idx ON transactions(subcategory_id)`,
  `CREATE INDEX IF NOT EXISTS transactions_lookup_idx ON transactions(subcategory_id, period)`,
  // Not unique: a merchant can legitimately gain a second rule pointing at a
  // different line (a supermarket that is sometimes groceries, sometimes fuel).
  // `matchMerchant` picks between them by hit count.
  `CREATE INDEX IF NOT EXISTS merchant_rules_pattern_idx ON merchant_rules(pattern)`,
  // AI-taught message templates; see `smsTemplates` in schema.ts.
  `CREATE TABLE IF NOT EXISTS sms_templates (
    id TEXT PRIMARY KEY NOT NULL,
    skeleton TEXT NOT NULL,
    direction TEXT NOT NULL,
    kind TEXT NOT NULL,
    currency TEXT,
    origin TEXT NOT NULL DEFAULT 'ai',
    status TEXT NOT NULL DEFAULT 'provisional',
    hits INTEGER NOT NULL DEFAULT 0,
    misses INTEGER NOT NULL DEFAULT 0,
    shared_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS sms_templates_skeleton_idx ON sms_templates(skeleton)`,
  // The durable SMS review queue — see `smsInbox` in schema.ts.
  /*
   * Every message the intake has EVER seen, with what became of it.
   *
   * The review queue (`sms_inbox`) only holds what is still pending, and the
   * old diagnostics log kept ten entries in memory that vanished on restart —
   * so "why didn't yesterday's transaction appear?" had no answer anywhere.
   * This is the durable history that answers it.
   *
   * Holds full message text, which is exactly why the database must stay out
   * of the file-shared folder (see DATABASE_DIRECTORY) and why the log is
   * excluded from backups.
   */
  `CREATE TABLE IF NOT EXISTS sms_log (
    id TEXT PRIMARY KEY NOT NULL,
    raw TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    outcome TEXT NOT NULL,
    reason TEXT,
    source TEXT NOT NULL DEFAULT 'file',
    amount_minor INTEGER,
    merchant TEXT,
    kind TEXT,
    occurred_on TEXT,
    seen_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  )`,
  // Unique: `record()` upserts on this, so a re-delivered message updates its
  // row instead of filling the log with copies of the same alert.
  `CREATE UNIQUE INDEX IF NOT EXISTS sms_log_fingerprint_idx ON sms_log(fingerprint)`,
  `CREATE INDEX IF NOT EXISTS sms_log_seen_idx ON sms_log(seen_at DESC)`,
  `CREATE INDEX IF NOT EXISTS sms_log_outcome_idx ON sms_log(outcome, seen_at DESC)`,
  `CREATE TABLE IF NOT EXISTS sms_inbox (
    id TEXT PRIMARY KEY NOT NULL,
    raw TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    direction TEXT,
    kind TEXT,
    amount_minor INTEGER,
    currency TEXT,
    merchant TEXT,
    account TEXT,
    occurred_on TEXT,
    occurred_at TEXT,
    sender TEXT,
    received_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    resolved_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // Unique: this is what makes the drain idempotent, so a retry after a crash
  // (or a Shortcut that appends the same alert twice) cannot double-queue.
  `CREATE UNIQUE INDEX IF NOT EXISTS sms_inbox_fingerprint_idx ON sms_inbox(fingerprint)`,
  `CREATE INDEX IF NOT EXISTS sms_inbox_status_idx ON sms_inbox(status, received_at)`,
  // Meter readings off utility statements — see `meterReadings` in schema.ts.
  // A whole new table, so its index is safe here: both are created in the same
  // pass, unlike an index over a column `ensureAdditiveColumns` has yet to add.
  `CREATE TABLE IF NOT EXISTS meter_readings (
    id TEXT PRIMARY KEY NOT NULL,
    account_number TEXT NOT NULL,
    biller TEXT NOT NULL,
    period TEXT NOT NULL,
    reading_date TEXT,
    units INTEGER,
    reading_current INTEGER,
    reading_previous INTEGER,
    total_due_minor INTEGER,
    monthly_bill_minor INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  // Unique on (account, period): a re-delivered statement updates its row
  // rather than drawing the same month on the chart twice.
  `CREATE UNIQUE INDEX IF NOT EXISTS meter_readings_account_period_idx
     ON meter_readings(account_number, period)`,
  // Bills the biller says are owed — see `billNotices` in schema.ts.
  `CREATE TABLE IF NOT EXISTS bill_notices (
    id TEXT PRIMARY KEY NOT NULL,
    biller TEXT NOT NULL,
    account_number TEXT,
    amount_minor INTEGER NOT NULL,
    currency TEXT,
    due_on TEXT,
    period TEXT,
    subcategory_id TEXT,
    source TEXT NOT NULL DEFAULT 'sms',
    noticed_at INTEGER NOT NULL,
    dismissed_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  // A thing that gets used up and replaced. Generic on purpose: the gap between
  // replacements is the same measurement whatever the item is.
  `CREATE TABLE IF NOT EXISTS tracked_items (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    unit_label TEXT,
    icon TEXT,
    expected_days INTEGER,
    archived INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS tracked_items_archived_idx
     ON tracked_items(archived, name)`,
  // price_minor is nullable: a refill with no price still measures a duration,
  // and that measurement is the point of the add-on.
  `CREATE TABLE IF NOT EXISTS refills (
    id TEXT PRIMARY KEY NOT NULL,
    item_id TEXT NOT NULL REFERENCES tracked_items(id) ON DELETE CASCADE,
    filled_on INTEGER NOT NULL,
    price_minor INTEGER,
    transaction_id TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS refills_item_idx ON refills(item_id, filled_on)`,
  // Documents add-on. parent_id / folder_id are plain columns, not foreign keys:
  // deletes are tombstones, and sync may write a child before its parent.
  `CREATE TABLE IF NOT EXISTS doc_folders (
    id TEXT PRIMARY KEY NOT NULL,
    parent_id TEXT,
    name TEXT NOT NULL,
    color TEXT,
    icon TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS doc_folders_parent_idx ON doc_folders(parent_id, name)`,
  `CREATE TABLE IF NOT EXISTS doc_files (
    id TEXT PRIMARY KEY NOT NULL,
    folder_id TEXT,
    title TEXT NOT NULL,
    description TEXT,
    tags TEXT,
    image_uri TEXT,
    file_name TEXT,
    mime_type TEXT,
    size_bytes INTEGER,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS doc_files_folder_idx ON doc_files(folder_id, created_at)`,
  // Links add-on. board_id is a plain column, not a foreign key, for the same
  // reason as doc_files.folder_id: tombstone deletes and out-of-order sync.
  `CREATE TABLE IF NOT EXISTS link_boards (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'general',
    color TEXT,
    icon TEXT,
    place TEXT,
    starts_on TEXT,
    ends_on TEXT,
    note TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    parent_id TEXT,
    ai_on INTEGER NOT NULL DEFAULT 0,
    ai_plan TEXT,
    ai_plan_at INTEGER,
    ai_plan_basis TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS link_boards_kind_idx ON link_boards(kind)`,
  `CREATE TABLE IF NOT EXISTS saved_links (
    id TEXT PRIMARY KEY NOT NULL,
    board_id TEXT,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    platform TEXT NOT NULL DEFAULT 'web',
    site_name TEXT,
    author TEXT,
    image_url TEXT,
    note TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    price_minor INTEGER,
    currency TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    tags TEXT,
    preview_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS saved_links_board_idx ON saved_links(board_id, created_at)`,
  // Trip planner add-on. collection_ids names link_boards rows; not a foreign
  // key, for the same tombstone/sync reasons as the links tables.
  `CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    place TEXT,
    starts_on TEXT,
    ends_on TEXT,
    travellers INTEGER NOT NULL DEFAULT 1,
    party TEXT,
    occasion TEXT,
    pace TEXT,
    budget TEXT,
    interests TEXT,
    collection_ids TEXT,
    note TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    ai_plan TEXT,
    ai_plan_at INTEGER,
    ai_plan_basis TEXT,
    checklist_done TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS trips_starts_idx ON trips(starts_on)`,
  // Cycle add-on. profile_id is not a foreign key, like every add-on table.
  `CREATE TABLE IF NOT EXISTS cycle_profiles (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT,
    relation TEXT NOT NULL DEFAULT 'partner',
    goal TEXT NOT NULL DEFAULT 'track',
    cycle_length INTEGER NOT NULL DEFAULT 28,
    period_length INTEGER NOT NULL DEFAULT 5,
    notify INTEGER NOT NULL DEFAULT 0,
    notify_discreet INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS cycle_periods (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL,
    starts_on TEXT NOT NULL,
    ends_on TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS cycle_periods_profile_idx ON cycle_periods(profile_id, starts_on)`,
  `CREATE TABLE IF NOT EXISTS cycle_logs (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL,
    day TEXT NOT NULL,
    lh TEXT,
    mucus TEXT,
    intimacy TEXT,
    symptoms TEXT,
    note TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS cycle_logs_profile_idx ON cycle_logs(profile_id, day)`,
  // Reminders add-on. reminder_id is not a foreign key, like every add-on table.
  `CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    notes TEXT,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER,
    repeat TEXT NOT NULL DEFAULT 'none',
    repeat_days TEXT,
    every_min INTEGER,
    repeat_until INTEGER,
    alert TEXT NOT NULL DEFAULT 'nag',
    nag_every_min INTEGER NOT NULL DEFAULT 5,
    nag_count INTEGER NOT NULL DEFAULT 6,
    lead_mins TEXT,
    snooze_min INTEGER NOT NULL DEFAULT 10,
    acked_through INTEGER,
    snoozed_until INTEGER,
    done_at INTEGER,
    active_from INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS reminder_events (
    id TEXT PRIMARY KEY NOT NULL,
    reminder_id TEXT NOT NULL,
    occurrence_at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'app',
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    deleted_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS reminder_events_reminder_idx ON reminder_events(reminder_id, at)`,
];

/**
 * Only 3 of the previously-flat categories fan out into a shared parent when
 * migrating to the category/subcategory hierarchy — every other seeded item
 * stays a 1:1 wrapper (see step 5 in `migrateV2ToV3`). Matches are scoped by
 * name *and* original group name so a same-named item elsewhere is untouched.
 */
const V3_REGROUPINGS: {
  id: string;
  name: string;
  icon: string;
  groupName: string;
  memberNames: string[];
}[] = [
  {
    id: 'cat_housing',
    name: 'Housing',
    icon: 'home-outline',
    groupName: 'Home Expenses',
    memberNames: ['Weligama Home', 'Kelaniya Home', 'Rent'],
  },
  {
    id: 'cat_utilities',
    name: 'Utilities',
    icon: 'flash-outline',
    groupName: 'Home Expenses',
    memberNames: ['Electricity', 'Water'],
  },
  {
    id: 'cat_running_costs',
    name: 'Running Costs',
    icon: 'construct-outline',
    groupName: 'Vehicle Plan',
    memberNames: ['Insurance', 'Vehicle Fuel', 'Service'],
  },
];

/**
 * v2's `categories` table was the leaf/budget line; v3 splits that into a
 * label (`categories`) above a real leaf (`subcategories`). This preserves
 * every row's id (so `category_states` history keeps resolving to the right
 * line) by renaming the old tables aside, rebuilding the new shapes, copying
 * data across with a deterministic 1:1 wrapper category per old row, then
 * reparenting the handful of items that actually share a parent in the real
 * plan. Safe create-new-table + copy + drop, since SQLite's ALTER TABLE
 * cannot add a NOT NULL FK column to an existing table with data in it.
 */
function migrateV2ToV3(): void {
  const hasCategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='categories'`,
  );
  if (!hasCategories) return;

  const categoryCount = (
    expoDb.getFirstSync(`SELECT COUNT(*) as count FROM categories`) as { count: number } | null
  )?.count ?? 0;
  if (categoryCount === 0) return;

  expoDb.execSync('PRAGMA foreign_keys = OFF;');
  expoDb.execSync('BEGIN IMMEDIATE;');

  try {
    expoDb.execSync('ALTER TABLE categories RENAME TO subcategories_old;');
    expoDb.execSync('ALTER TABLE category_states RENAME TO subcategory_states_old;');

    // New label-only `categories` shape.
    expoDb.execSync(`CREATE TABLE categories (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      icon TEXT NOT NULL DEFAULT 'pricetag-outline',
      color TEXT NOT NULL DEFAULT '#6366F1',
      card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      archived_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
    );`);

    // New leaf `subcategories` shape.
    expoDb.execSync(`CREATE TABLE subcategories (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'expense',
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      color TEXT NOT NULL DEFAULT '#6366F1',
      icon TEXT NOT NULL DEFAULT 'pricetag-outline',
      planned_minor INTEGER NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL DEFAULT 'monthly',
      due_day INTEGER,
      card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
      loan_id TEXT REFERENCES loans(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      archived_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
    );`);

    // Every old category row gets a deterministic 1:1 wrapper category.
    expoDb.execSync(`
      INSERT INTO categories (id, name, group_id, icon, color, card_id, sort_order, archived_at, created_at, updated_at)
      SELECT 'cat_' || id, name, group_id, icon, color, NULL, sort_order, archived_at, created_at, updated_at
      FROM subcategories_old;
    `);

    // Copy every old row into the new leaf table, preserving its id.
    expoDb.execSync(`
      INSERT INTO subcategories (id, name, type, category_id, color, icon, planned_minor, frequency, due_day, card_id, loan_id, sort_order, archived_at, created_at, updated_at)
      SELECT id, name, type, 'cat_' || id, color, icon, planned_minor, 'monthly', NULL, NULL, loan_id, sort_order, archived_at, created_at, updated_at
      FROM subcategories_old;
    `);

    // Pure column rename — subcategory ids are unchanged from the step above.
    expoDb.execSync(`CREATE TABLE subcategory_states (
      id TEXT PRIMARY KEY NOT NULL,
      subcategory_id TEXT NOT NULL REFERENCES subcategories(id) ON DELETE CASCADE,
      period TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      actual_minor INTEGER,
      transferred_at INTEGER,
      completed_at INTEGER,
      note TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
    );`);
    expoDb.execSync(`
      INSERT INTO subcategory_states (id, subcategory_id, period, status, actual_minor, transferred_at, completed_at, note, created_at, updated_at)
      SELECT id, category_id, period, status, actual_minor, transferred_at, completed_at, note, created_at, updated_at
      FROM subcategory_states_old;
    `);

    // Reparent the handful of items that actually share a category in the real plan.
    for (const group of V3_REGROUPINGS) {
      const namesList = group.memberNames.map((n) => `'${n.replace(/'/g, "''")}'`).join(', ');

      expoDb.execSync(`
        INSERT INTO categories (id, name, group_id, icon, color, card_id, sort_order, archived_at, created_at, updated_at)
        VALUES (
          '${group.id}', '${group.name.replace(/'/g, "''")}',
          (SELECT id FROM groups WHERE name = '${group.groupName.replace(/'/g, "''")}'),
          '${group.icon}', '#6366F1', NULL, 0, NULL,
          (unixepoch() * 1000), (unixepoch() * 1000)
        );
      `);

      const caseClauses = group.memberNames
        .map((n, i) => `WHEN '${n.replace(/'/g, "''")}' THEN ${i}`)
        .join(' ');

      expoDb.execSync(`
        UPDATE subcategories SET
          category_id = '${group.id}',
          sort_order = (SELECT CASE name ${caseClauses} END FROM subcategories_old WHERE subcategories_old.id = subcategories.id)
        WHERE id IN (
          SELECT id FROM subcategories_old
          WHERE name IN (${namesList})
            AND group_id = (SELECT id FROM groups WHERE name = '${group.groupName.replace(/'/g, "''")}')
        );
      `);

      expoDb.execSync(`
        DELETE FROM categories WHERE id IN (
          SELECT 'cat_' || id FROM subcategories_old
          WHERE name IN (${namesList})
            AND group_id = (SELECT id FROM groups WHERE name = '${group.groupName.replace(/'/g, "''")}')
        );
      `);
    }

    expoDb.execSync('DROP TABLE subcategories_old;');
    expoDb.execSync('DROP TABLE subcategory_states_old;');

    expoDb.execSync('COMMIT;');
  } catch (error) {
    expoDb.execSync('ROLLBACK;');
    throw error;
  } finally {
    expoDb.execSync('PRAGMA foreign_keys = ON;');
  }
}

/** Small deterministic id generator for rows created during migration, before `createId()` is reachable here. */
function migrationId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * v3 had a Group -> Category -> Subcategory hierarchy, where a group owned
 * the funding card/due day shared by one or more categories. v4 removes the
 * group level entirely: category absorbs the card/due-day fields directly,
 * becoming the funded unit itself. Preserves every category's id (so
 * `subcategories.category_id` never needs rewriting) by renaming the old
 * tables aside, rebuilding the new shapes, and copying data across.
 *
 * The one genuinely computed step is `fundings`: it used to be keyed by
 * group, so a group with more than one category shared a single funding
 * pool. Splitting that pool onto N independent categories requires dividing
 * each historical funding amount proportionally by each category's share of
 * the group's total planned amount — done in JS below since it needs
 * per-row rounding with an exact-sum guarantee that plain SQL can't express
 * cleanly. In practice every real category has exactly one child, so this
 * path is a safety net, not the common case, but it must still be correct.
 */
function migrateV3ToV4(): void {
  const hasGroups = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='groups'`,
  );
  if (!hasGroups) return;

  expoDb.execSync('PRAGMA foreign_keys = OFF;');
  expoDb.execSync('BEGIN IMMEDIATE;');

  try {
    expoDb.execSync('ALTER TABLE groups RENAME TO groups_old;');
    expoDb.execSync('ALTER TABLE categories RENAME TO categories_old;');
    expoDb.execSync('ALTER TABLE fundings RENAME TO fundings_old;');

    // New top-level `categories` shape — absorbs the group's card/due-day/color/icon.
    expoDb.execSync(`CREATE TABLE categories (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
      color TEXT NOT NULL DEFAULT '#6366F1',
      icon TEXT NOT NULL DEFAULT 'albums-outline',
      due_day INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      archived_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
    );`);

    expoDb.execSync(`CREATE TABLE fundings (
      id TEXT PRIMARY KEY NOT NULL,
      category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
      period TEXT NOT NULL,
      amount_minor INTEGER NOT NULL,
      date INTEGER NOT NULL,
      note TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    -- Tombstone for sync; NULL means live. See the timestamps helper in schema.ts.
    deleted_at INTEGER
    );`);

    // Every old category keeps its id; it inherits its parent group's
    // card/due-day/color/icon, which every sibling category shared before.
    expoDb.execSync(`
      INSERT INTO categories (id, name, card_id, color, icon, due_day, sort_order, archived_at, created_at, updated_at)
      SELECT c.id, c.name, g.card_id, g.color, g.icon, g.due_day, c.sort_order, c.archived_at, c.created_at, c.updated_at
      FROM categories_old c JOIN groups_old g ON g.id = c.group_id;
    `);

    // Groups with exactly one category: a direct, unambiguous copy.
    expoDb.execSync(`
      INSERT INTO fundings (id, category_id, card_id, period, amount_minor, date, note, created_at, updated_at)
      SELECT f.id, c.id, f.card_id, f.period, f.amount_minor, f.date, f.note, f.created_at, f.updated_at
      FROM fundings_old f
      JOIN groups_old g ON g.id = f.group_id
      JOIN categories_old c ON c.group_id = g.id
      WHERE (SELECT COUNT(*) FROM categories_old c2 WHERE c2.group_id = g.id) = 1;
    `);

    // Groups with more than one category: split each historical funding
    // amount proportionally by each category's share of planned spend.
    const multiCategoryGroups = expoDb.getAllSync(
      `SELECT group_id AS groupId, COUNT(*) AS count
       FROM categories_old GROUP BY group_id HAVING COUNT(*) > 1`,
    ) as { groupId: string; count: number }[];

    for (const { groupId } of multiCategoryGroups) {
      const groupCategories = expoDb.getAllSync(
        `SELECT id FROM categories_old WHERE group_id = '${groupId.replace(/'/g, "''")}' ORDER BY sort_order, id`,
      ) as { id: string }[];

      const shares = groupCategories.map(({ id }) => {
        const row = expoDb.getFirstSync(
          `SELECT COALESCE(SUM(planned_minor), 0) AS total FROM subcategories WHERE category_id = '${id.replace(/'/g, "''")}' AND archived_at IS NULL`,
        ) as { total: number } | null;
        return row?.total ?? 0;
      });

      const groupTotal = shares.reduce((sum, share) => sum + share, 0);
      const fractions =
        groupTotal > 0
          ? shares.map((share) => share / groupTotal)
          : groupCategories.map(() => 1 / groupCategories.length);

      const groupFundings = expoDb.getAllSync(
        `SELECT * FROM fundings_old WHERE group_id = '${groupId.replace(/'/g, "''")}'`,
      ) as {
        id: string;
        card_id: string | null;
        period: string;
        amount_minor: number;
        date: number;
        note: string | null;
        created_at: number;
        updated_at: number;
      }[];

      for (const funding of groupFundings) {
        let remaining = funding.amount_minor;
        groupCategories.forEach((category, index) => {
          const isLast = index === groupCategories.length - 1;
          const amount = isLast ? remaining : Math.round(funding.amount_minor * fractions[index]);
          remaining -= amount;

          const newId = migrationId('fund');
          const noteValue = funding.note ? `'${funding.note.replace(/'/g, "''")}'` : 'NULL';
          expoDb.execSync(`
            INSERT INTO fundings (id, category_id, card_id, period, amount_minor, date, note, created_at, updated_at)
            VALUES (
              '${newId}', '${category.id}',
              ${funding.card_id ? `'${funding.card_id}'` : 'NULL'},
              '${funding.period}', ${amount}, ${funding.date}, ${noteValue},
              ${funding.created_at}, ${funding.updated_at}
            );
          `);
        });
      }
    }

    expoDb.execSync('DROP TABLE categories_old;');
    expoDb.execSync('DROP TABLE fundings_old;');
    expoDb.execSync('DROP TABLE groups_old;');

    expoDb.execSync('COMMIT;');
  } catch (error) {
    expoDb.execSync('ROLLBACK;');
    throw error;
  } finally {
    expoDb.execSync('PRAGMA foreign_keys = ON;');
  }
}

/**
 * `CREATE TABLE IF NOT EXISTS` never adds columns to a table that already
 * exists — so a table that predates a column addition (e.g. `cards` gaining
 * `bank_name`/`last4` in v3) is silently stuck on its old shape forever,
 * even after `user_version` is bumped, since the migration gate only fires
 * once. This runs unconditionally on every launch and is a no-op once the
 * column is present, so it both completes the v2->v3 upgrade and self-heals
 * any device that already got bumped to v3 without picking up the column
 * (as happened here: `cards` DDL was missed from the original migration).
 */
/** Returns whether the column was actually added, so a caller can backfill it. */
function ensureColumn(table: string, column: string, ddl: string): boolean {
  const columns = expoDb.getAllSync(`PRAGMA table_info(${table})`) as { name: string }[];
  if (columns.some((c) => c.name === column)) return false;
  expoDb.execSync(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
  return true;
}

function ensureAdditiveColumns(): void {
  /*
   * The currency of a foreign income ("EUR", "AED"). Null on every existing
   * row means USD — the only foreign currency the income form offered before.
   */
  if (expoDb.getFirstSync(`SELECT name FROM sqlite_master WHERE type='table' AND name='incomes'`)) {
    ensureColumn('incomes', 'foreign_currency', 'foreign_currency TEXT');
  }
  // Who sent a queued SMS (bank short code or 'person') — see smsSender.ts.
  if (expoDb.getFirstSync(`SELECT name FROM sqlite_master WHERE type='table' AND name='sms_inbox'`)) {
    ensureColumn('sms_inbox', 'sender', 'sender TEXT');
  }
  const hasCards = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='cards'`,
  );
  if (hasCards) {
    ensureColumn('cards', 'bank_name', 'bank_name TEXT');
    // Who the account is held in — see `cards.holderName`.
    ensureColumn('cards', 'holder_name', 'holder_name TEXT');
    ensureColumn('cards', 'last4', 'last4 TEXT');
    ensureColumn('cards', 'bank_id', 'bank_id TEXT');
    ensureColumn('cards', 'is_card', 'is_card INTEGER NOT NULL DEFAULT 0');
    ensureColumn('cards', 'card_number', 'card_number TEXT');
    ensureColumn('cards', 'cvv', 'cvv TEXT');
    ensureColumn('cards', 'expiry', 'expiry TEXT');
    ensureColumn('cards', 'account_number', 'account_number TEXT');
    ensureColumn('cards', 'branch', 'branch TEXT');
    ensureColumn('cards', 'bank_code', 'bank_code TEXT');
    // The user's own name for the account — see `cards` in schema.ts.
    ensureColumn('cards', 'nickname', 'nickname TEXT');
    /*
     * What the account holds — see `cards` in schema.ts.
     *
     * Nullable with no default on purpose: null reads as "the home currency"
     * and every existing row means exactly that. Stamping a literal 'LKR' here
     * would make old rows assert a currency the user could later change.
     */
    ensureColumn('cards', 'currency', 'currency TEXT');
    /*
     * The FOREIGN leg of a dual-currency account — see `cards` in schema.ts.
     *
     * All three nullable: a single-currency account leaves them empty, which is
     * every row that existed before this. They exist for SMS matching, so a
     * conversion between the user's own two numbers can be recognised as an
     * internal move rather than counted as a spend.
     */
    ensureColumn('cards', 'foreign_account_number', 'foreign_account_number TEXT');
    ensureColumn('cards', 'foreign_currency', 'foreign_currency TEXT');
    ensureColumn('cards', 'foreign_last4', 'foreign_last4 TEXT');
  }

  /*
   * `relation_label` — the user's own word when the relation is "other".
   *
   * Only matters for a device that installed the health add-on from a build
   * where `relation` was still free text; the column is in the DDL above for
   * everyone else. Harmless either way, which is the point of this pass.
   */
  const hasHealthPeople = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='health_people'`,
  );
  if (hasHealthPeople) {
    ensureColumn('health_people', 'relation_label', 'relation_label TEXT');
    // Body measures — see `healthPeople.heightCm` in schema.ts.
    ensureColumn('health_people', 'sex', 'sex TEXT');
    ensureColumn('health_people', 'height_cm', 'height_cm REAL');
    ensureColumn('health_people', 'waist_cm', 'waist_cm REAL');
    ensureColumn('health_people', 'length_unit', 'length_unit TEXT');
  }

  // Search tags on a report — see `healthDocuments.tags` in schema.ts.
  const hasHealthDocuments = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='health_documents'`,
  );
  if (hasHealthDocuments) {
    ensureColumn('health_documents', 'tags', 'tags TEXT');
  }

  // Links add-on: the per-board AI planner — see `linkBoards.aiOn` in schema.ts.
  const hasLinkBoards = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='link_boards'`,
  );
  const hasTrips = expoDb.getFirstSync(`SELECT name FROM sqlite_master WHERE type='table' AND name='trips'`);
  if (hasTrips) {
    ensureColumn('trips', 'party', 'party TEXT');
    ensureColumn('trips', 'occasion', 'occasion TEXT');
  }
  // Collections: search tags on a saved link — see `savedLinks.tags` in schema.ts.
  const hasSavedLinks = expoDb.getFirstSync(`SELECT name FROM sqlite_master WHERE type='table' AND name='saved_links'`);
  if (hasSavedLinks) ensureColumn('saved_links', 'tags', 'tags TEXT');
  if (hasLinkBoards) {
    ensureColumn('link_boards', 'ai_on', 'ai_on INTEGER NOT NULL DEFAULT 0');
    ensureColumn('link_boards', 'ai_plan', 'ai_plan TEXT');
    ensureColumn('link_boards', 'ai_plan_at', 'ai_plan_at INTEGER');
    ensureColumn('link_boards', 'ai_plan_basis', 'ai_plan_basis TEXT');
    // Sub-collections — see `linkBoards.parentId` in schema.ts.
    ensureColumn('link_boards', 'parent_id', 'parent_id TEXT');
  }

  const hasLoans = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='loans'`,
  );
  if (hasLoans) {
    ensureColumn('loans', 'bank_id', 'bank_id TEXT');
    ensureColumn('loans', 'paid_installments', 'paid_installments INTEGER NOT NULL DEFAULT 0');
    /*
     * Reducing-balance vs flat interest — see `loans` in schema.ts.
     *
     * Defaults to 'emi', which is what every pre-existing row was computed as,
     * so an upgraded device's loans keep the exact figures they had.
     */
    ensureColumn('loans', 'interest_method', "interest_method TEXT NOT NULL DEFAULT 'emi'");
  }

  const hasCategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='categories'`,
  );
  if (hasCategories) {
    ensureColumn(
      'categories',
      'default_frequency',
      "default_frequency TEXT NOT NULL DEFAULT 'monthly'",
    );
    // Tracked, not budgeted — see `categories.trackOnly` in schema.ts.
    ensureColumn('categories', 'track_only', 'track_only INTEGER');
  }

  const hasSubcategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='subcategories'`,
  );
  if (hasSubcategories) {
    // Saving-plan fields — see `subcategories` in schema.ts.
    ensureColumn('subcategories', 'plan_target_minor', 'plan_target_minor INTEGER');
    ensureColumn('subcategories', 'plan_due_date', 'plan_due_date INTEGER');
    ensureColumn('subcategories', 'plan_start_date', 'plan_start_date INTEGER');
    ensureColumn(
      'subcategories',
      'plan_remind_days_before',
      'plan_remind_days_before INTEGER NOT NULL DEFAULT 14',
    );
    // Which month a one-time cost belongs to — see `subcategories` in schema.ts.
    ensureColumn('subcategories', 'once_in_period', 'once_in_period TEXT');
    // The credit card a line pays off — see `subcategories` in schema.ts.
    ensureColumn('subcategories', 'pays_card_id', 'pays_card_id TEXT');
    // A line set in another currency ("Salary, USD 2,500") — see schema.ts.
    ensureColumn('subcategories', 'foreign_amount_minor', 'foreign_amount_minor INTEGER');
    ensureColumn('subcategories', 'foreign_currency', 'foreign_currency TEXT');

    // Per-property attribution — see `houses` in schema.ts.
    ensureColumn('subcategories', 'house_scoped', 'house_scoped INTEGER NOT NULL DEFAULT 0');
    ensureColumn('subcategories', 'house_id', 'house_id TEXT REFERENCES houses(id)');
    // An income that funds next month (salary on the 25th) — see schema.ts.
    ensureColumn('subcategories', 'funds_next_month', 'funds_next_month INTEGER');
  }

  /*
   * `house_id` on the two tables that record an actual payment, plus the
   * indexes that make per-house totals cheap.
   *
   * The index creation sits HERE rather than in the DDL list because on an
   * upgraded device the column does not exist until the line above runs, and
   * `CREATE INDEX` on a missing column is a hard error — it would break launch
   * for every existing install while working perfectly on a fresh one.
   */
  const hasTransactions = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'`,
  );
  if (hasTransactions) {
    ensureColumn('transactions', 'house_id', 'house_id TEXT REFERENCES houses(id)');
    // The account this payment actually left — see `transactions` in schema.ts.
    ensureColumn(
      'transactions',
      'card_id',
      'card_id TEXT REFERENCES cards(id) ON DELETE SET NULL',
    );
    // Which leg of a dual-currency card it moved on — see `transactions`.
    ensureColumn('transactions', 'card_leg', 'card_leg TEXT');
    // What the bank moved in its own currency — see `transactions` in schema.ts.
    ensureColumn('transactions', 'foreign_amount_minor', 'foreign_amount_minor INTEGER');
    ensureColumn('transactions', 'foreign_currency', 'foreign_currency TEXT');
    // A fuel payment's vehicle, and "not a fill-up" — see `transactions`.
    ensureColumn('transactions', 'vehicle_id', 'vehicle_id TEXT');
    ensureColumn('transactions', 'fuel_skipped', 'fuel_skipped INTEGER');
    // An early/late payment's month, awaiting the user — see `transactions`.
    ensureColumn('transactions', 'month_check', 'month_check TEXT');
    expoDb.execSync(
      `CREATE INDEX IF NOT EXISTS transactions_house_idx ON transactions(house_id, period)`,
    );
  }

  const hasVehicles = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='vehicles'`,
  );
  if (hasVehicles) {
    ensureColumn('vehicles', 'image_uri', 'image_uri TEXT');
    // Maintenance schedule baseline — see `vehicles.condition`.
    ensureColumn('vehicles', 'condition', 'condition TEXT');
    ensureColumn('vehicles', 'acquired_odometer', 'acquired_odometer REAL');
    ensureColumn('vehicles', 'acquired_at', 'acquired_at INTEGER');
    // The exact model, for the owner's-manual lookup.
    ensureColumn('vehicles', 'make', 'make TEXT');
    ensureColumn('vehicles', 'model', 'model TEXT');
    ensureColumn('vehicles', 'year', 'year INTEGER');
    ensureColumn('vehicles', 'engine', 'engine TEXT');
    ensureColumn('vehicles', 'transmission', 'transmission TEXT');
    // The vehicle's own service interval — see `vehicles.serviceIntervalKm`.
    ensureColumn('vehicles', 'service_interval_km', 'service_interval_km REAL');
    ensureColumn('vehicles', 'service_interval_months', 'service_interval_months INTEGER');
  }

  const hasMaintenanceMarks = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='maintenance_marks'`,
  );
  const hasServices = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='vehicle_services'`,
  );
  if (hasServices) {
    // The invoice photo and the per-line schedule mapping — see schema.ts.
    ensureColumn('vehicle_services', 'image_uri', 'image_uri TEXT');
    ensureColumn('service_items', 'item_key', 'item_key TEXT');
    ensureColumn('vehicle_services', 'coverage_confirmed', 'coverage_confirmed INTEGER NOT NULL DEFAULT 0');
  }

  const hasOverrides = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='maintenance_overrides'`,
  );
  if (hasOverrides) {
    // A dev build briefly created this table with a column named "group" (an
    // SQL keyword) before it became item_group; that table needs the column.
    ensureColumn('maintenance_overrides', 'item_group', 'item_group TEXT');
  }

  if (hasMaintenanceMarks) {
    // The part that was fitted — see `maintenanceMarks.brand`.
    ensureColumn('maintenance_marks', 'brand', 'brand TEXT');
    ensureColumn('maintenance_marks', 'spec', 'spec TEXT');
  }

  const hasFuelEntries = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='fuel_entries'`,
  );
  if (hasFuelEntries) {
    ensureColumn('fuel_entries', 'image_uri', 'image_uri TEXT');
    // How full "full" was — see `fuelEntries` in schema.ts.
    ensureColumn('fuel_entries', 'topped_up', 'topped_up INTEGER');
    ensureColumn('fuel_entries', 'top_up_litres', 'top_up_litres REAL');
    ensureColumn('fuel_entries', 'odometer_reset', 'odometer_reset INTEGER');
  }

  const hasSubcategoryStates = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='subcategory_states'`,
  );
  if (hasSubcategoryStates) {
    ensureColumn('subcategory_states', 'image_uri', 'image_uri TEXT');
    // What a tick cost, frozen at the time — see `subcategoryStates` in schema.ts.
    ensureColumn('subcategory_states', 'paid_amount_minor', 'paid_amount_minor INTEGER');
    // Which house this month's payment was for — see `houses` in schema.ts.
    ensureColumn('subcategory_states', 'house_id', 'house_id TEXT REFERENCES houses(id)');
    // The account a past payment came from — see `subcategoryStates.cardId`.
    ensureColumn('subcategory_states', 'card_id', 'card_id TEXT');
    expoDb.execSync(
      `CREATE INDEX IF NOT EXISTS subcategory_states_house_idx ON subcategory_states(house_id, period)`,
    );
  }

  const hasAccountTransfers = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='account_transfers'`,
  );
  // The amount a tick moved — see `accountTransfers` in schema.ts.
  if (hasAccountTransfers) ensureColumn('account_transfers', 'amount_minor', 'amount_minor INTEGER');
  if (hasAccountTransfers) ensureColumn('account_transfers', 'from_card_id', 'from_card_id TEXT');

  const hasAccountMoves = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='account_moves'`,
  );
  // Currency legs and a note on a move — see `accountMoves` in schema.ts.
  if (hasAccountMoves) {
    ensureColumn('account_moves', 'from_leg', 'from_leg TEXT');
    ensureColumn('account_moves', 'to_leg', 'to_leg TEXT');
    ensureColumn('account_moves', 'note', 'note TEXT');
    ensureColumn('account_moves', 'standard_rate', 'standard_rate REAL');
  }

  const hasBuddyLoans = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='buddy_loans'`,
  );
  if (hasBuddyLoans) {
    ensureColumn('buddy_loans', 'card_id', 'card_id TEXT REFERENCES cards(id) ON DELETE SET NULL');
    ensureColumn('buddy_loans', 'card_leg', 'card_leg TEXT');
    ensureColumn('buddy_loans', 'account_amount_minor', 'account_amount_minor INTEGER');
  }

  const hasBuddyRepayments = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='buddy_repayments'`,
  );
  if (hasBuddyRepayments) {
    ensureColumn('buddy_repayments', 'card_id', 'card_id TEXT REFERENCES cards(id) ON DELETE SET NULL');
    ensureColumn('buddy_repayments', 'card_leg', 'card_leg TEXT');
    ensureColumn('buddy_repayments', 'account_amount_minor', 'account_amount_minor INTEGER');
  }

  const hasCheckpoints = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='balance_checkpoints'`,
  );
  // The message a checkpoint came from — see `balanceCheckpoints` in schema.ts.
  if (hasCheckpoints) {
    ensureColumn('balance_checkpoints', 'note', 'note TEXT');
    // Which currency leg the figure is for — see `balanceCheckpoints`.
    ensureColumn('balance_checkpoints', 'leg', 'leg TEXT');
    // The alert's signed amount, for ordering same-moment alerts — see schema.ts.
    ensureColumn('balance_checkpoints', 'amount_minor', 'amount_minor INTEGER');
  }

  ensureTombstoneColumns();
}

/**
 * Every synced table gains `deleted_at`.
 *
 * A sweep rather than a line per table, because the column is identical
 * everywhere and the list only grows: a new table that spreads `timestamps` in
 * schema.ts would otherwise ship without its tombstone column and fail on the
 * first delete, in a way no test on a fresh database would catch.
 *
 * `ensureColumn` is a no-op once the column exists, so this costs one
 * `PRAGMA table_info` per table on launch and nothing else.
 */
function ensureTombstoneColumns(): void {
  for (const table of SYNCED_TABLES) {
    const exists = expoDb.getFirstSync(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`,
    );
    if (!exists) continue;
    ensureColumn(table, 'deleted_at', 'deleted_at INTEGER');
  }
}

/**
 * The tables that take part in sync, and therefore need tombstones.
 *
 * Deliberately a literal list rather than a query over `sqlite_master`: a
 * scratch or cache table must NOT gain a tombstone column and start travelling
 * between devices just because it happens to exist.
 */
const SYNCED_TABLES = [
  'cards',
  'houses',
  'bill_accounts',
  'offers',
  'loans',
  'categories',
  'subcategories',
  'incomes',
  'transactions',
  'transaction_splits',
  'subcategory_states',
  'category_states',
  'fundings',
  'account_transfers',
  'account_moves',
  'balance_checkpoints',
  'merchant_rules',
  'sms_templates',
  'vehicles',
  'fuel_entries',
  'vehicle_services',
  'service_items',
  'maintenance_marks',
  'maintenance_overrides',
  'health_people',
  'health_visits',
  'health_medicines',
  'health_documents',
  'health_readings',
  'health_analyses',
  'health_lab_results',
  'buddy_loans',
  'buddy_repayments',
  'tracked_items',
  'refills',
  'doc_folders',
  'doc_files',
  'link_boards',
  'saved_links',
  'trips',
  'cycle_profiles',
  'cycle_periods',
  'cycle_logs',
  'reminders',
  'reminder_events',
  'meter_readings',
  'bill_notices',
  /*
   * `sms_inbox` is here for a different reason from the rest.
   *
   * It is NOT synced — a review queue is a per-device decision, and shipping
   * one phone's pending drafts to another would ask both people to dismiss the
   * same message. It needs the column anyway, because it spreads `timestamps`
   * in schema.ts, and Drizzle writes every column that helper declares. Leaving
   * it out meant every insert named a `deleted_at` the table did not have, so
   * SQLite rejected it — which silently broke ALL SMS intake until the error
   * was surfaced.
   *
   * The rule: any table spreading `timestamps` belongs in this list, whether or
   * not it syncs. `tombstoneColumns.test.ts` enforces that.
   */
  'sms_inbox',
] as const;

/**
 * Mirrors `groupColors` in src/theme/index.ts — duplicated as a plain literal
 * here rather than imported, since this DB layer must not pull in the UI
 * theme module. `color` is a decorative, auto-assigned field the user never
 * picks, so any row whose value isn't one of these current hues is a stale
 * artifact (e.g. from a pre-redesign palette, or inherited from a `groups`
 * row that predated this palette entirely — see `migrateV3ToV4`) and gets
 * reassigned round-robin, exactly like a freshly created row would.
 */
const CURRENT_PALETTE = [
  '#0F6FDE',
  '#0E9F6E',
  '#B7791F',
  '#0FA8A0',
  '#5B6472',
  '#2E6BB8',
  '#7C8A3D',
  '#0891B2',
];

function normalizeStaleColors(table: string): void {
  const rows = expoDb.getAllSync(
    `SELECT id, color FROM ${table} ORDER BY sort_order, id`,
  ) as { id: string; color: string }[];

  let index = 0;
  for (const row of rows) {
    if (CURRENT_PALETTE.includes(row.color)) {
      index += 1;
      continue;
    }
    const nextColor = CURRENT_PALETTE[index % CURRENT_PALETTE.length];
    expoDb.execSync(
      `UPDATE ${table} SET color = '${nextColor}' WHERE id = '${row.id.replace(/'/g, "''")}';`,
    );
    index += 1;
  }
}

/**
 * One-time-per-value repair, unconditional and idempotent like
 * `ensureAdditiveColumns` — rows already on the current palette are left
 * untouched, so this is a no-op on every launch after the first.
 */
function ensureCurrentColors(): void {
  const hasCategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='categories'`,
  );
  if (hasCategories) normalizeStaleColors('categories');
}

/**
 * Retire icons a catalog category has since moved off.
 *
 * The catalog is a TEMPLATE: `categories.icon` is copied into the row when the
 * category is created and never looked at again, so changing the catalog fixes
 * new boards and leaves every existing one on the old mark. The Debt category
 * carried `card-outline` — which is also its own Credit card line's icon, so
 * the group read as a second credit card — and no amount of catalog editing
 * moved a board that already existed.
 *
 * Only rewrites a row still holding the exact icon that was replaced, so a user
 * who deliberately picked something else keeps it, and the pass is a no-op on
 * every launch after the first.
 */
const RETIRED_CATEGORY_ICONS: { name: string; from: string; to: string }[] = [
  // Debt has worn three marks: `card-outline` (its own Credit card line's),
  // then `trending-down-outline`, now the banknote. Both earlier ones are
  // retired so a board lands on the current mark whichever it started from.
  // "Loans & credit" was the category's former name; match it too.
  { name: 'Debt', from: 'card-outline', to: 'cash-outline' },
  { name: 'Debt', from: 'trending-down-outline', to: 'cash-outline' },
  { name: 'Loans & credit', from: 'card-outline', to: 'cash-outline' },
  { name: 'Loans & credit', from: 'trending-down-outline', to: 'cash-outline' },
];

function ensureCurrentCategoryIcons(): void {
  const hasCategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='categories'`,
  );
  if (!hasCategories) return;

  for (const { name, from, to } of RETIRED_CATEGORY_ICONS) {
    expoDb.execSync(
      `UPDATE categories SET icon = '${to}' WHERE name = '${name.replace(/'/g, "''")}' AND icon = '${from}';`,
    );
  }

  /*
   * Loan LINES had the same problem, and worse: every one was created with the
   * category's own mark, so a lease, a mortgage and a personal loan were three
   * identical rows. Move them onto their kind's icon.
   *
   * Guarded on the retired icons only, so a line the user has since given its
   * own icon is left alone.
   */
  const hasLoans = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='loans'`,
  );
  if (!hasLoans) return;

  for (const [kind, icon] of Object.entries(schema.LOAN_LINE_ICON)) {
    expoDb.runSync(
      `UPDATE subcategories SET icon = ?, updated_at = unixepoch() * 1000
       WHERE icon IN ('trending-down-outline', 'card-outline', 'cash-outline')
         AND loan_id IN (SELECT id FROM loans WHERE kind = ?)`,
      [icon, kind],
    );
  }
}

/**
 * Move lines onto the cadence their catalog entry now declares.
 *
 * The catalog is a TEMPLATE: `subcategories.frequency` is copied in when the
 * line is created and never re-read, so reclassifying "Medicine" as ongoing
 * fixed new boards and left every existing one paying it like a dated bill.
 * The board then keeps a SINGLE actual for a line that really takes several
 * charges a month, so the second pharmacy visit overwrites the first.
 *
 * Matched by NAME, since a line does not record which catalog entry it came
 * from, and guarded on the frequency the catalog USED to declare — so a line
 * already moved to yearly or one-time is left alone.
 *
 * It does NOT spare rows the user has edited. A narrower guard was considered
 * and rejected: `updated_at` moves when a line is renamed or re-priced, which
 * says nothing about its cadence, so it would have skipped most of a real
 * board and left the fix half-applied. The cost is that someone who set one of
 * these to Monthly deliberately is reverted once — recoverable with one tap on
 * the picker, where a half-migrated board is confusing indefinitely.
 *
 * Idempotent: after the first pass no row matches `from` any more.
 */
const RECLASSIFIED_LINES: { name: string; from: string; to: string }[] = [
  // Every line moved to "Ongoing" after boards already existed.
  'Medicine',
  'Groceries (home food)',
  'Eating out & delivery',
  'Fuel',
  'Pet care',
  'Mobile / phone bill',
  'Internet / broadband',
  'Parking & tolls',
  'Bus / train / taxi',
  'Cash / pocket money',
  'Household items',
  'Clothing',
  'Personal care',
  'Doctor / channelling',
  'Repairs & maintenance',
  'Travel & trips',
  'Service & repairs',
  'Entertainment',
  'Gifts',
  'Donations / dana',
  'Hobbies',
  'Weddings & events',
  "Children's extras",
  'Gas',
  'Domestic help',
  'Garbage / municipal',
  'Gym / fitness',
  'Childcare',
].map((name) => ({ name, from: 'monthly', to: 'ongoing' }));

/**
 * Rename the stored `unplanned` cadence to `ongoing`.
 *
 * The value was only ever shown to the user as "Ongoing"; the column kept the
 * older word, so the code read `unplanned` while every screen said something
 * else. This closes that gap so there is one word for one concept.
 *
 * Runs BEFORE `ensureCurrentFrequencies`, which is a real dependency rather
 * than a preference: that pass now writes `ongoing`, and its guard matches on
 * the CURRENT value. Were this to run after, a row it had just written would
 * already be correct while every untouched legacy row stayed on the old word.
 *
 * A plain UPDATE, with no per-row guard: the two values mean the same thing, so
 * there is no user intent to preserve and nothing to lose by rewriting all of
 * them. Idempotent — after the first pass no row matches `unplanned` any more.
 */
function ensureOngoingFrequency(): void {
  const hasSubcategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='subcategories'`,
  );
  if (!hasSubcategories) return;

  expoDb.runSync(
    `UPDATE subcategories
        SET frequency = 'ongoing', updated_at = unixepoch() * 1000
      WHERE frequency = 'unplanned'`,
  );
}

function ensureCurrentFrequencies(): void {
  const hasSubcategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='subcategories'`,
  );
  if (!hasSubcategories) return;

  for (const { name, from, to } of RECLASSIFIED_LINES) {
    expoDb.runSync(
      `UPDATE subcategories
          SET frequency = ?, updated_at = unixepoch() * 1000
        WHERE name = ? AND frequency = ?`,
      [to, name, from],
    );
  }
}

/**
 * Move an ONGOING line's month-level slips onto entries.
 *
 * A receipt used to attach to a subcategory's MONTH
 * (`subcategory_states.image_uri`) whatever kind of line it was. On an ongoing
 * line that is the wrong place: it accumulates several charges a month, so one
 * shared photo cannot say which payment it belongs to. Those now attach to the
 * entry, beside the amount they are evidence for.
 *
 * DATED bills are deliberately excluded. They have one payment and no entry
 * list, so the month IS the right home for their slip — it sits with the actual
 * and the note, which live on the same row. Carrying those onto entries would
 * hide them behind a list the screen no longer shows.
 *
 * Rather than strand an ongoing line's photos, each is turned into an entry on
 * that line. The amount comes from the month's recorded actual, or the line's
 * planned figure when none was typed — the photo IS the record of a payment, so
 * a zero-amount entry would be a worse lie than an approximate one.
 *
 * Idempotent: a state row is cleared as it is carried, so a second launch finds
 * nothing to move. Skips any month that already has entries, where the user has
 * been logging payments properly and the month-level photo is the stray.
 */
function carryStateSlipsToEntries(): void {
  for (const table of ['subcategory_states', 'transactions', 'subcategories']) {
    const exists = expoDb.getFirstSync(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`,
    );
    if (!exists) return;
  }

  const orphans = expoDb.getAllSync(
    `SELECT s.id, s.subcategory_id, s.period, s.actual_minor, s.note, s.image_uri,
            sub.name AS line_name, sub.planned_minor
       FROM subcategory_states s
       JOIN subcategories sub ON sub.id = s.subcategory_id
      WHERE s.image_uri IS NOT NULL
        AND sub.frequency = 'ongoing'
        AND NOT EXISTS (
          SELECT 1 FROM transactions t
           WHERE t.subcategory_id = s.subcategory_id AND t.period = s.period
        )`,
  ) as {
    id: string;
    subcategory_id: string;
    period: string;
    actual_minor: number | null;
    note: string | null;
    image_uri: string;
    line_name: string;
    planned_minor: number;
  }[];

  if (orphans.length === 0) return;

  expoDb.execSync('BEGIN IMMEDIATE;');
  try {
    for (const row of orphans) {
      // The 1st of the recorded month: the exact day was never captured, and
      // any date inside the period files the entry in the right month.
      const date = new Date(`${row.period}-01T00:00:00Z`).getTime();
      expoDb.runSync(
        `INSERT INTO transactions
           (id, subcategory_id, period, name, amount_minor, date, note, image_uri, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, unixepoch() * 1000, unixepoch() * 1000)`,
        [
          migrationId('txn'),
          row.subcategory_id,
          row.period,
          row.line_name,
          row.actual_minor ?? row.planned_minor,
          date,
          row.note,
          row.image_uri,
        ],
      );
      // Cleared so this never runs twice over the same photo. The file itself
      // is untouched — the new entry now points at it.
      expoDb.runSync(`UPDATE subcategory_states SET image_uri = NULL WHERE id = ?`, [row.id]);
    }
    expoDb.execSync('COMMIT;');
  } catch (error) {
    expoDb.execSync('ROLLBACK;');
    throw error;
  }
}

/**
 * Repair a `subcategories.category_id` foreign key left pointing at a table
 * that no longer exists.
 *
 * `migrateV2ToV3`/`migrateV3ToV4` rename `categories` aside to `categories_old`
 * before rebuilding it. SQLite propagates such a rename into every *child*
 * table's REFERENCES clause, so `subcategories.category_id` silently became
 * `REFERENCES "categories_old"(id)` and stayed that way after the old table was
 * dropped — a dangling FK.
 *
 * It lies dormant because foreign keys are only enforced on write, so reads and
 * inserts elsewhere are unaffected. But any UPDATE of `category_id` fails with
 * "no such table: main.categories_old", which would break moving a bill between
 * categories as well as the debt consolidation below.
 *
 * The fix is the standard SQLite table rebuild, guarded by `legacy_alter_table`
 * so the rename does not rewrite the child clause again on the way through.
 */
function repairSubcategoryForeignKey(): void {
  const row = expoDb.getFirstSync(
    `SELECT sql FROM sqlite_master WHERE type='table' AND name='subcategories'`,
  ) as { sql: string } | null;
  if (!row?.sql || !/REFERENCES\s+"?categories_old"?/i.test(row.sql)) return;

  // Point the clause back at the real table, preserving every other column
  // exactly as it is on this device (which may include added columns).
  const fixed = row.sql.replace(/REFERENCES\s+"?categories_old"?/i, 'REFERENCES categories');
  const rebuilt = fixed.replace(/CREATE TABLE\s+"?subcategories"?/i, 'CREATE TABLE subcategories_fixed');

  expoDb.execSync('PRAGMA foreign_keys = OFF;');
  expoDb.execSync('BEGIN IMMEDIATE;');
  try {
    expoDb.execSync(rebuilt);
    // Column lists match by construction — the DDL above is this table's own.
    const columns = (expoDb.getAllSync(`PRAGMA table_info(subcategories)`) as { name: string }[])
      .map((c) => `"${c.name}"`)
      .join(', ');
    expoDb.execSync(
      `INSERT INTO subcategories_fixed (${columns}) SELECT ${columns} FROM subcategories;`,
    );
    expoDb.execSync('DROP TABLE subcategories;');
    expoDb.execSync('ALTER TABLE subcategories_fixed RENAME TO subcategories;');
    // Indexes were dropped with the old table; the DDL pass recreates them.
    expoDb.execSync('COMMIT;');
  } catch (error) {
    expoDb.execSync('ROLLBACK;');
    throw error;
  } finally {
    expoDb.execSync('PRAGMA foreign_keys = ON;');
  }
}

/** The single category every loan-linked budget line belongs to. */
export const DEBT_CATEGORY_ID = 'cat_debt';

/**
 * Collapse every loan-linked line into one "Debt" category.
 *
 * Loans were added as a category each — "Personal Loan", "Vehicle Lease" — so
 * the board showed one card per loan even though they are all the same kind of
 * commitment. This gathers them under a single Debt category whose
 * subcategories are the individual loans, which is how the user thinks about
 * them and what the ratio block already assumed (it treats "contains a
 * loan-linked line" as debt).
 *
 * Line ids are preserved, so every `subcategory_states` row, funding record and
 * SMS rule keeps resolving to the same bill — only the parent changes. Any
 * category left empty by the move is archived rather than deleted, so nothing
 * is destroyed if the user had also put non-loan lines somewhere unexpected.
 *
 * Idempotent and driven by table shape, not `user_version`: it re-checks for
 * stray loan lines on every launch, so a loan added before this shipped (or by
 * an older build) is folded in the next time the app starts.
 */
/**
 * Teach the log about resolutions that happened before it was told about them.
 *
 * ## The gap this closes
 *
 * `smsLogRepo.record` was only ever called on the INTAKE path, so a message
 * froze at the outcome it had on arrival. Confirming a draft resolved its
 * `sms_inbox` row and left `sms_log` untouched: on the user's device that was
 * 17 rows `confirmed` in the inbox against 0 in the log, every one still
 * reading `queued`. The history screen therefore showed a queue that had in
 * fact been cleared weeks earlier, and a payment split across two lines looked
 * as though it had never been filed at all.
 *
 * `confirmDraft` and `dismissDraft` now record their own outcomes, but that
 * only fixes resolutions from here on. This repairs the ones already stored.
 *
 * ## Why the inbox is the authority
 *
 * `sms_inbox` holds the resolution the user actually made, and carries the raw
 * text, fingerprint, amount, merchant and kind the log row needs — so every
 * field is recovered rather than guessed. A row the log never saw at all is
 * inserted; one it saw at intake is updated in place, keyed on the same
 * fingerprint the live path uses.
 *
 * Idempotent and shape-driven, like the helpers above: it looks for inbox rows
 * whose log outcome disagrees with them, so a second launch finds nothing to
 * do. That also means a device that upgrades later is repaired on ITS first
 * launch, which matters once this database is shared with a second phone.
 */
function backfillResolvedSmsLog(): void {
  const tables = expoDb.getAllSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('sms_inbox','sms_log')`,
  ) as { name: string }[];
  if (tables.length < 2) return;

  /*
   * Only rows where the log CONTRADICTS the inbox.
   *
   * A left join catches the message the log never recorded at all, and the
   * outcome comparison catches the far commoner case of a stale `queued`. A
   * row that already agrees is skipped, which is what makes re-running free.
   */
  const stale = expoDb.getAllSync(
    `SELECT i.raw, i.fingerprint, i.status, i.amount_minor, i.merchant, i.kind,
            i.occurred_on, i.resolved_at, l.fingerprint AS logged
     FROM sms_inbox i
     LEFT JOIN sms_log l ON l.fingerprint = i.fingerprint
     WHERE i.status IN ('confirmed','dismissed')
       AND (l.fingerprint IS NULL OR l.outcome <> i.status)`,
  ) as {
    raw: string;
    fingerprint: string;
    status: string;
    amount_minor: number | null;
    merchant: string | null;
    kind: string | null;
    occurred_on: string | null;
    resolved_at: number | null;
    logged: string | null;
  }[];
  if (stale.length === 0) return;

  expoDb.execSync('BEGIN IMMEDIATE;');
  try {
    for (const row of stale) {
      if (row.logged) {
        /*
         * Update in place, keeping `seen_at` as the moment of RESOLUTION where
         * the inbox recorded one. The history screen orders by that column, so
         * writing "now" instead would drag every repaired message to the top
         * and reorder a history the user has already read.
         */
        expoDb.runSync(
          `UPDATE sms_log
           SET outcome = ?, seen_at = COALESCE(?, seen_at)
           WHERE fingerprint = ?`,
          [row.status, row.resolved_at, row.fingerprint],
        );
      } else {
        expoDb.runSync(
          `INSERT INTO sms_log
             (id, raw, fingerprint, outcome, reason, source, amount_minor, merchant, kind, occurred_on, seen_at)
           VALUES (?, ?, ?, ?, ?, 'backfill', ?, ?, ?, ?, ?)
           ON CONFLICT(fingerprint) DO UPDATE SET outcome = excluded.outcome`,
          [
            migrationId('log'),
            row.raw,
            row.fingerprint,
            row.status,
            // The line it landed on is not recoverable from the inbox, so the
            // reason says where the row came from rather than inventing one.
            'Restored from the review queue',
            row.amount_minor,
            row.merchant,
            row.kind,
            row.occurred_on,
            row.resolved_at ?? Date.now(),
          ],
        );
      }
    }
    expoDb.execSync('COMMIT;');
  } catch (error) {
    expoDb.execSync('ROLLBACK;');
    // The log is diagnostics: a failed repair must never stop the app opening.
    console.warn('[db] sms_log backfill failed', error);
  }
}

function consolidateDebtCategories(): void {
  const hasSubcategories = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='subcategories'`,
  );
  if (!hasSubcategories) return;

  // Loan-linked lines that are not already under the Debt category.
  const strays = expoDb.getAllSync(
    `SELECT id, category_id FROM subcategories
     WHERE loan_id IS NOT NULL AND archived_at IS NULL AND category_id <> ?`,
    [DEBT_CATEGORY_ID],
  ) as { id: string; category_id: string }[];
  if (strays.length === 0) return;

  expoDb.execSync('BEGIN IMMEDIATE;');
  try {
    // Create the Debt category if it does not exist yet, inheriting the due day
    // and funding card of the first loan category being absorbed so the move
    // does not silently change when or from where these bills are paid.
    const existing = expoDb.getFirstSync(`SELECT id FROM categories WHERE id = ?`, [
      DEBT_CATEGORY_ID,
    ]);
    if (!existing) {
      const donor = expoDb.getFirstSync(
        `SELECT card_id, due_day FROM categories WHERE id = ?`,
        [strays[0].category_id],
      ) as { card_id: string | null; due_day: number } | null;

      expoDb.runSync(
        `INSERT INTO categories (id, name, card_id, color, icon, due_day, sort_order, created_at, updated_at)
         VALUES (?, 'Debt', ?, '#B7791F', 'cash-outline', ?, 0, unixepoch() * 1000, unixepoch() * 1000)`,
        [DEBT_CATEGORY_ID, donor?.card_id ?? null, donor?.due_day ?? 1],
      );
    }

    // Reparent every loan line, keeping its id so all history follows it.
    expoDb.runSync(
      `UPDATE subcategories SET category_id = ?, updated_at = unixepoch() * 1000
       WHERE loan_id IS NOT NULL AND archived_at IS NULL AND category_id <> ?`,
      [DEBT_CATEGORY_ID, DEBT_CATEGORY_ID],
    );

    // Archive the now-empty former loan categories. Anything that still holds a
    // line is left alone — emptiness is checked, never assumed.
    for (const categoryId of new Set(strays.map((s) => s.category_id))) {
      const remaining = expoDb.getFirstSync(
        `SELECT COUNT(*) AS count FROM subcategories
         WHERE category_id = ? AND archived_at IS NULL`,
        [categoryId],
      ) as { count: number } | null;

      if ((remaining?.count ?? 0) === 0) {
        expoDb.runSync(
          `UPDATE categories SET archived_at = unixepoch() * 1000 WHERE id = ?`,
          [categoryId],
        );
      }
    }

    expoDb.execSync('COMMIT;');
  } catch (error) {
    expoDb.execSync('ROLLBACK;');
    throw error;
  }
}

let initialised = false;

/**
 * Fold the retired `cards.name` into `nickname`, then drop the column.
 *
 * An account used to carry two user-typed strings — a "full name" and a "short
 * name" (`nickname`) — for one question, and every list then had to rank them
 * against each other to decide on a headline. The form now asks once.
 *
 * The old `name` is not discarded on the way past. Where the user had typed a
 * real label there and left the nickname empty, that string IS their name for
 * the account, and dropping the column would silently rename it to its bank.
 * So it is copied across first — but only when it says something the bank does
 * not already say, since `name` was auto-filled with the bank's short name for
 * every account added from the picker, and promoting "HNB" to a nickname would
 * make `accountLabel` render "HNB" over "HNB" forever.
 *
 * Shape-driven, like the passes around it: gated on the column actually being
 * present rather than on `user_version`, so a device that reached v10 with an
 * older table (an interrupted upgrade) is still repaired on the next launch.
 */
function migrateCardNameToNickname(): void {
  const hasCards = expoDb.getFirstSync(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='cards'`,
  );
  if (!hasCards) return;

  const columns = expoDb.getAllSync(`PRAGMA table_info(cards)`) as { name: string }[];
  if (!columns.some((c) => c.name === 'name')) return;

  /*
   * Carry the old name over only where it adds something.
   *
   * `nickname IS NULL OR nickname = ''` — never overwrite a nickname the user
   * actually typed; that one is newer and more deliberate.
   *
   * The bank comparison is case-insensitive and covers both `bank_name` ("Hatton
   * National Bank") and whatever the name column holds, because the old form
   * defaulted `name` to the catalog's SHORT name while storing the long one in
   * `bank_name` — so an exact match against `bank_name` alone would let every
   * "HNB" through.
   */
  expoDb.execSync(`
    UPDATE cards
       SET nickname = name
     WHERE (nickname IS NULL OR TRIM(nickname) = '')
       AND name IS NOT NULL
       AND TRIM(name) <> ''
       AND LOWER(TRIM(name)) <> LOWER(TRIM(COALESCE(bank_name, '')))
  `);

  /*
   * DROP COLUMN needs SQLite 3.35+ (iOS 15 / Android 12 ship it). Older
   * runtimes throw, and a card table that keeps a stray column is harmless —
   * the schema no longer selects it and the data has already been carried
   * across — so the failure is swallowed rather than blocking every launch.
   */
  try {
    expoDb.execSync(`ALTER TABLE cards DROP COLUMN name`);
  } catch {
    // Left in place; nothing reads it.
  }
}

/** Create the schema if needed. Safe to call repeatedly; runs once per launch. */
export function initialiseDatabase(): void {
  if (initialised) return;

  expoDb.execSync('PRAGMA journal_mode = WAL;');
  expoDb.execSync('PRAGMA foreign_keys = ON;');

  const version = (
    expoDb.getFirstSync('PRAGMA user_version') as { user_version?: number } | null
  )?.user_version;

  // v1 was a transaction-ledger schema with an incompatible shape. There is no
  // sensible field-by-field migration to the funding board, and the only data
  // was seeded demo content, so the old tables are dropped outright and the
  // device lands directly on the fresh v3 DDL below.
  if (version === 1) {
    for (const table of ['transactions', 'recurring_rules']) {
      expoDb.execSync(`DROP TABLE IF EXISTS ${table};`);
    }
    for (const table of ['category_states', 'fundings', 'categories', 'groups']) {
      expoDb.execSync(`DROP TABLE IF EXISTS ${table};`);
    }
    expoDb.execSync(`DELETE FROM settings WHERE key = 'seeded';`);
  }

  // v2's categories were real budget lines; v3 splits label from leaf. This
  // is the user's real financial history, so it is transcribed, not dropped.
  if (version === 2) {
    migrateV2ToV3();
  }

  // v4 removes the group level. Gated on the `groups` table actually
  // existing (checked inside the function), not on the recorded version —
  // a device can end up with `user_version` already at 4 while its tables
  // are still shaped like v3 (e.g. an interrupted upgrade, or a build that
  // bumped the constant before this migration existed), and a version-only
  // gate would then skip the migration forever. Matches the same
  // table-shape-over-version-number lesson as `ensureAdditiveColumns` below.
  migrateV3ToV4();

  // Unconditional and idempotent — see ensureAdditiveColumns' doc comment.
  ensureAdditiveColumns();
  /*
   * AFTER `ensureAdditiveColumns`, which is a real dependency: a device
   * upgrading from before the nickname column existed gets it added there, and
   * this pass writes into it. Run first, the carry-over would target a column
   * that is not there yet and the old names would be dropped unread.
   */
  migrateCardNameToNickname();
  // Must run after columns are added (the rebuild copies whatever columns the
  // device actually has) and before anything writes `category_id`.
  repairSubcategoryForeignKey();
  ensureCurrentColors();
  ensureCurrentCategoryIcons();
  // Before `ensureCurrentFrequencies` — see that function's doc comment.
  ensureOngoingFrequency();
  ensureCurrentFrequencies();
  /*
   * AFTER `ensureCurrentFrequencies`, which is a real dependency and not just
   * ordering: this pass only carries slips for lines that are ONGOING, so a
   * line reclassified above must already have been reclassified for its photo
   * to move in the same launch. Run the other way round, the slip would be
   * skipped and then stranded on a line that no longer shows month-level ones.
   *
   * Also after the DDL-adjacent passes above: it INSERTs, so every table it
   * names must already exist and carry its current columns.
   */
  carryStateSlipsToEntries();

  for (const statement of DDL) {
    expoDb.execSync(statement);
  }

  /*
   * AGAIN, after the DDL — and this second call is the one a fresh install
   * depends on.
   *
   * Every block inside `ensureAdditiveColumns` is guarded by "does this table
   * exist yet", which on a brand-new device is false for all of them: the
   * tables are created by the DDL loop above, which had not run. So the first
   * call did nothing, the DDL then created each table from its own column list,
   * and any column that lives ONLY in the additive pass never appeared.
   *
   * `house_scoped` was exactly that: absent from the `subcategories` DDL and
   * added only here, so a fresh install could not commit an onboarding plan at
   * all — `subcategoryRepo.create` threw "table subcategories has no column
   * named house_scoped" and the whole setup died on the last step. Upgraded
   * devices were fine, which is why it survived: the tables already existed, so
   * the first call did the work.
   *
   * Running it on both sides is safe because it is idempotent — `ensureColumn`
   * checks `PRAGMA table_info` and returns early when the column is present —
   * and it keeps the pre-DDL call, which the rebuild/repair helpers below still
   * rely on for upgraded devices.
   */
  ensureAdditiveColumns();

  /*
   * AGAIN after the DDL, for the same reason the additive pass runs twice.
   *
   * On an UPGRADE the earlier call did the work and this is a no-op — the
   * column is already gone, and the pass returns at its `PRAGMA table_info`
   * check. On a FRESH install the earlier call found no `cards` table at all
   * (the DDL had not run), so it did nothing; the DDL then created the table
   * from its own column list, which no longer has `name`, so there is again
   * nothing to do. Running it on both sides costs one PRAGMA and removes the
   * need to reason about which path a given device took.
   */
  migrateCardNameToNickname();

  // Runs after the DDL so the tables it touches are guaranteed to exist. Like
  // the helpers above it is idempotent and shape-driven, so a loan category
  // created by an older build is folded in on the next launch.
  consolidateDebtCategories();
  backfillResolvedSmsLog();
  // LAST: a table rebuilt by a migration above loses its triggers with the
  // old table, so they are (re)attached only once every table is final.
  ensureDeletionLog();
  sealLegacySecrets();

  expoDb.execSync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  initialised = true;
}

/**
 * Seal card secrets written before field encryption existed.
 *
 * In place, WITHOUT touching `updated_at`: the value is unchanged, only its
 * storage form, so it must not look like an edit to sync. Runs every launch
 * and is a no-op once every value carries the `enc1:` prefix. A failure (no
 * Keychain) leaves the values readable rather than blocking startup.
 */
function sealLegacySecrets(): void {
  for (const [table, columns] of Object.entries(SEALED_COLUMNS)) {
    try {
      const rows = expoDb.getAllSync(
        `SELECT id, ${columns.join(', ')} FROM ${table} WHERE ${columns
          .map((c) => `(${c} IS NOT NULL AND ${c} != '' AND ${c} NOT LIKE 'enc1:%')`)
          .join(' OR ')}`,
      ) as Record<string, string | null>[];
      if (rows.length === 0) continue;
      expoDb.withTransactionSync(() => {
        for (const row of rows) {
          for (const column of columns) {
            const value = row[column];
            if (value && !isSealed(value)) {
              expoDb.runSync(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [sealValue(column, value), row.id]);
            }
          }
        }
      });
    } catch (error) {
      console.warn('[db] could not seal legacy secrets', error);
    }
  }
}

/**
 * Tables whose deletes are recorded in `sync_deletions`.
 *
 * Every synced table except `sms_inbox`, which is in `SYNCED_TABLES` only for
 * its tombstone column and never leaves the phone.
 */
export const DELETION_LOGGED_TABLES = SYNCED_TABLES.filter((t) => t !== 'sms_inbox');

/** Epoch ms in SQL — `unixepoch('subsec')` needs a newer SQLite than some devices ship. */
const SQL_NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";

/** Attach the AFTER DELETE trigger to every logged table. Idempotent. */
function ensureDeletionLog(): void {
  for (const table of DELETION_LOGGED_TABLES) {
    const exists = expoDb.getFirstSync(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`,
    );
    if (!exists) continue;
    expoDb.execSync(
      `CREATE TRIGGER IF NOT EXISTS sync_deleted_${table} AFTER DELETE ON ${table} ` +
        `BEGIN INSERT OR REPLACE INTO sync_deletions (table_name, row_id, deleted_at) ` +
        `VALUES ('${table}', OLD.id, ${SQL_NOW_MS}); END;`,
    );
  }
}

/**
 * Forget recorded deletes — after a bulk wipe or restore.
 *
 * Those are local decisions about THIS phone's copy. Sending them as
 * tombstones would empty the other device too, which neither a restore nor a
 * "clear data" asked for.
 */
export function forgetDeletions(sinceMs: number): void {
  // Only what the wipe itself recorded: a loan deleted by hand yesterday must
  // still travel.
  expoDb.runSync('DELETE FROM sync_deletions WHERE deleted_at >= ?', [sinceMs - 1000]);
}

/**
 * Delete every row of the named tables, keeping the schema.
 *
 * Runs with foreign keys ON, so the database's own rules decide what else
 * goes: a payment cascades away with its bill, a fuel entry merely loses its
 * link to a deleted transaction. A reference declared with no ON DELETE rule
 * (the `house_id` columns) would block the delete instead, so those are
 * cleared to NULL first — erasing houses keeps the bills, unhoused.
 *
 * `tables` should be children first (see `tablesToClear`). One transaction:
 * a clear that fails halfway leaves the board exactly as it was.
 */
export function clearTables(tables: readonly string[]): void {
  const doomed = new Set(tables);
  const existing = expoDb
    .getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((row) => row.name);
  const present = new Set(existing);

  expoDb.execSync('PRAGMA foreign_keys = ON;');
  const startedAt = Date.now();
  expoDb.withTransactionSync(() => {
    for (const table of existing) {
      if (doomed.has(table) || table.startsWith('sqlite_')) continue;
      const keys = expoDb.getAllSync<{ table: string; from: string; on_delete: string }>(
        `PRAGMA foreign_key_list(${table})`,
      );
      for (const key of keys) {
        if (doomed.has(key.table) && key.on_delete === 'NO ACTION') {
          expoDb.execSync(`UPDATE ${table} SET ${key.from} = NULL WHERE ${key.from} IS NOT NULL;`);
        }
      }
    }
    for (const table of tables) {
      if (present.has(table)) expoDb.execSync(`DELETE FROM ${table};`);
    }
    forgetDeletions(startedAt);
  });
}

/** Row count per table, for "this will erase 214 records". */
export function tableRowCounts(tables: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of tables) {
    try {
      counts[table] =
        expoDb.getFirstSync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0;
    } catch {
      counts[table] = 0;
    }
  }
  return counts;
}
