#!/usr/bin/env bash
# Mirror the iPhone's Dayly database into the booted simulator.
#
# 1. On the phone: Settings → tap the version line 7× → Developer →
#    "Export database for Mac", enter a passphrase.
# 2. Run this within 10 minutes and enter the same passphrase.
#
# The phone's live DB is keyed with a device-only Keychain secret, so it cannot
# be copied directly; the export is a copy re-keyed with your passphrase. This
# script decrypts it to plain SQLite and drops it into the simulator, where the
# app encrypts it with the simulator's own key on first open.
#
# Needs: brew install sqlcipher. Override targets with DEVICE=… SIM=….
set -euo pipefail

BUNDLE=com.lahirudilshan.dayly
DEVICE=${DEVICE:-DADE55B8-4898-51A4-9EBE-4733837AE118}
SIM=${SIM:-booted}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

command -v sqlcipher >/dev/null || { echo "sqlcipher missing: brew install sqlcipher" >&2; exit 1; }

echo "Pulling the export off the iPhone…"
xcrun devicectl device copy from --device "$DEVICE" \
  --domain-type appDataContainer --domain-identifier "$BUNDLE" \
  --source "Library/Caches/dayly-export.db" --destination "$WORK/export.db" >/dev/null \
  || { echo "No export on the phone. Run Export database for Mac first (it expires after 10 min)." >&2; exit 1; }

read -r -s -p "Passphrase: " PASS; echo
KEY=${PASS//\'/\'\'}

# Fed on stdin, so the passphrase never shows in `ps`.
UV=$(sqlcipher "$WORK/export.db" <<SQL | tail -1
PRAGMA key = '$KEY';
PRAGMA user_version;
SQL
) || { echo "Could not decrypt: wrong passphrase?" >&2; exit 1; }
case "$UV" in ''|*[!0-9]*) echo "Could not decrypt: wrong passphrase?" >&2; exit 1;; esac

# sqlcipher_export skips user_version; without it the app would re-run upgrades.
sqlcipher "$WORK/export.db" >/dev/null <<SQL
PRAGMA key = '$KEY';
ATTACH DATABASE '$WORK/plain.db' AS plain KEY '';
SELECT sqlcipher_export('plain');
PRAGMA plain.user_version = $UV;
DETACH DATABASE plain;
SQL
unset PASS KEY

if [ "$(head -c 15 "$WORK/plain.db" 2>/dev/null)" != "SQLite format 3" ]; then
  echo "Decrypted copy is not plain SQLite." >&2; exit 1
fi
echo "Decrypted: $(sqlite3 "$WORK/plain.db" "SELECT count(*) FROM sqlite_master WHERE type='table';") tables."

DATA=$(xcrun simctl get_app_container "$SIM" "$BUNDLE" data)
DIR="$DATA/Library/Application Support"
mkdir -p "$DIR"

STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$ROOT/e2e/artifacts/sim-backups/$STAMP"

# A readable copy for debugging (gitignored, like the other phone-backups).
# KEEP_PLAIN=0 skips it.
if [ "${KEEP_PLAIN:-1}" = "1" ]; then
  PLAIN_DIR="$ROOT/e2e/artifacts/phone-backups/pulled-$STAMP"
  mkdir -p "$PLAIN_DIR" && chmod 700 "$PLAIN_DIR"
  cp "$WORK/plain.db" "$PLAIN_DIR/dayly.db"
  echo "Readable copy kept at $PLAIN_DIR/dayly.db"
fi
xcrun simctl terminate "$SIM" "$BUNDLE" 2>/dev/null || true
if [ -f "$DIR/dayly.db" ]; then
  mkdir -p "$BACKUP"
  cp "$DIR"/dayly.db* "$BACKUP"/
  echo "Previous simulator DB saved to $BACKUP"
fi
rm -f "$DIR/dayly.db" "$DIR/dayly.db-wal" "$DIR/dayly.db-shm"
cp "$WORK/plain.db" "$DIR/dayly.db"

xcrun simctl launch "$SIM" "$BUNDLE" >/dev/null
echo "Simulator now has the phone's data (user_version $UV). App launched."
