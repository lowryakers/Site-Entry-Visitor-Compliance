# 0024 The front page's look, and a self-hosted display font

Builds on 0020, which stands: one service, plain server-rendered HTML, no
JavaScript, legal documents as versioned files.

**Decided:**

- **The front page tells one story** (StoryBrand): the site manager is the
  hero and Entrisa the guide. Hero, problem and stakes, the guide's facts, a
  three-step plan, who it is for, what success looks like, pricing, questions,
  the fine print, one closing call to action. The copy comes from the
  brandscript as written: headings of six words or fewer, at most one line under
  each, no eyebrow labels. It states only what the product does: no customer
  logos, testimonials, counts, certifications or audit guarantees.
- **Pictures are drawn in HTML and CSS, not screenshots.** Each illustration is
  one `role="img"` labelled "Illustration, with sample data: …", its parts
  hidden from screen readers, and it shows the words "Illustration with sample
  data". The names, times and sites in them are invented.
- **The look:** teal `#036E7E` (the theme colour), deep ink, mint and a warm
  paper background; Fraunces for headings, the system sans for text; pill
  buttons at least 44px high; a 1240px column. The app's own accent colour is
  unchanged.
- **Fraunces is served from our own address** (`/brand/fonts`, with its OFL
  licence and a README saying how the files were made): a Latin subset, roman
  and italic, weight variable, optical size fixed at 120 (the cut the mockup's
  headings used), 67 KB together. The roman file is preloaded;
  `font-display: swap` falls back to Georgia. No
  request leaves our address, so the Privacy Policy's list of subprocessors
  stays true, and a test checks every public page for it.
- **The shared layout** (`site/pages.ts`) holds the header, the dark footer band
  and the rules every public page uses; the front page's own CSS lives with it
  in `site/home.ts` and is not sent with the legal pages.
- **What stays frozen**: the pricing paragraph, the Refund & Cancellation
  section and the footer, as the payment processor reviewed them
  (`test/api/fixtures/stripe-reviewed.html`). They are wrapped and restyled,
  never edited. Prices, the trial length, the yearly saving and its monthly
  equivalent still come from `@app/shared/plans`.

**Rejected:** loading Fraunces from Google Fonts (a third-party request and an
unlisted subprocessor); an npm font package (two committed files do the job);
keeping the optical-size axis (134–149 KB a file); product screenshots (they go
stale with every app change and would show real-looking data).

**Later:** a Spanish front page (0020); a real sample QR destination for the
"Scan" illustration, if a public sample sign-in is ever offered.
