# 0059 The "See how it works" video: one file, chosen by the page's script

**Supersedes** the player markup in decision 0050 (version 5). Everything else
in 0050 stands: the two shapes, the captions, the poster, no script calling
`play()`, the 8-second watchdog.

**Problem.** On a real iPhone (live entrisa.com, video v5) the player showed
"The video did not start here. Code: no-source", although the video was fine.
The `<video>` had two `<source>`s, the wide one first with
`media="(min-width:641px)"`. On a phone Safari skips that source and fires an
`error` event at it, then reports `networkState === NETWORK_NO_SOURCE` for a
moment while it moves on to the tall one. `video-v5.js` listened for `<source>`
errors in the capture phase and showed "no-source" right then, over a video
that was still loading. Choosing sources by media query is also fragile on iOS.

**Decided (version 6):**

- **No `<source>` children, no `media` attribute.** The `<video>` carries
  `data-src-wide` and `data-src-tall` and no `src`. `/site/video-v6.js` picks
  one file before anything loads: the tall one when
  `matchMedia('(max-width:640px)')` matches, the wide one otherwise, and sets
  `video.src`. Controls, `playsinline`, `preload="metadata"` and both caption
  tracks stay. No script calls `play()`.
- **Not an inline script.** The brief asked for a tiny inline script right
  after the `<video>`. The Content Security Policy is `script-src 'self'`
  (decisions 0030, 0043, 0046), so an inline script would be blocked in every
  browser, and the video would get no file at all. The choice is made in the
  deferred, same-origin `video-v6.js`, which runs before `DOMContentLoaded`.
  Nothing is fetched before it runs (a browser test checks the order).
- **A new file name, `video-v6.js`.** Site scripts are cached as immutable for
  a year. Editing `video-v5.js` in place would leave phones that already have it
  running the old watcher against the new markup, which has no source, so the
  video would never load. `video-v5.js` stays for now, for pages cached in the
  five minutes around the deploy.
- **Without JavaScript** a `<noscript>` player plays the wide file, and a
  `<noscript>` style hides the source-less one.
- **The watcher.** The capture-phase "no-source" check on `<source>` errors is
  gone (there are no sources to hear from). "no-source" shows only if, 3 s after
  the script runs, `networkState === NETWORK_NO_SOURCE`, `readyState === 0`,
  and `video.error` is set or `currentSrc` is empty. `media-error-N` and the 8 s
  stalled-after-play watchdog stay. "Open the video (MP4)" links the file that
  was chosen.

**Tests** (Chromium phone and tablet locally; the iPhone 14 WebKit project in
CI):

- on a phone: the tall file, no note within 5 s, and a person's tap on the
  native play control has it past 1 s within 5 s;
- on a desktop in Chromium at 1280×800: the wide file, and no note;
- a 404 on the chosen file: the note with `media-error-N`, linking that file;
- the file is fetched only after the script arrives, and only one file;
- the earlier checks (8 s watchdog, abort, one shape per screen) still pass.

The tests save the player's screenshot per device to
`apps/web/.e2e/screenshots/`, and CI uploads it as the `e2e-screenshots`
artifact.

**Rejected:** keeping `<source>` and debouncing the error (the iOS behaviour
stays fragile); two `<video>` elements switched by CSS (two files fetched or
preloaded); calling `play()` from script (versions 3 and 4 never started on an
iPhone).
