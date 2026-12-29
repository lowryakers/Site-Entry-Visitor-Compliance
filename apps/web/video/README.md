# "See how it works" (decisions 0050, 0116, 0118, 0121)

A walk-through on the front page, recorded from the real app with sample
data, in one style from start to finish (version 6 of the look): a hook
("Still signing visitors in on a clipboard?"), the kinetic-type opener's first
beat, then one shot per spoken line, each a short headline in big Bricolage
Grotesque beside (wide) or over (tall) the screen, cropped tight in a floating
card with a Sunset Orange ring on what the headline's orange phrase names, two
type-only beats, the wrap ("Every visit, signed and in one place."), and the
end card. Every headline but the opener's starts at one anchor. No
spoken words are drawn: they are in the caption tracks. Two cuts, both
recorded from the same `scenes.ts`, each in two shapes, wide 1920×1080 for
desktops and tall 1080×1350 for phones:

- `how-it-works-v11.mp4`, `how-it-works-tall-v11.mp4`: all five scenes, recorded with scheduling on (setup, a phone check-in with a
  health stop, On site, the auditor export, and booking a delivery, recorded
  as two clips: the phone booking, then the staff Schedule).
- `how-it-works-core-v11.mp4`, `how-it-works-core-tall-v11.mp4`: the first four, recorded separately with
  scheduling off, so the staff screens show no Schedule tab and Setup no
  Scheduling section. The front page shows this one while scheduling is off
  for customers (`SCHEDULING_ENABLED`), so it never advertises booking.
- `how-it-works-poster-v7.jpg`, `how-it-works-poster-tall-v7.jpg`: the pass,
  from the full cut's check-in scene. The caption tracks are
  `how-it-works(-core)-captions-(en|es)-v11.vtt`.

Both run at a fixed, made-up moment, Friday, December 11, 2026, 10:00 AM in
Denver, for the database, the API and the browser alike.

Files land in `apps/web/public/media/` and are served from our own origin.

## What is where

- `scenes.ts`: the single source of truth. Each scene's steps (with a `mark`
  for each shot), its English and Spanish spoken lines, one shot per line
  (`opener`, `screen` with a headline and a mark, or a type-only `type` beat),
  and which cuts it is in. `timeline(cut)` times every cut from the voice:
  each line lasts as long as its measured clip and has a shot of its own. A
  screen shot opens 0.3 s before its line's first word and holds 1.5 s past
  its line (the push-in still moving); a type-only beat or the opener opens on
  its first word and holds 0.85 s; the end card starts 1.0 s after the wrap's
  line (`TIMING`). The API's video test fails if a lead-in is outside 0.25 to
  0.35 s, a screen's hold outside 1.4 to 1.6 s or a type beat's outside 0.8
  to 1.0 s.
