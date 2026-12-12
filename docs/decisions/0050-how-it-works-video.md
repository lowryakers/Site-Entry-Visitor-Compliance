# 0050 A "See how it works" video on the front page

**Status: Proposed.** For the owner to accept.

**Problem:** "Three steps. No binder." says what Entrisa does. A minute of the
real thing, on a phone and on a desk, shows it.

**Decided:**

- **Recorded from the product, not drawn.** A Playwright run against the
  browser tests' own servers and seeded database, sample data only, with
  scheduling on locally. Each scene is recorded with Playwright's video, which
  keeps the real motion of typing, taps and scrolling. A screenshot sequence
  would give still frames. Phone scenes are 390×844, staff scenes 1280×800.
- **One source of truth.** `apps/web/video/scenes.ts` holds each scene's steps,
  length, English and Spanish captions, and cuts. The caption tracks and the
  front page's transcript are generated from it, and a test fails if the
  transcript drifts.
- **Two cuts, one recording.** All five scenes (75 seconds; booking is two
  clips, the phone and then the staff Schedule), and the first four (60
  seconds) without booking. The front page shows the core cut while
  `SCHEDULING_ENABLED` is off, and never advertises booking to visitors while
  it is off for customers.
- **Sample data only.** The recorded site is "Sample Foods", with a made-up
  wordmark drawn in the site's own plain style (a flat rounded square, a white
  leaf, the name in the heading face) and a sample brand color; no real
  company's name or mark.
- **Encoding.** ffmpeg (the system's; no npm wrapper) composes 1280×720 at 30
  fps: phone scenes centred on the brand ink background, staff scenes scaled.
  Then H.264 High, yuv420p, CRF 28, `+faststart`, no audio track, and a JPEG
  poster from the check-in scene. Sizes are in the PR.
- **On the page.** Right after "Three steps. No binder.": a native `<video
controls playsinline muted preload="none">` with a poster and no autoplay.
  Nothing plays or downloads until someone presses play, so reduced motion is
  respected by default. It has English (default) and Spanish caption tracks,
  the full transcript in a `<details>`, and a link to the file. No script.
- **No CSP change.** `default-src 'self'` already covers media and caption
  tracks (`media-src` falls back to it) and `img-src 'self'` covers the poster.
  A test holds the policy to today's string.
- **Served from our origin.** `media/*-vN.(mp4|vtt|jpg|webp)` is cached for a
  year, like the other versioned files. Range requests answer 206, which
  Safari needs, and captions are `text/vtt`.
- **Re-recording.** `pnpm video:record`, bump the version, check the sizes
  (`apps/web/video/README.md`).

**Rollback:** remove the section and the files; nothing else reads them.
