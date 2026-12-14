# 0062: Captions are attached after the video's metadata loads

Status: Accepted (Lowry, 2026-12-13)

## Context

On Lowry's iPhone (iOS 18.7), on two temporary diagnostic pages (one with the
site's CSP, one without; since removed), every `<video>` without `<track>`
children loaded and played. Card 4 (a bare player plus the two caption tracks)
and card 5 (the home page's player) failed 300–450 ms after `loadstart` with
error code 4, no message, `networkState` 3 and `readyState` 0, with or without
the CSP. The `<track>` elements cause the failure. The CSP and the `data:`
poster don't.

## Evidence (iOS 18.7, Lowry's iPhone, 2026-12-13)

- **Any `<track>` in the HTML fails**, with error code 4, `networkState` 3
  and `readyState` 0, with or without the CSP:
  - one English track alone, or both tracks;
  - with the old serving (v6 files, static server) or the new (v7 files,
    strong ETag and ranges).
- **Tracks added by script after `loadedmetadata`** play, with the captions
  shown.
- Players without tracks play, CSP or not, `data:` poster or not.

## Decision

- The home page's scripted player has no `<track>` in its HTML.
  `/site/video-v9.js` (v8 replaced v7 with all of v7's note behaviour; v9
  changes only the default) adds the English and Spanish tracks once the video
  fires `loadedmetadata`: English first ("English"), then Spanish ("Español"),
  with the default below.
- If a media error follows, the script removes the tracks and reloads the same
  file once, never more. The player then carries `data-captions="off"`, and any
  note's code includes `captions-off`, so a report shows it.
- The caption files are version 7: byte-identical copies of version 6, served
  like the videos (`apps/api/src/http/media-file.ts`): a strong ETag, no
  Last-Modified, one byte range with If-Range, `text/vtt; charset=utf-8`,
  and never compressed.
- The `<noscript>` player keeps its `<track>` elements. Without JavaScript
  there's no way to work around iOS.
- The transcript stays.

### Which track is on by default (video-v9.js)

- **English page:** both tracks are available in the player's captions menu,
  but none is on. The English lines are already drawn into the picture, so
  English captions would say the same thing twice. This keeps decision 0050's
  original rule.
- **Spanish page:** the Spanish track is on by default, because the drawn
  lines are in English.
- The captions control is the player's own native control: always visible,
  labelled and keyboard-operable.

## Consequences

- Captions appear a moment after the metadata loads instead of with the page.
- If iOS still fails once a track is added by script, the visitor gets the
  video without captions. The burned-in lines and the transcript still carry the
  words.
- The temporary diagnostic pages have been removed now that the results above are in.
