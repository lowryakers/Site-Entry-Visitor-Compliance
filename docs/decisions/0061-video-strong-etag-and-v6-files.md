# 0061 The video files: new names, a strong ETag, and Safari's own error

**Builds on** decisions 0050 and 0059. **Problem:** on a real iPhone (Safari,
private tab, after video v6 of the page script, #75) the video showed
"media-error-4" (`MEDIA_ERR_SRC_NOT_SUPPORTED`). The files themselves are fine
for Safari (H.264 High 4.1, yuv420p, AAC, `moov` before `mdat`), so the cause is
in how they are delivered:

- **A weak, changing validator.** `@fastify/static` sends
  `ETag: W/"<size>-<mtime>"` and a `Last-Modified` of the file's time, which is
  the build's. The same immutable name therefore got a different validator on
  every deploy (and on any two instances). Safari resumes a video with
  `Range` and `If-Range`. With a weak or changed validator, `If-Range` is not a
  match, and the answer (from the server or a cache in front of it) is the
  whole file with a `200` where a `206` was expected. That is a known way to get
  a media error on iOS only.
- **Old copies kept by name.** A phone (or the network edge) that cached a bad
  answer for `-v5.mp4` keeps it for a year (`immutable`).

**Decided:**

- **New names, same bytes.** `how-it-works-v6.mp4`, `how-it-works-tall-v6.mp4`,
  `how-it-works-core-v6.mp4`, `how-it-works-core-tall-v6.mp4` and the four
  caption tracks (`-v6.vtt`) are byte-identical copies of v5
  (`MP4_VERSION = 6` in `apps/web/video/scenes.ts`; the names file is
  regenerated). The live site plays the **core** cut (scheduling is off), so
  the core files are renamed too. The v5 files stay for pages cached before the
  deploy. A test checks every v6 file is byte-for-byte its v5.
- **The video files are served by hand** (`apps/api/src/http/media-file.ts`),
  only for versioned names (`media/<name>-v<n>.mp4`):
  - `ETag` is strong: the first 32 hex digits of the file's SHA-256, worked out
    once per file, the same on every instance and deploy;
  - no `Last-Modified`, so a date never stands in for the ETag in `If-Range`;
  - one byte range per request: `206` with `Content-Range`; `416` with
    `Content-Range: bytes */<size>` when it cannot be met; `Accept-Ranges:
bytes` always; `If-Range` must be that exact strong ETag, otherwise the whole
    file (`200`), as RFC 9110 says; `If-None-Match` gives `304`;
  - the year-long immutable cache, as before; `HEAD` gives the GET's headers.
    Captions, posters and every other file are served as before.
- **Safari's own reason in the note.** `/site/video-v7.js` (renamed for the
  cache) adds to the code the browser's `video.error.message` (80 characters
  at most), the player's `networkState` and `readyState`, and the file name:
  "media-error-4 · <message> · ns3 rs0 · how-it-works-tall-v6.mp4". The same
  text is on the player as `data-start-error`. The stalled code reads
  "stalled · ns1 rs2 · <file>".
- **`<meta name="format-detection" content="telephone=no">`** on every public
  page, which had none: Safari no longer turns numbers on the page into phone
  links. It is not expected to affect the video.

**Not verified here:** a real iPhone. The iPhone WebKit browser test runs in CI
on Linux WebKit, which is not iOS Safari; the decisive check is the same phone
and private tab after the deploy. If it still fails, the note now says why in
Safari's own words.