- `frame.ts`: where the headlines sit (`ANCHOR`, one top-left for every
  headline but the opener's) and the push-in (`zoomAt`, `zoomCorners`), as
  pure functions the API's video test checks.
- `spoken.gen.ts`: each spoken line's measured length, written by
  `measure.ts` (Kokoro). Run `node video/measure.ts` whenever a spoken line,
  the voice or its speed changes; a line it has not measured stops
  everything.
- `record.sh` (`pnpm video:record`): starts a Postgres of its own on the fixed
  clock, records the full cut (scheduling on), then the core cut (scheduling
  off), then runs `assemble.sh`, and stops the Postgres.
- `record.ts`: the Playwright run for one cut (`VIDEO_CUT=full|core`,
  `playwright.config.ts` here), against the browser tests' own servers and
  seeded database (`scripts/e2e-seed.ts`). Each scene is recorded on its own,
  phone scenes at 390×844 and staff scenes at 1280×800, into `.out/<cut>/`,
  and each `mark` (when the shot's screen is ready, the box its ring goes
  round and the box its card is cropped to) into `.out/<cut>/marks.json`.
  After each mark the screen holds still for `HOLD`, longer than any shot.
- `generate.ts`: writes the four caption tracks and the front page's
  transcript (`apps/api/src/site/how-it-works.gen.ts`) from `scenes.ts`.
  `record.ts` runs it; run it alone when only a caption changed.
- `assemble.sh` → `assemble.ts`: draws the canvas (warm white, the grid, the
  corner dots, the header bar), the opener, each shot (its headline at the
  anchor, rising in word by word, 60 ms apart; its screen from the mark,
  cropped, in the floating card or a plain phone frame, pushed in from 1.00 to
  1.04 with sub-pixel motion; the ring),
  the type-only beats and the end card in Chromium (the site's own font and
  logo), then builds both cuts in both shapes with the system's ffmpeg
  (silent, kept in `.out/<cut>/<shape>/video.mp4`), a poster per shape, and a
  contact sheet per cut and shape for review (`.out/contact-<cut>-<shape>.png`,
  never committed). Then the sound.
- `audio.ts`: the sound for each cut, the same for both shapes. An English
  voiceover read by Kokoro from the spoken lines (one clip per line, laid at
  its line's start), a soft pad made in code, mixed with the music ducked
  under the voice and set to -16 LUFS, then muxed onto the silent video with
  `-c:v copy` (the pictures are not re-encoded) into `public/media/`.
  `assemble.sh --audio-only` remakes only the sound, from the pictures already
  in `.out/`; `--audio-from-mp4` from the previous version's committed files.

## The voice

The voiceover is Kokoro-82M v1.0, voice `af_heart`, run offline through
kokoro-onnx (`tts-kokoro.py`). It reads each scene's spoken lines (`voice` in
`scenes.ts`), not the cards drawn in the pictures; the caption tracks and the
page's transcript are the same spoken lines.

Licences (decision 0050): the model and its voices are Apache-2.0
(hf.co/hexgrad/Kokoro-82M; trained on permissive or non-copyrighted audio per
its model card; the American English voices carry no CC BY attribution).
kokoro-onnx is MIT. The espeak-ng phonemizer it uses is GPL, but it runs only
here, at build time, and ships nothing; so does praat-parselmouth (Praat,
GPL-3.0), which reshapes the hook's pitch. No attribution is needed in the
product.

**A line Kokoro reads wrong** (`READING` in `scenes.ts`): the hook is a
question, but Kokoro reads "…on a clipboard?" falling, its "-board" creaky,
whatever the punctuation (decision 0121 has the takes and their pitch). So it
is read from Kokoro's own phonemes with "-board" stressed, and `tts-kokoro.py`
reshapes the pitch of "clipboard" alone to rise (Praat's PSOLA: overlap-add,
formants kept, length unchanged), about 21% over the rest of the line. The
caption tracks and the transcript keep the line as written. A new reading:
`node video/measure.ts`.

Everything is pinned, and `audio.ts` stops the build on any mismatch:
kokoro-onnx 0.6.1, onnxruntime 1.32.0, praat-parselmouth 0.4.7, and the two model files from
https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0:

| File               | sha256                                                             |
| ------------------ | ------------------------------------------------------------------ |
| `kokoro-v1.0.onnx` | `7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5` |
| `voices-v1.0.bin`  | `bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d` |

```bash
python3 -m venv ~/.kokoro && ~/.kokoro/bin/pip install kokoro-onnx==0.6.1 onnxruntime==1.32.0 praat-parselmouth==0.4.7
curl -L -o ~/.kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -L -o ~/.kokoro/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
export KOKORO_PY=~/.kokoro/bin/python KOKORO_MODEL=~/.kokoro/kokoro-v1.0.onnx KOKORO_VOICES=~/.kokoro/voices-v1.0.bin
```

Kokoro reads at speed 1.0 (`SPEED` in `audio.ts`): af_heart already reads at
about 220 words a minute. Each line's clip is laid at its line's start in the
timeline, never sped up, and the timeline is built from these same clips'
lengths (`spoken.gen.ts`): a clip that is no longer the length measured stops
the build. A new spoken line, voice or speed: `node video/measure.ts` first.

**Only the pictures changed?** (a new look, the same voice and timing) Bump
`VERSION` and `MP4_VERSION`, record, then `bash video/assemble.sh --sound-from-mp4`. It
draws the new pictures and copies each cut's sound from the previous
version's committed file as it is (`-map 1:a:0 -c:a copy`), so no Kokoro is
needed; it stops if the new pictures are not as long as the old file. Then
delete the previous version's files. Version 7 was made this way; version 8
was not (its timing is new). Version 11 was (logo v2 over version 10's sound).

**Only the wide shots changed?** (a closer crop, the same timing) Record,
then `node video/assemble.ts --wide-only`. It draws the wide cuts only and
muxes each with the sound of its own committed file, copied as it is; the
tall files and the posters are left as they are, byte for byte. The names
need no new version if the files are not on main yet.

**Only the sound changed?** Bump `MP4_VERSION` in `scenes.ts`, run
`node video/generate.ts` (the caption tracks and transcript), then
`bash video/assemble.sh --audio-from-mp4`. It takes each picture from the
previous version's committed file (`-map 0:v:0 -c:v copy`, relabelled H.264
level 4.1), adds the new soundtrack with `-movflags +faststart`, and writes the
new files. Only if the timing is unchanged: a new length of any line means
new pictures. Then delete the previous version's mp4s and caption tracks.

## The look (version 6 of the pictures, decisions 0118 and 0121)

- **Canvas:** `#F6F4EF` with a 40 px grid in `rgba(11,59,60,0.05)`, three
  dots (`#0B3B3C`, `#135557`, `#FF6B35`) in two corners, and a header bar:
  the Entrisa logo left, HOW IT WORKS right. As in version 4.
- **Opener:** version 4's opener (`opener()`, unchanged), shown up to the
  second spoken line's first word: its first beat, "Getting set up / takes a
  few minutes.", key phrase in `#C84314` at display size only (4.48:1 on the
  canvas). If the first line's words or timing change, retime `opener()`.
