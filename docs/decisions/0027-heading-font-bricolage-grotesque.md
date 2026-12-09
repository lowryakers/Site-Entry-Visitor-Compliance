# 0027 Headings in Bricolage Grotesque

Supersedes the heading-font parts of 0024 (Fraunces on the public site) and
0026 (Fraunces in the staff app). Everything else in both stands: one
self-hosted file, no third-party request, no preload in the app, the visitor
check-in downloads no font.

**Decided:**

- **Headings on the public site and in the staff app are set in Bricolage
  Grotesque** (owner's choice, December 9, 2026). It is one woff2 file,
  `apps/web/public/brand/fonts/bricolage-grotesque-display-normal.woff2`
  (32.9 KB), with optical size fixed at 96 and width at 100, and a variable
  weight from 200 to 800. It uses the same character subset as before. Its OFL
  licence sits beside it, and the README says how it was made. The Fraunces
  files are removed.
- **One variable names the font:** `--display`, in `apps/api/src/site/pages.ts`
  for the public site and in `apps/web/src/styles/app.css` for the app (it was
  `--serif`, which no longer describes it). Changing the typeface again is that
  line and the `@font-face` in each.
- **Emphasis stays upright and in colour.** The font has no italic. The
  emphasised words ("accounted for.", "calm.") are teal at the same weight,
  with `font-synthesis: none`, so no browser slants them.
- **Sizes follow the wider letters.** The hero headline is capped at 78px (its
  widest line is 556px in a 571px column at 1440, so it stays on three lines
  from 1101px up). The problem heading's block is wider on desktop, and
  smaller on phones under 420px, where "was never a system." (kept on one
  line) had pushed the page 335px sideways at 320.
- **Weights:** headings at 500, with tighter letter-spacing (-0.015em to
  -0.02em).

**Rejected:** keeping a slanted copy of the emphasis (a synthesised italic
reads as a mistake in a grotesque); loading the font from Google Fonts (a
third-party request and an unlisted subprocessor, as in 0024).
