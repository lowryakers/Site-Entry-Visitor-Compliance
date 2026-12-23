# 0114 The public site's palette, the "Three steps" scroll story and a tidier ending

Supersedes the colours in 0024 ("The look"). Everything else in 0024 stands,
including what stays frozen: the pricing paragraph, the Refund & Cancellation
section and `<footer class="bottom">`, as the payment processor reviewed them.

**Decided:**

- **The palette is Deep Teal, Soft Warm White and Sunset Orange**, as custom
  properties in one `:root` block in `site/pages.ts`, so it can be swapped in
  one place: teal `#0B3B3C` (700 `#082D2E`, 900 `#062122`, the gradient's light
  end `#135557`), paper `#F6F4EF`, muted `#3D5758`, accent `#C84314` (hover
  `#A8370F`) and accent-on-dark `#FF6B35`. The public site's logo and mark are
  new files in the teal (`entrisa-logo-horizontal-deep-teal.svg`,
  `entrisa-mark-deep-teal.svg`); the app, the PDFs and the poster keep theirs,
  and so does the theme colour, which the app and the site share (the
  manifest's).
- **Where each accent may be text.** White on `--accent` is 4.92:1, so it is
  the primary button. `--accent` on paper is 4.48:1 and `--accent-on-dark` on
  the teal 4.34:1: both only for display text (24px and up) and marks, never
  normal-size text. The hero gradient's light end with the accent is 3.01:1, so
  on the dark chapters the glow and the dots start below the headings and the
  dots stay out of the text column. `test/unit/site-palette.test.ts` checks the
  pairs; `e2e/home-contrast.spec.ts` finds every element whose text is drawn in
  either accent and measures it against the pixels really behind it.
- **"Three steps" is a scroll story on wide screens** (1101px and up), in CSS
  only: each step's words are a view timeline, and the three pictures, sticky
  in one grid cell, swap as each step reaches the middle of the screen, with an
  orange bar on the current step and the others dimmed (still 4.5:1). It runs
  only where scroll-driven animation and `timeline-scope` are supported and
  motion is welcome; everywhere else, and before any of it applies, the three
  stacked cards. Headings and product pictures rise into place as they come
  into view under the same conditions, ending visible.
- **The page ends in one place:** Refund & Cancellation and Your data are the
  last two rows of "Questions, answered" (their own class, so the FAQ data
  never counts them), opened by `/#refunds` and `/#data` (browsers open a
  `<details>` around a link's target); one contact card follows; the "Guides
  and free tools" strip is gone, its pages being in the dark footer.
- **The dark footer knows the scheduling switch:** every public page gets it
  through `layout()`, so the dock page ends Solutions exactly while it is
  served. Its four groups are four even columns on a desktop.

**Rejected:** a script for the scroll story or for opening the rows (the CSP
allows none inline, and CSS does both); keeping the hero's glow behind the
"Three steps" heading (2.9:1 measured on a phone); dimming steps by colour
alone (opacity keeps one rule for the number, heading and line).

**Later:** the theme colour and the app's own teal, if the app takes the new
palette; a Spanish front page (0020).