- **Hook:** the first beat, before the opener: "Still signing visitors in on
  a **clipboard**?", a type-only beat (below).
- **Shots:** one per spoken line, cut on its first word, with no fades. The
  headline (scenes.ts, `**…**` marks the key phrase) starts at one anchor
  (`frame.ts`, `ANCHOR`): the same left edge and top line in every shot, left
  in the wide shape (104 px) and on top in the tall one (96 px; about 23 px
  of cap height on a phone 390 px wide), left-aligned, growing down, never
  centred. Every headline of a shape is set at one size, the largest at which
  all of them fit, Deep Teal with the key phrase in `#C84314` (display size
  only). Its words rise
  in 60 ms apart, like the site's hero. The screen is the recording from its
  mark, cropped to the mark's frame box with a margin, in a card of 24 px
  corners and a soft shadow, at the same place in every shot (right, or
  under the headline); phone screens in a plain phone frame. Every screen is
  pushed in from 1.00 to 1.04 over its shot, eased in and out, with sub-pixel
  motion: the crop scaled to twice the card, a window of it taken by ffmpeg's
  `perspective` (cubic, every frame, corners from `zoomCorners`, never
  rounded), then halved. Never `scale` to a rounded size or `zoompan` at the
  card's size: both step by whole pixels. A shot can name a `wideMark`
  for the wide shape only: the same ring on the same element, cropped closer,
  from the scene's own short recording in a 600 px window (`wide` in
  `scenes.ts`, `<id>-wide.webm`), where the part is narrow enough to show
  larger in the card (On site, the audit export), so their text reads at 1920. A window resized in the middle of a recording is not reliably
  recorded, so these are clips of their own. The ring (`#C84314`, 5.0:1 on
  the app's white; a softer `#FF6B35` halo pulses out once, as decoration)
  pops in with the headline round the mark's focus box.
- **Type-only beats:** the hook, "No clipboard.", "Download. Hand it over."
  and the wrap are words on the canvas instead, in the opener's look (its
  three lead dots, its lines sliding up one after another) but at the
  headline anchor and size, so they sit where every headline does.
- **Wrap:** "Every visit, **signed** and in one place.", the last line,
  held 1.0 s, then the end card.
- **End card** (last 3.5 s, `TIMING.endCard`, `endCard()`, unchanged): a
  right-to-left wipe led by a Sunset Orange band, the Entrisa mark, the
  headline with "accounted for." in `#C84314`, and an `entrisa.com` pill
  (white on `#C84314`, 4.92:1). It starts 1.0 s after the wrap's line.

## A clip in the floating card (a customer testimonial)

To add a 15-second testimonial, put its file in `video/clips/` (git-ignored;
keep the original with the customer's written permission, outside the
repository) and add one entry to `SCENES` in `scenes.ts`:

```ts
{
  id: 'testimonial-sample-dairy',
  cuts: ['full', 'core'],
  clip: { file: 'testimonial-sample-dairy.mp4', width: 1080, height: 1350, seconds: 15, sound: true },
  voice: { en: ['What they say, word for word.'], es: ['Lo que dice, palabra por palabra.'] },
  shots: [{ kind: 'clip', headline: 'We stopped **chasing paper**.' }],
},
```

It is not recorded (`record.ts` skips it). Its shots show the clip whole in
the card, one after another, with no ring, and with `sound: true` its own
sound takes the voiceover's place for the scene (`clipSound` in `audio.ts`:
matched to the voice's loudness, the music ducked under it), its lines
sharing its `seconds`, while `voice` is its words for the caption tracks and
the transcript. A new scene changes the timing: make the sound again
(`pnpm video:record` with Kokoro), not `--sound-from-mp4`.

## Re-recording when screens change

About 10 minutes in all: 3 to record, 6 to draw and encode, 1 to check.

1. Edit `scenes.ts` if a step, line or headline changed (a spoken line: run
   `node video/measure.ts`), and bump `VERSION` (and `MP4_VERSION`, for the
   video files, and `CAPTIONS_VERSION` if the timing changed). Every file name carries `-vN`, and
   browsers keep them for a year, so a new file needs a new name.
2. `pnpm video:record`. Linux, with the PostgreSQL server binaries, ffmpeg
   and libfaketime installed (`apt-get install ffmpeg faketime`), and Kokoro
   set up (above). It records both cuts, regenerates the captions and
   transcript, and assembles, sound included.
3. Look at the contact sheets (`.out/contact-<cut>-<shape>.png`): one frame
   per shot, its headline and ring both in, plus the opener and the end
   card. Each shot opens on its mark, so no blank or loading frame needs
   measuring; a shot longer than its screen holds still stops the build.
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
