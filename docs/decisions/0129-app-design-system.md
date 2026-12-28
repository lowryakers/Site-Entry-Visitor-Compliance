# 0129 The app's design system: the site's tokens, one type scale, shared parts

**Status: Accepted (December 28, 2026).** Owner: Lowry. From the brief for the
app redesign (PR A of five) that brings app.entrisa.com in line with the new
homepage. Builds on 0024, 0027 and 0114 (the public site's palette and display
font) and 0117 (the phone menu at 820px and under). No migration. No change to
the public site, the poster artwork, the certificate's wording, the copy, or
any sign-in, session, billing, upload or offline logic.

## Decided

- **One palette, the public site's.** `apps/web/src/styles/app.css` holds every
  colour the app uses, with the parallel names it already had, so screens keep
  their classes:
  - Deep Teal `#0B3B3C` is `--color-accent` and the staff app's ink, with
    `#082D2E` for hover and `#062122` for pressed.
  - The page is `#F6F4EF`, the second page colour is `#ECE9E0` and lines are
    `#DAD5C9`.
  - Muted text is `#3D5758`.
  - The mint tint is `#DDF5F0`.
  - Sunset Orange `#C84314` (`#A8370F` on press) is `--color-cta`, and
    `#FF6B35` is `--color-cta-on-dark`.
  - The old values (`036E7E`, `02586A`, `0B1F2A`, `44565F`, `F4F1EA`, `ECE7DC`
    and `5FCFBC`) are gone from the stylesheet and the components.
  - One new colour: the edge of a field on Entrisa's own screens is
    `#6B7F80`, a teal grey that is at least 3:1 on white (4.2), on the page
    (3.8) and on the second page colour (3.5).
- **Two looks share the accent:**
  - **The visitor check-in and the pass keep their white page and cool greys**
    (`#0F172A` ink, `#475569` muted, `#F8FAFC` surface). Visitors read them
    outdoors on phones, where the white page and the cooler greys hold up
    best in sun. Only the accent changes to Deep Teal, and the buttons take
    the new shape. A site's own colour still leads its check-in.
  - **Entrisa's own screens** (the signed-in staff app, sign-in, sign-up, the
    emailed link and "Check your email") take the site's warm page, ink and
    lines, through `.staff-shell` and `.brand-page`.
- **One type scale, defined once** in `@theme`:
  - `text-display` (32 to 44px) for the sign-in and new-account headings.
  - `text-title` (28 to 36px) for a staff screen's title (`PageTitle`).
  - `text-heading` (20px) for a card's heading.
  - Headings on Entrisa's own screens are Bricolage Grotesque at weight 500 with
    the site's tight tracking (−0.015em to −0.02em), from the file and path the
    site already serves (`/brand/fonts/bricolage-grotesque-display-v1.woff2`).
  - Body text is the system font.
  - Visitor screens keep the system font for their headings, so a visitor's
    phone never downloads the display font.
