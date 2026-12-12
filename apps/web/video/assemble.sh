#!/usr/bin/env bash
# Builds "See how it works" (decision 0050) from the clips record.ts made:
# both cuts in two shapes, wide 1920x1080 and tall 1080x1350, framed and with
# the English lines on screen (assemble.ts), plus a poster per shape, then the
# sound: a voiceover and music (audio.ts), added without re-encoding the
# pictures. Uses the system's ffmpeg, the browser tests' Chromium and Piper
# (PIPER, PIPER_VOICE: see README). With --audio-only it keeps the pictures in
# .out/<cut>/<shape>/video.mp4 and only remakes the sound.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
command -v ffmpeg >/dev/null || { echo "assemble.sh: ffmpeg is not installed (apt-get install ffmpeg)" >&2; exit 1; }
if [ "${1:-}" != "--audio-only" ]; then
  for cut in full core; do
    [ -f "$here/.out/$cut/timings.json" ] || { echo "assemble.sh: run 'pnpm video:record' first (no $cut clips in $here/.out/$cut)" >&2; exit 1; }
  done
fi
[ -n "${PIPER_VOICE:-}" ] || { echo "assemble.sh: set PIPER_VOICE (and PIPER): see README, 'The voice'" >&2; exit 1; }
cd "$here/.."
node video/assemble.ts "$@"
ls -l public/media
