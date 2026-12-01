#!/usr/bin/env bash
# Apply SQL to the app's (encrypted) database — DEBUG builds only.
#
#   scripts/dev-sql.sh phone "UPDATE …;"     # the connected iPhone
#   scripts/dev-sql.sh sim   "UPDATE …;"     # the booted simulator
#   scripts/dev-sql.sh both  path/to/fix.sql
#
# Drops the SQL at Library/Caches/dayly-dev-apply.sql and relaunches the app; a
# dev build applies it once in a transaction at launch, deletes it and reloads
# the board (src/db/devMirror.ts → applyDevSql). Release builds ignore it.
# Bump updated_at in your SQL so Drive sync carries the change.
set -euo pipefail

BUNDLE=com.lahirudilshan.dayly
DEVICE=${DEVICE:-DADE55B8-4898-51A4-9EBE-4733837AE118}
SIM=${SIM:-booted}
TARGET=${1:?phone | sim | both}
SQL_ARG=${2:?SQL text or a .sql file}

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
if [ -f "$SQL_ARG" ]; then cp "$SQL_ARG" "$WORK/apply.sql"; else printf '%s\n' "$SQL_ARG" > "$WORK/apply.sql"; fi

to_phone() {
  xcrun devicectl device copy to --device "$DEVICE" \
    --domain-type appDataContainer --domain-identifier "$BUNDLE" \
    --source "$WORK/apply.sql" --destination "Library/Caches/dayly-dev-apply.sql" >/dev/null
  xcrun devicectl device process launch --terminate-existing --device "$DEVICE" "$BUNDLE" >/dev/null
  echo "iPhone: SQL delivered, app relaunched." >&2
}

to_sim() {
  local data
  data=$(xcrun simctl get_app_container "$SIM" "$BUNDLE" data)
  mkdir -p "$data/Library/Caches"
  cp "$WORK/apply.sql" "$data/Library/Caches/dayly-dev-apply.sql"
  xcrun simctl terminate "$SIM" "$BUNDLE" 2>/dev/null || true
  xcrun simctl launch "$SIM" "$BUNDLE" >/dev/null
  echo "Simulator: SQL delivered, app relaunched." >&2
}

case "$TARGET" in
  phone) to_phone ;;
  sim) to_sim ;;
  both) to_phone; to_sim ;;
  *) echo "target must be phone, sim or both" >&2; exit 1 ;;
esac
