# 0050 A "See how it works" video on the front page

**Status: Proposed.** For the owner to accept.

**Problem:** "Three steps. No binder." says what Entrisa does. A minute of the
real thing, on a phone and on a desk, shows it.

**Decided:**

- **Recorded from the product, not drawn.** A Playwright run against the
  browser tests' own servers and seeded database, sample data only. Each scene is recorded with Playwright's video, which
  keeps the real motion of typing, taps and scrolling. A screenshot sequence
  would give still frames. Phone scenes are 390×844, staff scenes 1280×800.
- **One source of truth.** `apps/web/video/scenes.ts` holds each scene's steps,
  length, English and Spanish captions, and cuts. The caption tracks and the
  front page's transcript are generated from it, and a test fails if the
  transcript drifts.
- **Two cuts, two recordings, one `scenes.ts`.** The full cut, all five scenes
  (75 seconds; booking is two clips, the phone and then the staff Schedule), is
  recorded with scheduling on. The core cut, the first four (60 seconds), is
  recorded with scheduling off, as customers have it today, so its staff
  screens show no Schedule tab and Setup no Scheduling section. The front page
  shows the core cut while `SCHEDULING_ENABLED` is off, and never advertises
  booking to visitors while it is off for customers.
- **A fixed, daytime clock.** Every recording runs at one made-up moment,
  Friday, December 11, 2026, 10:00 AM in Denver: the database, the API and the
  browser share that clock (libfaketime for the first two, Playwright's clock
  for the browser, which also runs in the Denver time zone). Passes, On site and
  the Schedule show a working morning whenever it is recorded. The database is
  a Postgres of its own for the recording, never the one the tests use.
- **Sample data only.** The recorded site is "Sample Foods", with a made-up
  wordmark drawn in the site's own plain style (a flat rounded square, a white
  leaf, the name in the heading face) and a sample brand color; no real
  company's name or mark. The carrier is "Sample Freight Co.".
