#!/usr/bin/env bash
# Records and assembles "See how it works" (decision 0050): `pnpm video:record`.
#
# Everything on screen runs at one fixed, made-up moment: Friday, December 11,
# 2026, 10:00 AM in Denver. The database, the API and the browser share that
# clock, so passes, On site and the Schedule show a working morning, not the
# hour you happen to record at. The clock is libfaketime (Linux:
# apt-get install faketime); the database is a Postgres of its own, started
# here on that clock and stopped at the end, never the one the tests use.
#
# Two recordings from the same scenes.ts: the full cut with scheduling on, then
# the core cut with scheduling off (as for customers today), then assemble.sh.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
web="$here/.."

lib="$(ls /usr/lib/*/faketime/libfaketime.so.1 2>/dev/null | head -n 1 || true)"
[ -n "$lib" ] || { echo "record.sh: libfaketime is not installed (apt-get install faketime)" >&2; exit 1; }
bin="$(pg_config --bindir 2>/dev/null || ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -n 1 || true)"
[ -x "$bin/pg_ctl" ] || { echo "record.sh: PostgreSQL server binaries (initdb, pg_ctl) not found" >&2; exit 1; }
command -v ffmpeg >/dev/null || { echo "record.sh: ffmpeg is not installed (apt-get install ffmpeg)" >&2; exit 1; }

# 10:00 AM in America/Denver (MST, UTC-7) is 17:00 UTC.
clock='2026-12-11 17:00:00'
offset=$(( $(date -u -d "$clock" +%s) - $(date -u +%s) ))
port="${VIDEO_PG_PORT:-5440}"
dir="$(mktemp -d /var/tmp/entrisa-video-pg.XXXXXX)"

# Postgres will not run as root: as root, run it as the postgres user.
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
  case "$dir" in /var/tmp/entrisa-video-pg.*) rm -rf -- "$dir" ;; esac
}
trap stop EXIT

as_pg "'$bin/initdb' -D '$dir/data' -U postgres --auth=trust >/dev/null"
as_pg "LD_PRELOAD='$lib' FAKETIME='$offset' FAKETIME_DONT_FAKE_MONOTONIC=1 \
  '$bin/pg_ctl' -D '$dir/data' -o '-p $port -k $dir' -l '$dir/log' -w start >/dev/null"

export E2E_DATABASE_ADMIN_URL="postgres://postgres:postgres@localhost:$port/postgres"
export VIDEO_FAKETIME_LIB="$lib" VIDEO_FAKETIME_OFFSET="$offset"
cd "$web"
for cut in full core; do
  VIDEO_CUT="$cut" pnpm exec playwright test -c video/playwright.config.ts --trace off
done
bash "$here/assemble.sh"
