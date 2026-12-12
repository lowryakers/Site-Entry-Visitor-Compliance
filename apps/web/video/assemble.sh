#!/usr/bin/env bash
# Builds "See how it works" (decision 0050) from the clips record.ts made, one
# folder per cut (.out/full, .out/core): 1280x720 at 30 fps, phone scenes
# centred on the brand background, staff scenes scaled, H.264 High, yuv420p,
# CRF 28, +faststart, no audio track. The core cut is its own recording with
# scheduling off (no Schedule tab, no booking). The poster comes from the full
# cut's check-in scene. Uses the system's ffmpeg.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/.out"
media="$here/../public/media"
command -v ffmpeg >/dev/null || { echo "assemble.sh: ffmpeg is not installed (apt-get install ffmpeg)" >&2; exit 1; }
command -v node >/dev/null || { echo "assemble.sh: node is not installed" >&2; exit 1; }
for cut in full core; do
  [ -f "$out/$cut/timings.json" ] || { echo "assemble.sh: run 'pnpm video:record' first (no $cut clips in $out/$cut)" >&2; exit 1; }
done
mkdir -p "$media"

BG='#0b1f2a'
for cut in full core; do
  # This cut's scenes, in order: id, viewport, length, and where the first
  # drawn frame is in its clip. Read from scenes.ts and the cut's timings.
  plan="$(cd "$here" && node --input-type=module -e "
    const { scenesOf, fileOf } = await import('./scenes.ts');
    const t = JSON.parse((await import('node:fs')).readFileSync('.out/$cut/timings.json', 'utf8'));
    for (const s of scenesOf('$cut')) console.log(['scene', s.id, s.viewport, s.seconds, t[s.id] ?? 0].join(' '));
    console.log(['file', fileOf('$cut', 'mp4')].join(' '));
  ")"
  list="$out/$cut/list.txt"
  : > "$list"
  while read -r kind id viewport seconds start; do
    [ "$kind" = scene ] || continue
    if [ "$viewport" = phone ]; then
      fit="scale=-2:680,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=$BG"
    else
      fit="scale=1152:-2,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=$BG"
    fi
    # From the first drawn frame; held on the last frame if the clip runs short.
    ffmpeg -nostdin -loglevel error -y -ss "$start" -i "$out/$cut/$id.webm" \
      -vf "$fit,fps=30,tpad=stop_mode=clone:stop_duration=$seconds,format=yuv420p" \
      -t "$seconds" -an -c:v libx264 -preset veryslow -crf 18 "$out/$cut/$id.mp4"
    echo "file '$out/$cut/$id.mp4'" >> "$list"
  done <<< "$plan"
  file="$(awk '$1 == "file" {print $2}' <<< "$plan")"
  ffmpeg -nostdin -loglevel error -y -f concat -safe 0 -i "$list" -an \
    -c:v libx264 -profile:v high -pix_fmt yuv420p -preset veryslow -crf 28 -r 30 \
    -movflags +faststart "$media/$file"
done

poster="$(cd "$here" && node --input-type=module -e "
  const { fileOf } = await import('./scenes.ts');
  console.log(fileOf('full', 'poster'));
")"
ffmpeg -nostdin -loglevel error -y -ss 13 -i "$out/full/check-in.mp4" -frames:v 1 -q:v 4 "$media/$poster"
ls -l "$media"
