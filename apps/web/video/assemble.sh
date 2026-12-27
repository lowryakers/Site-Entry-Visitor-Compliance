#!/usr/bin/env bash
# Builds "See how it works" (decision 0050) from the clips record.ts made:
# both cuts in two shapes, wide 1920x1080 and tall 1080x1350, framed and with
# the English lines on screen (assemble.ts), plus a poster per shape, then the
# sound: a voiceover and music (audio.ts), added without re-encoding the
# pictures. Uses the system's ffmpeg, the browser tests' Chromium and Kokoro
# (KOKORO_PY, KOKORO_MODEL, KOKORO_VOICES: see README). With --audio-only it
# keeps the pictures in .out/<cut>/<shape>/video.mp4 and only remakes the
# sound; with --audio-from-mp4 it takes them from the previous version's
# committed files. With --sound-from-mp4 it makes new pictures and copies the
# previous version's sound onto them as it is (no Kokoro needed). With
# --shot <mark> it draws that one shot again and puts it into the previous
# version's files, everything else copied as it is (no Kokoro needed).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
command -v ffmpeg >/dev/null || { echo "assemble.sh: ffmpeg is not installed (apt-get install ffmpeg)" >&2; exit 1; }
if [ "${1:-}" != "--audio-only" ] && [ "${1:-}" != "--audio-from-mp4" ]; then
  for cut in full core; do
    [ -f "$here/.out/$cut/timings.json" ] || { echo "assemble.sh: run 'pnpm video:record' first (no $cut clips in $here/.out/$cut)" >&2; exit 1; }
  done
fi
if [ "${1:-}" != "--sound-from-mp4" ] && [ "${1:-}" != "--shot" ]; then
  [ -n "${KOKORO_PY:-}" ] && [ -n "${KOKORO_MODEL:-}" ] && [ -n "${KOKORO_VOICES:-}" ] || { echo "assemble.sh: set KOKORO_PY, KOKORO_MODEL and KOKORO_VOICES: see README, 'The voice'" >&2; exit 1; }
fi
cd "$here/.."
node video/assemble.ts "$@"
ls -l public/media
