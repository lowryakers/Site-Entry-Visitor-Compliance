# 0116 "See how it works", version 4 of the look: warm canvas, floating card, opener and end card

**Status: Proposed (December 27, 2026).** Owner: Lowry, from his brief of
December 27, 2026 (PR B). Builds on decisions 0050 (the video), 0061 (file
names and serving) and 0062 (captions after metadata), which stand except
where this says otherwise. No migration, no change to the player, the page
script or the Content Security Policy.

## Decided

- **The palette of the site (decision 0114)**, not the old `#0B1F2A` ink: a
  Soft Warm White canvas (`#F6F4EF`) with a faint blueprint grid
  (`rgba(11,59,60,0.05)`, 40 px), three-dot corner accents (`#0B3B3C`,
  `#135557`, `#FF6B35`), and a header bar across the top with the Entrisa logo
  on the left and HOW IT WORKS, small and tracked, on the right.
  Type is Bricolage Grotesque in Deep Teal (`#0B3B3C`).
- **A kinetic-type opener (0 to 4.5 s)** over the first scene's first seconds:
  the opening voiceover line, word for word, in two beats that slide up in
  time with it ("Getting set up / takes a few minutes." from 0.1 s, "Add your
  logo / and pick your brand color." from 2.15 s, measured from the recorded
  voice). The key phrase of each beat is Sunset Orange `#C84314`, only at
  display size (116 px wide, 104 px tall): it is 4.48:1 on the canvas, under
  4.5:1 for body text and over 3:1 for large text. The set-up clip cuts in at
  4.5 s, from its third second, so it shows the logo and the color being set
  while the voice says so.
- **One floating card for every product clip**: 24 px corners, a soft
  shadow, centred in its area, phone recordings at their own shape and staff
  recordings in a plain browser window (`app.entrisa.com`). The phone's bezel
  is gone. Clips cut with 0.18 s fades instead of 0.5 s crossfades, at the
  same times as before. The card is drawn by one function, `floatingCard` in
  `apps/web/video/assemble.ts`, from a clip and its timing, so a ready-made
  clip, such as a 15-second customer testimonial, is one entry in
  `scenes.ts` (`clip`: its file in `video/clips/`, its size, and whether it
  has its own sound, which then takes the voiceover's place for that scene,
  matched to the voice's loudness, with the music ducked under it).
- **Caption pills**: each English line from `scenes.ts`, white on Deep Teal
  (about 12:1), a full pill on one line. Where they sit is unchanged from 0050:
  beside a phone card in the wide shape, under a staff card above where a
  desktop player's controls appear, and at the top in the tall shape. In the
  tall cut the text is 54 px of 1080, about 19.5 px on a 390 px wide phone.
  No pill during the opener, which carries the same words.
- **An end card over the last 3.5 s** (after the last spoken line, which ends
  by 54.3 s of the core cut and 71.0 s of the full one): a right-to-left wipe
  of the warm canvas led by a Sunset Orange band, then the Entrisa mark, the
  headline "Every visitor. Screened, signed, accounted for." (the site's hero)
  in Deep Teal with "accounted for." in Sunset Orange at display size, and an
  `entrisa.com` pill, white on `#C84314` (4.92:1).
- **Re-recorded** from the product as it is today. Decision 0091 made a
  health stop final, so the check-in scene's old steps (stop, then "Go back
  and change my answer") no longer exist: Ana Ruiz answers Yes and is stopped
  at the questions; then the next visitor, Sam Lee, on their own phone,
  answers No, signs and gets the pass, timed to the voice's lines. The
  recording answers "Tell another plant manager" (decision 0100) with "Not
  now" before it starts, so On site shows its list. Sample data only.
- **The sound is version 6's, unchanged**: the voice's words, timing and the
  caption tracks do not change, so `assemble.sh --sound-from-mp4` copies each
  cut's AAC track from its `-v6` file without re-encoding it (same md5 per
  cut, −16.3 LUFS). The caption tracks stay `-v7`, byte for byte.
- **New names**: the videos are version 7 (`MP4_VERSION = 7`), the posters
  version 4 (`VERSION = 4`): `how-it-works-v7.mp4`, `how-it-works-tall-v7.mp4`,
  `how-it-works-core-v7.mp4`, `how-it-works-core-tall-v7.mp4`,
  `how-it-works-poster-v4.jpg`, `how-it-works-poster-tall-v4.jpg`. The
  solutions page's figure takes the poster's name from the generated module.
- **Earlier versions are deleted** in the same change: the `-v5` and `-v6`
  videos, the `-v3` posters and the `-v5` and `-v6` caption tracks. Unlike
  decision 0061, no copy is kept for pages cached around the deploy: the home
  page is cached for minutes, and a page that asks for a deleted file shows the
  player's "did not start" note with a link. A test holds `public/media` to
  exactly the files the page names.

## Rejected

- **Re-reading the voiceover** to fit a longer opener or end card: the words
  match the recorded audio and the caption tracks; the opener and the end card
  fit inside the existing timing instead.
- **Cropping the screens out of the `-v6` videos** instead of re-recording:
  a second lossy encode, and it would have kept a check-in flow the product no
  longer has.
- **Sunset Orange in the caption pills**: `#FF6B35` on Deep Teal is about
  4.3:1, and the pills are read small on a phone.
