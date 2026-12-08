#!/usr/bin/env bash
# Copy the iPhone's database into the simulator — DEBUG builds on both.
#
#   scripts/phone-db-to-sim.sh                # pull fresh from the phone, load into the sim
#   NO_PULL=1 scripts/phone-db-to-sim.sh      # reuse the last .dev-db/dayly.db
#   SIM=<udid> scripts/phone-db-to-sim.sh     # pick a simulator (default: booted, else iPhone 17 Pro)
#
# The sim's current DB is kept as dayly.db.bak-<epoch> next to it.
set -euo pipefail

BUNDLE=com.lahirudilshan.dayly
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$ROOT/.dev-db/dayly.db"

[ -n "${NO_PULL:-}" ] || "$ROOT/scripts/dev-db.sh"
[ -f "$SRC" ] || { echo "No $SRC — run without NO_PULL." >&2; exit 1; }

SIM=${SIM:-$(xcrun simctl list devices booted | grep -oE '[0-9A-F-]{36}' | head -1 || true)}
SIM=${SIM:-55270E7F-8FA3-4B87-9DA9-F8E4A4B4637A}
xcrun simctl boot "$SIM" 2>/dev/null || true
open -a Simulator
xcrun simctl terminate "$SIM" "$BUNDLE" 2>/dev/null || true

DATA=$(xcrun simctl get_app_container "$SIM" "$BUNDLE" data) || {
  echo "Dayly isn't installed on simulator $SIM." >&2; exit 1; }
D="$DATA/Library/Application Support"
mkdir -p "$D"

[ -f "$D/dayly.db" ] && cp "$D/dayly.db" "$D/dayly.db.bak-$(date +%s)"
cp "$SRC" "$D/dayly.db.new"
sqlite3 "$D/dayly.db.new" "DROP TABLE IF EXISTS _dev_snapshot; PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null
mv "$D/dayly.db.new" "$D/dayly.db"
rm -f "$D/dayly.db-wal" "$D/dayly.db-shm"
ls -t "$D"/dayly.db.bak-* 2>/dev/null | tail -n +4 | xargs rm -f   # keep the 3 newest backups

# simctl launch can block on a debug build; don't wait for it.
( xcrun simctl launch "$SIM" "$BUNDLE" >/dev/null 2>&1 & )
echo "Loaded phone DB into simulator $SIM and relaunched Dayly." >&2
