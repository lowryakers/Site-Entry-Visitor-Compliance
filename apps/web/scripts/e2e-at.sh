#!/bin/bash
# Runs browser tests as if it were a chosen time, to catch tests that only pass
# at some hours of the day. Linux only: needs libfaketime (apt-get install
# faketime) and the PostgreSQL server binaries (initdb, pg_ctl).
#
#   apps/web/scripts/e2e-at.sh '2026-12-14 04:30:00' e2e/scheduling.spec.ts
#
# The time is UTC (04:30 UTC is 9:30 PM in Denver). Every clock moves to it:
# a private Postgres started for the run, the API, and each test's browser.
set -euo pipefail
clock="$1"; shift
lib="$(ls /usr/lib/*/faketime/libfaketime.so.1 2>/dev/null | head -n 1 || true)"
[ -n "$lib" ] || { echo "e2e-at.sh: libfaketime is not installed (apt-get install faketime)" >&2; exit 1; }
bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -n 1 || true)"
[ -x "$bin/pg_ctl" ] || { echo "e2e-at.sh: PostgreSQL server binaries not found" >&2; exit 1; }
offset=$(( $(date -u -d "$clock" +%s) - $(date -u +%s) ))
port="${E2E_AT_PG_PORT:-5442}"
dir="$(mktemp -d /var/tmp/entrisa-e2e-at.XXXXXX)"

as_pg() {
  if [ "$(id -u)" = 0 ]; then
    chown -R postgres "$dir"
    su postgres -s /bin/bash -c "$1"
  else
    bash -c "$1"
  fi
}
stop() {
  as_pg "'$bin/pg_ctl' -D '$dir/data' -m fast stop >/dev/null 2>&1" || true
  case "$dir" in /var/tmp/entrisa-e2e-at.*) rm -rf -- "$dir" ;; esac
}
trap stop EXIT

faketime="$(printf '%+d' "$offset")"
as_pg "'$bin/initdb' -D '$dir/data' -U postgres --auth=trust >/dev/null"
as_pg "LD_PRELOAD='$lib' FAKETIME='$faketime' FAKETIME_DONT_FAKE_MONOTONIC=1 \
  '$bin/pg_ctl' -D '$dir/data' -o '-p $port -k $dir' -l '$dir/log' -w start >/dev/null"
echo "e2e-at.sh: $(LD_PRELOAD="$lib" FAKETIME="$faketime" TZ=America/Denver date '+%a %b %d %H:%M %Z') in Denver"

cd "$(dirname "$0")/.."
# The runner and every server it starts (API, web preview) get the moved clock;
# playwright.config.ts keeps it out of the browsers, and e2e/test.ts starts each
# page's clock at the runner's time.
E2E_DATABASE_ADMIN_URL="postgres://postgres@localhost:$port/postgres" \
  LD_PRELOAD="$lib" FAKETIME="$faketime" FAKETIME_DONT_FAKE_MONOTONIC=1 \
  npx playwright test --trace off "$@"
