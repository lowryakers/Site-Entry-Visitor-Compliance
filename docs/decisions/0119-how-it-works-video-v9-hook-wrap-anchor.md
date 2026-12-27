# 0119 "See how it works", v9: a hook, a wrap, one headline anchor, a smooth push-in, room to read

**Status: Proposed (December 27, 2026).** Owner: Lowry, from his brief of
December 27, 2026 (PR C), after watching v8 on his phone. Builds on decisions
0050, 0062, 0116 and 0118, which stand except where this says otherwise. No
migration, no change to the player (`video-v10.js` stays), the page script or
the Content Security Policy.

## Decided

- **A hook before the opener.** One type-only beat, about 3 s: "Still signing
  visitors in on a **clipboard**?", spoken by the same voice (Kokoro af_heart,
  speed 1.0) and drawn in the opener's look: the warm grid, the three lead
  dots popping in, Bricolage Grotesque, its lines sliding up one after another.
  The opener's first beat, "Getting set up takes a few minutes.", follows
  unchanged (`opener()` is version 4's, every frame the same).
- **A wrap before the end card.** One type-only beat, "Every visit,
  **signed** and in one place.", spoken, held 1.0 s after its line, then the
  end card, unchanged.
- **One headline anchor** (`apps/web/video/frame.ts`, `ANCHOR`). v8 centred
  each headline in its box, so its top moved with its number of lines and its
  size, and it jumped up or down at almost every cut (and once sideways: the
  tall cut centred it). Now every headline but the opener's starts at the same
  left edge and the same top line in every shot, the hook, the type-only beats
  and the wrap included, left-aligned in both shapes, and grows down. Every
  headline of a shape is set at one size, the largest at which all of them fit
  (104 px wide, 96 px tall), so the first line is the same height in every
  shot. The opener and the end card keep their centred layout.
- **A smooth push-in.** v8 scaled each frame to a whole-pixel size and cropped
  it, so the screen, its text and its ring stepped by 1 to 2 px, sometimes
  back. Now the crop is scaled once to twice the card's size, a window of it is
  taken with sub-pixel corners by ffmpeg's `perspective` filter (cubic
  interpolation, evaluated every frame), and the result halved to the card.
  The scale is `zoomAt`: 1.00 to 1.04 over the shot, eased in and out (a half
  cosine), continuous, never rounded. The ring is drawn on the screen before
  the zoom, so it stays locked to its target.
- **Room to read.** Each scene's last headline holds 0.85 s past its last line
  before the cut (0.82 to 0.85 s once cuts fall on frames), the wrap 1.0 s
  before the end card; lines inside a scene are at most 0.3 s apart. The
  voice stays at speed 1.0. The core cut runs 41.4 s and the full one 48.0 s
  (v8: 33.1 s and 38.7 s).
- **The Visit log close-up shows the new intro line**, "Every visit in these
  dates, with signatures and the exact wording signed.", the staff app's
  wording from its own text-only change (`export.intro`). The video records
  the app and adds no string: this change commits no i18n file, and the
  recording run applied the same line to `staff-en.ts` only while it
  recorded.
- **Every cut on its line's first word** (`shotSeconds`): the first shot
  runs from the video's start, not from its line's start. v8 measured it
  from its line's start (0.15 s), so every later cut, and every headline,
  came 0.15 s ahead of the voice; at the new holds that would have shown
  0.7 s of hold, not 0.85.
- **New names**: videos and caption tracks version 9 (`MP4_VERSION`,
  `CAPTIONS_VERSION`), posters version 6 (`VERSION`), as the pass poster's
  headline moved. The v8 videos and caption tracks and the v5 posters are
  deleted in the same change.

## Rejected

- **Centring the type-only beats as before**: the hook and the punchlines
  would have jumped against the shots' headlines, the very bug this fixes.
- **Bottom-anchoring the headlines**: a one-line headline would float in the
  middle of an empty column in the wide shape.
- **ffmpeg `zoompan`**: it rounds its window to whole pixels at the output
  size, the same wobble.
- **Supersampling 4× with a rounded crop**: still quarter-pixel steps, and
  four times the memory; `perspective` interpolates at 1/256 px.
- **A longer hold (1.0 s) after every scene**: the hook would run past 3 s.
