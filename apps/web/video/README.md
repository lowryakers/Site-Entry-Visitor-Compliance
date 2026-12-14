# "See how it works" (decision 0050)

A muted walk-through on the front page, recorded from the real app with sample
data, framed (a plain phone, a browser window) and with its English lines on
screen. Two cuts, both recorded from the same `scenes.ts`, each in two shapes,
wide 1920×1080 for desktops and tall 1080×1350 for phones:

- `how-it-works-v3.mp4`, `how-it-works-tall-v3.mp4`: all five scenes, recorded with scheduling on (setup, a phone check-in with a
  health stop, On site, the auditor export, and booking a delivery, recorded
  as two clips: the phone booking, then the staff Schedule).
- `how-it-works-core-v3.mp4`, `how-it-works-core-tall-v3.mp4`: the first four, recorded separately with
  scheduling off, so the staff screens show no Schedule tab and Setup no
  Scheduling section. The front page shows this one while scheduling is off
  for customers (`SCHEDULING_ENABLED`), so it never advertises booking.

Both run at a fixed, made-up moment, Friday, December 11, 2026, 10:00 AM in
Denver, for the database, the API and the browser alike.

Files land in `apps/web/public/media/` and are served from our own origin.

## What is where

- `scenes.ts`: the single source of truth. Each scene's steps, its length, its
  English and Spanish captions, and which cuts it is in.
- `record.sh` (`pnpm video:record`): starts a Postgres of its own on the fixed
  clock, records the full cut (scheduling on), then the core cut (scheduling
  off), then runs `assemble.sh`, and stops the Postgres.
- `record.ts`: the Playwright run for one cut (`VIDEO_CUT=full|core`,
  `playwright.config.ts` here), against the browser tests' own servers and
  seeded database (`scripts/e2e-seed.ts`). Each scene is recorded on its own,
  phone scenes at 390×844 and staff scenes at 1280×800, into `.out/<cut>/`.
- `generate.ts`: writes the four caption tracks and the front page's
  transcript (`apps/api/src/site/how-it-works.gen.ts`) from `scenes.ts`.
  `record.ts` runs it; run it alone when only a caption changed.
- `assemble.sh` → `assemble.ts`: draws the background, the frames and a caption
  card per English line in Chromium (the site's own font), then builds both cuts
  in both shapes with the system's ffmpeg (silent, kept in
  `.out/<cut>/<shape>/video.mp4`), and a poster per shape. Then the sound.
- `audio.ts`: the sound for each cut, the same for both shapes. An English
  voiceover read by Kokoro from the spoken lines (one clip per line, at its
  cue), a soft pad made in code, mixed with the music ducked under the voice
  and set to -16 LUFS, then muxed onto the silent video with `-c:v copy` (the
  pictures are not re-encoded) into `public/media/`. `assemble.sh --audio-only`
  remakes only the sound, from the pictures already in `.out/`;
  `--audio-from-mp4` from the previous version's committed files.

## The voice

The voiceover is Kokoro-82M v1.0, voice `af_heart`, run offline through
kokoro-onnx (`tts-kokoro.py`). It reads each scene's spoken lines (`voice` in
`scenes.ts`), not the cards drawn in the pictures; the caption tracks and the
page's transcript are the same spoken lines.

Licences (decision 0050): the model and its voices are Apache-2.0
(hf.co/hexgrad/Kokoro-82M; trained on permissive or non-copyrighted audio per
its model card; the American English voices carry no CC BY attribution).
kokoro-onnx is MIT. The espeak-ng phonemizer it uses is GPL, but it runs only
here, at build time, and ships nothing. No attribution is needed in the
product.

Everything is pinned, and `audio.ts` stops the build on any mismatch:
kokoro-onnx 0.6.1, onnxruntime 1.32.0, and the two model files from
https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0:

| File               | sha256                                                             |
| ------------------ | ------------------------------------------------------------------ |
| `kokoro-v1.0.onnx` | `7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5` |
| `voices-v1.0.bin`  | `bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d` |

```bash
python3 -m venv ~/.kokoro && ~/.kokoro/bin/pip install kokoro-onnx==0.6.1 onnxruntime==1.32.0
curl -L -o ~/.kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -L -o ~/.kokoro/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
export KOKORO_PY=~/.kokoro/bin/python KOKORO_MODEL=~/.kokoro/kokoro-v1.0.onnx KOKORO_VOICES=~/.kokoro/voices-v1.0.bin
```

Each line starts 0.15 s after its cue and must end at least 0.25 s before the
cue does. A line may be sped up to 1.15x; one that still would not fit stops
the build and is named: shorten it or lengthen the scene in `scenes.ts`.

**Only the sound changed?** Bump `MP4_VERSION` in `scenes.ts`, run
`node video/generate.ts` (the caption tracks and transcript), then
`bash video/assemble.sh --audio-from-mp4`. It takes each picture from the
previous version's committed file (`-map 0:v:0 -c:v copy`, relabelled H.264
level 4.1), adds the new soundtrack with `-movflags +faststart`, and writes the
new files. Then delete the previous version's mp4s and caption tracks.

## Re-recording when screens change

About 5 minutes in all: 2 to record, 2 to encode, 1 to check.

1. Edit `scenes.ts` if a step or caption changed, and bump `VERSION` (and
   `MP4_VERSION`, for the video files). Every file name carries `-vN`, and
   browsers keep them for a year, so a new file needs a new name.
2. `pnpm video:record`. Linux, with the PostgreSQL server binaries, ffmpeg
   and libfaketime installed (`apt-get install ffmpeg faketime`), and Kokoro
   set up (above). It records both cuts, regenerates the captions and
   transcript, and assembles, sound included.
3. After a new recording, `assemble.ts` stops until each clip's blank start
   and any loading screen are measured again (its `CLEAN` table holds each
   clip's length, where its first painted screen is, and any "Loading..."
   stretch over 0.2 s). Print each frame's time and detail with
   `ffmpeg -v error -i .out/full/setup.webm -vf "entropy,metadata=print:file=-" -f null -`,
   look at the frames around any low value, and update `CLEAN`.
4. Check the sizes. Each cut should be under 8 MB
   (`ffprobe -v error -show_entries format=duration,size -of default=nw=1 file.mp4`).
   Check the sound: one AAC stereo track, about -16 LUFS, true peak at or
   under -1.5 dBTP
   (`ffmpeg -i file.mp4 -map 0:a -af ebur128=peak=true -f null -`; the video
   test checks the track). Watch and listen to both cuts once.
5. Delete the previous version's files from `public/media/`.
6. Commit the new files and `how-it-works.gen.ts`. The front page reads its
   file names from it, so the home page references follow on their own. The
   site test fails if the transcript no longer matches `scenes.ts`.
