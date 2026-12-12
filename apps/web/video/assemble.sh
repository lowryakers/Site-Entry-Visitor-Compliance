#!/usr/bin/env bash
# Builds "See how it works" (decision 0050) from the clips record.ts made:
# 1280x720 at 30 fps, phone scenes centred on the brand background, staff
# scenes scaled, H.264 High, yuv420p, CRF 28, +faststart, no audio track.
# Two cuts from the same clips (the core cut leaves out booking and the
# Schedule), and a
# poster from the check-in scene. Uses the system's ffmpeg.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$here/.out"
media="$here/../public/media"
command -v ffmpeg >/dev/null || { echo "assemble.sh: ffmpeg is not installed (apt-get install ffmpeg)" >&2; exit 1; }
command -v node >/dev/null || { echo "assemble.sh: node is not installed" >&2; exit 1; }
[ -f "$out/timings.json" ] || { echo "assemble.sh: run 'pnpm video:record' first (no clips in $out)" >&2; exit 1; }
mkdir -p "$media"

# Scene ids, lengths, cuts and file names, read from scenes.ts.
plan="$(cd "$here" && node --input-type=module -e "
  const { SCENES, fileOf } = await import('./scenes.ts');
  const t = JSON.parse((await import('node:fs')).readFileSync('.out/timings.json', 'utf8'));
  for (const s of SCENES) console.log(['scene', s.id, s.viewport, s.seconds, s.cuts.join(','), t[s.id] ?? 0].join(' '));
  for (const c of ['full', 'core']) console.log(['cut', c, fileOf(c, 'mp4')].join(' '));
  console.log(['poster', fileOf('full', 'poster')].join(' '));
")"

BG='#0b1f2a'
while read -r kind id viewport seconds cuts start; do
  [ "$kind" = scene ] || continue
  if [ "$viewport" = phone ]; then
    fit="scale=-2:680,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=$BG"
  else
    fit="scale=1152:-2,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=$BG"
  fi
  # From the first drawn frame; held on the last frame if the clip runs short.
  ffmpeg -nostdin -loglevel error -y -ss "$start" -i "$out/$id.webm" \
    -vf "$fit,fps=30,tpad=stop_mode=clone:stop_duration=$seconds,format=yuv420p" \
    -t "$seconds" -an -c:v libx264 -preset veryslow -crf 18 "$out/$id.mp4"
done <<< "$plan"

while read -r kind cut file; do
  [ "$kind" = cut ] || continue
  list="$out/$cut.txt"
  : > "$list"
  while read -r k id viewport seconds cuts start; do
    [ "$k" = scene ] || continue
    case ",$cuts," in *",$cut,"*) echo "file '$out/$id.mp4'" >> "$list" ;; esac
  done <<< "$plan"
  ffmpeg -nostdin -loglevel error -y -f concat -safe 0 -i "$list" -an \
    -c:v libx264 -profile:v high -pix_fmt yuv420p -preset veryslow -crf 28 -r 30 \
    -movflags +faststart "$media/$file"
done <<< "$plan"

poster="$(awk '$1 == "poster" {print $2}' <<< "$plan")"
ffmpeg -nostdin -loglevel error -y -ss 13 -i "$out/check-in.mp4" -frames:v 1 -q:v 4 "$media/$poster"
ls -l "$media"
