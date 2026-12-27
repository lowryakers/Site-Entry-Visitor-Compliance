# 0118 "See how it works", version 5 of the look: one style, timed to the voice

**Status: Proposed (December 27, 2026).** Owner: Lowry, from his brief of
December 27, 2026. Builds on decisions 0050 (the video), 0061 (file names and
serving), 0062 (captions after metadata) and 0116 (version 4 of the look),
which stand except where this says otherwise. No migration, no change to the
player, the page script or the Content Security Policy.

## Decided

- **The opener's style from start to finish.** No words of the voiceover are
  drawn in the pictures any more: the caption pills are gone, and the spoken
  words are only in the caption tracks. Each spoken line gets one shot with a
  short headline instead (3 to 6 words, the gist, not the sentence), in the
  opener's Bricolage Grotesque, Deep Teal `#0B3B3C` on the warm grid, with
  one key phrase in Sunset Orange `#C84314` (display size only: 4.48:1 on
  `#F6F4EF`). Its words rise in 60 ms apart, like the site's hero.
- **Headlines** (`scenes.ts`, `**…**` marks the key phrase):
  "Your logo. Your **color**.", "Visitor types, **already set up**.",
  "Scan with **their own phone**.", "Sick? **Don’t come in yet**.",
  "Signed. A **pass** on their phone.", "**Who’s on site**, right now.",
  "Every visit, in **one PDF**.", "Carriers **book the dock**." and, for the
  full cut's last line, "The dock sees **the whole day**.". Two lines are
  type-only beats on the canvas, like the opener: "No **clipboard**." and
  "Download. **Hand it over.**".
- **Words tied to the screen.** Each shot's screen is cropped tight to the
  part that matters (no full pages, no browser bar; phone screens in a plain
  phone frame) in the floating card, at the same place in every shot (right
  of the headline in the wide shape, under it in the tall one), pushed in
  slowly (1.00 to 1.04 over the shot). A Sunset Orange ring (`#C84314`, 5.0:1
  on the app's white; non-text, so 3:1 would do) goes round the thing the key
  phrase names and appears with the headline. Headline, screen and ring
  change on the same cut, with no fades.
- **Marks instead of measured clips.** Each scene's steps call `mark(name,
focus, frame)` when a shot's screen is ready; the recording writes when,
  and the boxes of the ring (`focus`) and the crop (`frame`), to
  `marks.json`, and the screen holds still longer than any shot. Each shot
  starts at its mark, so no blank or loading frame can show, and the `CLEAN`
  table and its frame-by-frame measuring are gone.
- **Timed to the voice.** The fixed `seconds` per scene and the even split of
  a scene across its lines are gone. Each line lasts as long as its voice
  clip, measured once by `measure.ts` into `spoken.gen.ts`; lines in a scene
  start at most 0.25 s after the one before, a scene ends 0.3 s after its
  last line, and the end card starts 0.5 s after the last line. Every shot
  starts on its line's first word. The caption tracks are timed the same way.
  A unit test (API video test) fails if any pause goes past those limits.
  `audio.ts` reads each line again and stops if one is no longer as measured.
- **The first spoken line is two lines** ("Getting set up takes a few
  minutes." and "Add your logo and pick your brand color."), the same words,
  so the second can cut to the colour picker on its first word. The caption
  tracks and the transcript have one more line; the Spanish line is split
  the same way.
- **The opener and the end card are unchanged**: `opener()` and `endCard()`
  are version 4's, and every frame they draw is pixel-identical. The video
  shows the opener's first beat, up to the second line's first word, and
  then the colour picker shot, which carries the second beat's words.
- **Kokoro stays at speed 1.0**, af_heart, −16 LUFS. At 1.0 af_heart already
  reads about 220 words a minute; 1.1 shortens the whole voice by 1.8 s of
  31.7 s, against about 25 s of silence the new timing takes out.
- **New names**: posters version 5 (`VERSION = 5`), videos version 8
  (`MP4_VERSION = 8`), caption tracks version 8 (`CAPTIONS_VERSION = 8`).
  The previous files (`-v7` videos, `-v4` posters, `-v7` caption tracks) are
  deleted in the same change, as in decision 0116.

- **English captions stay off by default** (Lowry, December 27, 2026): the
  headlines carry the gist for a muted viewer, and captions on by default
  would put a second block of text over every shot. WCAG asks only that
  captions be available. Spanish stays on by default on a Spanish page
  (today no page renders the player in Spanish: it is only on `/`, which is
  English). If watch data shows muted viewers dropping off, English can be
  turned on by default with one line (`wanted` in `video-v10.js`, under a new
  script name).
- **A Captions button under the player** (`/site/video-v10.js`, replacing
  `video-v9.js`, which is deleted): the native CC control differs between
  browsers and iPhone Safari's inline player has none. A real `<button>`
  named "Captions" ("Subtítulos" on a Spanish page) with a "CC" badge,
  `aria-pressed` saying whether a track is showing (also when the native
  control changed it), at least 44×44 at every width, with a visible focus
  ring. It sits right-aligned under the player, so it never covers the
  picture's headline or the native controls. It is hidden in the HTML and
  shown by the script; without JavaScript the `<noscript>` player keeps its
  `<track>`s. No change to the Content Security Policy, no inline script.

## Rejected

- **The whole 4.5 s opener, then a colour picker shot**: the voice would have
  had to stop for the shot, or the shot would have come after its words.
- **The whole 4.5 s opener and no colour picker shot**: kept every frame of
  the opener, but lost the shot that ties "your brand color" to the screen.
  One line in `scenes.ts` brings it back if preferred.
- **Speeding the voice to 1.05 or 1.1**: little time saved, at a pace already
  quick; and nobody here could listen to it.
- **The Captions button over the picture**: in the tall cut the headline
  runs nearly edge to edge at the top, and the native controls take the
  bottom.
- **Crossfades between shots**: the brief asks for quick cuts, and a fade
  would show the new headline over the old screen.

## Addendum, December 27, 2026: videos version 9 (decision 0021 wording)

The audit export's intro in the Visit log no longer says "answers" ("Every
visit in these dates, with signatures and the exact wording signed."), and the
"Every visit, in **one PDF**." shot shows it. Only that shot was drawn again,
from a new recording, with `assemble.sh --shot pdf` (README): every other
frame, the sound, the timing, the posters (`-v5`) and the caption tracks (`-v8`,
the same bytes) are unchanged. Videos are version 9 (`MP4_VERSION = 9`); the
`-v8` videos are deleted.