- **The shared parts are defined once,** as CSS utilities in `app.css` that
  the components use. A link styled as a button looks like the Button
  component:
  - `btn` is the site's pill: 48px tall (56px on a tablet's check-in), weight 700. Its tones:
    - `btn-primary`: Deep Teal.
    - `btn-secondary`: white with a 3:1 edge.
    - `btn-quiet`: a text button.
    - `btn-cta`: Sunset Orange, **only for the one "start or upgrade" action of
      a screen** (today: starting the trial, or choosing a plan, on "Your site
      is ready").
  - `field`: white, with the 3:1 edge and the focus ring.
  - `card`: white, with the site's line, a 24px radius and a soft shadow.
  - `sheet`: a dialog, lifted, over a dimmed screen.
  - `link`: Deep Teal, underlined.
  - `Badge` is a calm chip in three tones (mint, neutral, soft amber), never red.
  - `EmptyState` is a quiet dashed frame.
- **One focus ring everywhere:** 3px of Deep Teal, offset 2px. It is at least
  3:1 on white, the cool surface, the page and the second page colour. On a
  site's colour bar it takes the bar's text colour.
- **The staff header** is the site's:
  - The Deep Teal logo (mark and wordmark), the warm page, and the tabs as pills
    with the current one filled in Deep Teal.
  - **At 820px and under it is the site's phone menu** (0117): the logo, Español,
    and a 48px menu button. The menu holds the tabs as the site's menu rows,
    then Help and Sign out.
  - The menu opens and closes with a fade and an 8px slide over 220ms, ease-out.
    It is instant under `prefers-reduced-motion`.
  - It closes on every new page, with Escape (focus goes back to its button) and
    with a tap outside the header.
  - Its button's name, "Menu" / "Menú", is the site's word, and the one string
    this redesign adds.
- **The account screens share one frame** (`account/AccountScreen.tsx`):
  - The logo at the top, leading to entrisa.com, and the language switch where
    it was.
  - A Bricolage heading and one line under it.
  - The form in one white card with a full-width Deep Teal button right under
    it.
  - The way to the other screen as a quiet text button below the card.
  - The emailed link's states keep their logic. "Signing you in" shows a quiet
    bar (still under reduced motion). An expired or used link says so, with one
    button: a new link.

## Why

- The app and the site are one product. A customer moves between them, from
  the homepage to Start free trial, from the sign-in email to the app, so the
  palette, type and controls should feel like one thing.
- Defining each part once, as tokens and utilities, means PRs B, C and D (and
  any screen after them) restyle by using a class, not by copying values.
- The visitor exception is deliberate. The check-in is read by strangers
  outdoors on their own phones. Its white page and cool greys were chosen for
  that, and the display font is a download they should never pay for.

## Rejected

- **The line colour (`#DAD5C9`) as a secondary button's edge**, as on the
  site's ghost button. It is under 3:1 on white. The button's words name it,
  so WCAG does not strictly need the edge. But a gloved, outdoor, low-vision
  reader finds a button by its shape, so the edge uses the field colour (3:1).
- **The site's 36px panel radius for cards.** It suits the homepage's few large
  panels, not a screen of stacked cards with forms in them. 24px sits between
  that and the site's 18px UI cards.
- **A sticky staff header.** The setup page's section links and saved scroll
  positions assume a header that scrolls away. Making it sticky is a layout
  change for another day.
- **Changing the theme colour** (`#036E7E` in `index.html` and
  `site.webmanifest`). It is shared with the public site's pages
  (`test/unit/brand-files.test.ts`), and this PR does not change the public site.
- **Recolouring the brand logo files** in `public/brand/`. They are the brand's
  artwork, and the public site serves some of them. The app now uses the site's
  Deep Teal logo file instead.

## Checked by

- `apps/api/test/invariants/contrast.test.ts` reads the tokens and the focus
  rule from `app.css`. It now also checks:
  - white on the orange button and its hover, and white on the pressed teal
  - the disabled button's words
  - the mint badge
  - muted text on the second page colour
  - the field edge and the ring on the second page colour
  - the ring on the visitor screens' white and surface
- `e2e/staff-phone-nav.spec.ts`, at 320 and 390px, in English and Spanish:
  - the menu's rows, the current one marked, and every row a 48px target
  - it closes on navigation, with Escape (focus back on the button) and with a
    tap outside
  - the 220ms fade, and none under reduced motion
  - axe with the menu open
- The suites that use the tabs, Help or Sign out on a phone open the menu
  first (`staffNav()` in `e2e/flows.ts`). The checks that a role cannot see a
  tab count hidden links too, so a closed menu cannot pass them by accident.
- `e2e/account-screens.spec.ts`, `e2e/wcag22.spec.ts` and the rest of the
  browser suite: axe on every screen, no sideways scroll, and the button
  right under the form.
