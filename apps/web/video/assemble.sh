#!/usr/bin/env bash
# Builds "See how it works" (decision 0050) from the clips record.ts made:
# both cuts in two shapes, wide 1920x1080 and tall 1080x1350, framed and with
# the English lines on screen (assemble.ts), plus a poster per shape. Uses the
# system's ffmpeg and the browser tests' Chromium.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
command -v ffmpeg >/dev/null || { echo "assemble.sh: ffmpeg is not installed (apt-get install ffmpeg)" >&2; exit 1; }
for cut in full core; do
  [ -f "$here/.out/$cut/timings.json" ] || { echo "assemble.sh: run 'pnpm video:record' first (no $cut clips in $here/.out/$cut)" >&2; exit 1; }
done
cd "$here/.."
node video/assemble.ts
ls -l public/media