- **Framed, with the words on screen (version 3).** Each scene sits in a device
  frame on a soft brand background: phone scenes in a plain phone (an even
  bezel and rounded corners, no notch or maker's marks), staff scenes in a
  browser window showing `app.entrisa.com`. Scenes crossfade (0.5 s) at the
  same times as before. Each English line from `scenes.ts` is burned in as a
  card in the brand's ink and font, white on ink (about 16:1), at least 4% of
  the frame's height, at its caption time, so the video reads with the sound
  off on any screen. In the wide shape a phone scene's phone fills the height
  and its card (76px) sits beside it, so both read on a phone held sideways
  (about 844px wide); a staff scene's card (62px) is a lower third, above
  where a desktop player's controls appear. In the tall shape the card sits
  at the top, because a phone player's controls cover the bottom quarter
  whenever it is paused or tapped, and the staff window is as wide as the
  frame, centred under it. Every scene opens on its screen: the blank and
  "Loading..." frames each recording starts with, and any later loading
  screen over 0.2 s, are left out (`CLEAN` in `assemble.ts`, measured frame by
  frame, and checked against each recording's length so a new recording
  can't use stale cuts). The opening card is there from the first frame. The
  frames and cards are drawn in Chromium
  with the site's own font; ffmpeg stacks them (`apps/web/video/assemble.ts`).
- **Two shapes per cut.** Wide 1920×1080 for desktops, and tall 1080×1350
  (4:5) for phones held upright, where the phone frame fills most of the
  height and staff screens show scaled in their window under the text. Same scenes, same
  timing. H.264 High (labelled level 4.1), yuv420p, CRF 28, `+faststart`,
  and a JPEG poster per shape from the check-in scene. Sizes are in the PR.
- **Sound (video files version 4).** An English voiceover and soft music,
  added without re-encoding the pictures: the decoded frames of each `-v4`
  file are identical to its `-v3` file (md5 in the PR). The same sound for
  both shapes of a cut. Made by `apps/web/video/audio.ts`.
  - **Voice:** Piper (offline text-to-speech, v1.9.1) with the voice
    `en_US-ljspeech-high`, from
    https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/high
    (sha256 pinned in `audio.ts`). The model is MIT-licensed (the
    `rhasspy/piper-voices` repository); it was trained on the LJ Speech
    dataset (https://keithito.com/LJ-Speech-Dataset/), which is in the public
    domain. Both allow commercial use. Piper itself is GPL-3.0 and uses
    espeak-ng (GPL-3.0) to turn text into phonemes; they run only when
    building, and their licences do not reach the audio they make. Voices
    whose data was non-commercial (hfc_female, CC BY-NC-SA) or unclear (amy,
    lessac) were passed over.
  - **What it says:** each English caption line from `scenes.ts`, one clip per
    line, starting at its cue, read slightly slower than the voice's own pace
    (length scale 1.08). Each must end 0.25 s before its caption does; a clip
    may be sped up to 1.15×, and a line that still would not fit stops the
    build. None needed speeding up.
  - **Music:** made in code, no third-party files: a slow I–vi–IV–V pad in C
    major from detuned sine chords (8 s each, crossfaded), softened and given
    a little space, with no drums and no melody. The same every build. It
    fades in over 1 s and out over 2 s.
  - **Mix:** the music is 18 dB under the voice while it speaks and 10 dB
    under between lines (volume automation, ramped over 0.3 s), then the
    whole mix is set to −16 LUFS integrated with true peaks at or below −1.5
    dBTP (two-pass loudnorm, 1.5 dB of headroom for AAC's overshoot).
    AAC-LC, 48 kHz stereo, 128 kb/s. Measured results are in the PR.
- **On the page.** Right after "Three steps. No binder.": one native `<video
controls playsinline preload="none" hidden>` that names no file. It carries
  the two shapes' addresses in `data-tall` and `data-wide`, and its labels in
  both languages. `/site/video-v4.js` (deferred, same origin) puts a real play
  button over the poster, labelled in the page's language ("Play the video",
  88px). On a press, inside the press itself as iOS Safari needs, it picks the
  shape with `matchMedia('(max-width:640px)')`, sets `playsInline`, `preload =
'auto'`, `muted = false`, sets the video's `src` directly (no `<source>`, no
  `load()`), shows the player and calls `play()`. With sound: the press allows
  it; if a browser still refuses (`NotAllowedError`) it plays muted, and the
  captions are on screen. Version 3 added a `<source>` and called `load()`,
  and on a real iPhone the video then sat at 0:00 with its buffer full; the
  file itself played in Safari. If the video has not started 5 s after the
  press, or fails, the player shows "The video did not start here." with a
  link, "Open the video (MP4)", to the file itself, and the reason goes to the
  console. A browser can only fetch what the page names, so none fetches a
  video before play, nor the other shape at all: WebKit does not keep to
  `preload="none"`, so a player with a source would fetch it on load. Without
  JavaScript, a `<noscript>` player has the wide file, and the transcript links
  to it. A phone held sideways is wider than 640px and gets the wide shape,
  which is laid out for it. The player is never taller than the screen below
  the site's header, so held sideways it shows whole, controls included. The
  poster is one `<picture>` behind the player (its `<source media>` picks the
  tall or wide JPEG), and the video carries a clear one-pixel inline poster,
  so once it plays it never shows the dark box browsers paint for a video with
  no poster. Nothing plays until someone presses play (so reduced motion is
  respected). Browser tests, in Chromium and in the iPhone's WebKit, check:
  - one poster and no video before play, then one file of the right shape,
    at 390×844, 844×390 and 1280×800;
  - the press starts it with `src` set and no `<source>`, and nothing refused;
  - a refused sound plays muted;
  - a refused or failed start shows the link within 6 s;
  - the wide file plays with JavaScript off.

  English and Spanish caption tracks stay for screen readers and for Spanish,
  with neither on by default: the English is already in the picture and would
  show twice. The full transcript is in a `<details>`.

- **No CSP change.** `default-src 'self'` already covers media and caption
  tracks (`media-src` falls back to it) and `img-src 'self' data:` covers both posters.
  A test holds the policy to today's string.
- **Served from our origin.** `media/*-vN.(mp4|vtt|jpg|webp)` is cached for a
  year, like the other versioned files. Range requests answer 206, which
  Safari needs, a range past the end answers 416 with the file's length, and
  captions are `text/vtt`.
- **Re-recording.** `pnpm video:record`, bump the version, check the sizes
  (`apps/web/video/README.md`). The video files are version 4 (`-v4`, with
  sound); posters and captions are still version 3, unchanged.

**Rollback:** remove the section and the files; nothing else reads them.
