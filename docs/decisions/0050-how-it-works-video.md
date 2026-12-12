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
- **Sound (video files version 5).** An English voiceover and soft music,
  added without re-encoding the pictures: each `-v5` file carries its `-v4`
  file's video stream unchanged (md5 in the PR). The same sound for both
  shapes of a cut. Made by `apps/web/video/audio.ts`.
  - **Voice:** Kokoro-82M v1.0, voice `af_heart` (chosen by the owner), run
    offline through kokoro-onnx 0.6.1 with onnxruntime 1.32.0
    (`apps/web/video/tts-kokoro.py`). The model and voices files come from
    https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0,
    and their sha256 and the package versions are pinned: a mismatch stops
    the build. Licences: the model and its voices are Apache-2.0
    (hf.co/hexgrad/Kokoro-82M), trained on permissive or non-copyrighted audio
    per its model card, and the American English voices carry no CC BY
    attribution. kokoro-onnx is MIT. The espeak-ng phonemizer is GPL, but it
    runs only at build time and ships nothing. No attribution is needed in
    the product. Version 4 used Piper with `en_US-ljspeech-high`.
  - **What it says:** each scene's spoken lines (`voice` in `scenes.ts`), in
    English, separate from the cards drawn in the pictures, which do not
    change. One clip per line, starting 0.15 s after its cue and ending at
    least 0.25 s before the cue does; a clip may be sped up to 1.15×, and a
    line that still would not fit stops the build. None needed speeding up.
    The caption tracks (`-v5.vtt`, English and Spanish) and the page's
    transcript are these same spoken lines. The Spanish ones await a native
    speaker's read.
  - **Music:** made in code, no third-party files: a slow I–vi–IV–V pad in C
    major from detuned sine chords (8 s each, crossfaded), softened and given
    a little space, with no drums and no melody. The same every build. It
    fades in over 1 s and out over 2 s.
  - **Mix:** the music is 18 dB under the voice while it speaks and 10 dB
    under between lines (volume automation, ramped over 0.3 s), then the
    whole mix is set to −16 LUFS integrated with true peaks at or below −1.5
    dBTP (two-pass loudnorm, 1.5 dB of headroom for AAC's overshoot).
    AAC-LC, 48 kHz stereo, 128 kb/s. Measured results are in the PR.
- **On the page (version 5).** Right after "Three steps. No binder.": one
  visible, plain `<video controls playsinline preload="metadata">` with two
  `<source>`s, the wide file first with `media="(min-width:641px)"` and the
  tall one second with no query. A browser that honours the query (Safari, or
  any phone under 641px) takes the tall file there; one that ignores it takes
  the wide one. Either way it fetches one shape, and the visitor's own tap on
  the native play control starts it. No script calls `play()`. Why: on a real
  iPhone, versions 3 and 4 never started. Both kept the player hidden
  (`display:none`) and gave it its file and called `play()` from our button's
  click; v3 sat at 0:00, and v4 caught the failure and showed its fallback at
  once. The same file played when opened directly, and the server's answers
  were clean (206 for a range, the right `Content-Range`, `video/mp4`, no
  compression, 416 past the end). So the start path was ours, and plain markup
  with the browser's own control removes it. It also works without
  JavaScript, so there is no `<noscript>` copy.

  `/site/video-v5.js` (deferred, same origin) only watches. If the video fails
  (a media error, or no source it can use), or a press of play has not
  started it 8 s later, it fills the live region under the player
  (`.how-status`, `role="status"`) with "The video did not start here.", a link
  to open the file itself, and a short code saying why (also on the player as
  `data-start-error`), so a visitor can report it. It empties the region if
  the video starts late, and never reacts to an abort. It also checks once at start, since a fast 404 can fail before a deferred script runs (seen in WebKit): an error shows at once, and "no source" if it still holds 1.5 s later (a player reports it for an instant while choosing). While empty the region
  stays in the accessibility tree, only out of sight.

  The player is never taller than the screen below the site's header. The
  poster is one `<picture>` behind the player (its `<source media>` picks the
  tall or wide JPEG by the same width), and the video carries a clear
  one-pixel inline poster. Nothing plays until someone presses play (so
  reduced motion is respected). Browser tests, in Chromium and the iPhone's
  WebKit, check:
  - before any play, the only video asked for is the tall one at 390×844 and
    the wide one at 1280×800;
  - it plays, and the live region stays empty;
  - a video that cannot load shows the link within 2 s;
  - a press that does not start it shows the link at about 8 s, and the link
    goes once it plays;
  - an abort never shows it.

  English and Spanish caption tracks stay for screen readers and for
  Spanish, with neither on by default: the English is in the voiceover and on
  the cards. The full transcript is in a `<details>`.

- **No CSP change.** `default-src 'self'` already covers media and caption
  tracks (`media-src` falls back to it) and `img-src 'self' data:` covers both posters.
  A test holds the policy to today's string.
- **Served from our origin.** `media/*-vN.(mp4|vtt|jpg|webp)` is cached for a
  year, like the other versioned files. Range requests answer 206, which
  Safari needs, a range past the end answers 416 with the file's length, and
  captions are `text/vtt`.
- **Re-recording.** `pnpm video:record`, bump the version, check the sizes
  (`apps/web/video/README.md`). The video files and caption tracks are
  version 5 (`-v5`); the posters are still version 3, unchanged.

**Rollback:** remove the section and the files; nothing else reads them.
