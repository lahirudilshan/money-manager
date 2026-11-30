#!/usr/bin/env bash
# Pull the iPhone's database to the Mac — DEBUG builds only, no passphrase.
#
#   scripts/dev-db.sh                 # relaunch app, pull fresh snapshot, print path
#   scripts/dev-db.sh "SELECT …;"     # …then run a query against it
#   NO_RELAUNCH=1 scripts/dev-db.sh   # pull whatever snapshot is already there
#
# A dev build writes a plain copy to Library/Caches/dayly-dev.db at launch,
# on backgrounding, and from the dev menu (src/db/devMirror.ts). Release
# builds never write it — use scripts/pull-device-db.sh there.
set -euo pipefail

BUNDLE=com.lahirudilshan.dayly
DEVICE=${DEVICE:-DADE55B8-4898-51A4-9EBE-4733837AE118}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT_DIR="$ROOT/.dev-db"
OUT="$OUT_DIR/dayly.db"
mkdir -p "$OUT_DIR"

pull() {
  rm -f "$OUT.part"
  xcrun devicectl device copy from --device "$DEVICE" \
    --domain-type appDataContainer --domain-identifier "$BUNDLE" \
    --source "Library/Caches/dayly-dev.db" --destination "$OUT.part" >/dev/null 2>&1 || return 1
  [ "$(head -c 15 "$OUT.part")" = "SQLite format 3" ] || return 1
}

taken_at() { sqlite3 "$OUT.part" "SELECT taken_at FROM _dev_snapshot;" 2>/dev/null || echo 0; }

if [ -z "${NO_RELAUNCH:-}" ]; then
  START_MS=$(( $(date +%s) * 1000 ))
  echo "Relaunching Dayly on the iPhone…" >&2
  xcrun devicectl device process launch --terminate-existing --device "$DEVICE" "$BUNDLE" >/dev/null
  for _ in $(seq 1 30); do
    sleep 2
    if pull && [ "$(taken_at)" -ge "$START_MS" ]; then break; fi
  done
  [ "$(taken_at)" -ge "$START_MS" ] || {
    echo "No fresh snapshot. Is a DEBUG build installed and Metro running?" >&2; exit 1; }
else
  pull || { echo "No snapshot on the phone (debug build not launched yet?)." >&2; exit 1; }
fi

mv "$OUT.part" "$OUT"
echo "Snapshot $(sqlite3 "$OUT" "SELECT datetime(taken_at/1000,'unixepoch','localtime') FROM _dev_snapshot;") → $OUT" >&2

if [ $# -gt 0 ]; then
  sqlite3 -header -column "$OUT" "$@"
fi
