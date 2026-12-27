# 0117 The phone header: the logo and the menu, nothing else; one hero price line

**Status: Accepted (December 27, 2026).** Owner: Lowry. From Lowry's brief of
December 27, 2026. **Supersedes 0029** on what the phone header shows and where
the menu starts, and **amends 0030** (the menu script is now `menu-v2.js`).
0029 and 0030 are not edited. No migration.

## Decided

- **At 820px and under, the shared public header shows the Entrisa logo (the
  mark with the "Entrisa" wordmark beside it) and the menu button, nothing
  else.** It is the same header on every public page (`layout()` in
  `site/pages.ts`), so this holds site-wide. Start free trial and the demo
  link leave the bar. The old phone rules that squeezed them in are gone:
  the logo cropped to its mark on Spanish pages and with the demo on, the
  phone Start free trial (`a.cta-m`), the phone demo link (`a.demo-m`), and the
  header's demo mark image.
- **The menu holds Start free trial first**, as the primary button (the
  accent fill, the same sign-up address as the wide header's button, `from=`
  tag included), **then Demo** while the demo is on (DEMO_ENABLED), **then
  Pricing and Sign in**, as before.
- **820px, not 480px.** The brief checks the phone header at 390 and 768, so a
  portrait tablet gets the menu too. 820 covers the common portrait tablets
  (768, 810, 820) and stays clear of the kiosk's landscape tablet (1138). Above
  820px the header renders as before: the wide nav's markup and rules are
  untouched.
- **While the menu is open, `scroll-padding-top` is 316px (386px with the demo
  row)**, the open panel's height plus room, so an anchor chosen without
  JavaScript still lands below the panel (0029's known limit, unchanged in kind).
- **`menu-v2.js` sets `aria-expanded` on the menu button** and keeps it in step
  on every open and close; everything else is 0030's script. A script is
  served with a one-year immutable cache, so the change is a new file, and
  `menu-v1.js` is deleted (nothing references it). Without JavaScript the
  `<details>` still opens and closes, and browsers expose its state natively.
- **The hero's line under the buttons is one muted line: "$49/month per
  location · 14-day free trial"**, both numbers from `PRICES.monthly` and
  `TRIAL_DAYS`, the price still the link to Pricing (underlined, in the line's
  colour). "Cancel anytime" is dropped; the refund and cancellation terms are
  unchanged on the page. The line is one line at every width down to 360px.
- **The comparison pages, the feature comparison and the cost guide keep
  "Cancel anytime"** ("Cancele cuando quiera" in Spanish) under their trial
  button, worded as before (Lowry, December 27): people there are comparing
  Entrisa against annual contracts. Only the front page's line drops it.
- **There is no Spanish front page**, so the brief's Spanish hero line has no
  page of its own. One is not built here.

## Checked by

- `e2e/site-menu.spec.ts`: at 390, 768 and 320 the bar holds only the logo
  link, its image (wider than three times its height: the wordmark shows) and
  the menu button; the menu's order; Enter and Space open and close it;
  `aria-expanded` follows; Escape returns focus to the button; focus rings;
  axe with the menu open and closed on `/` and `/support`.
- `e2e/header-fit.spec.ts`, `e2e/logo-link.spec.ts`, `e2e/demo-links.spec.ts`:
  every language and demo setting, every width to 820, one row, only the menu
  button beside the logo, the whole logo, the demo link in the menu.
- `e2e/home-contrast.spec.ts`: the hero line and its link at 4.5:1 against the
  real hero, on a desktop and a phone (about 7:1 today).
- `e2e/home-redesign.spec.ts` and `test/api/site.test.ts`: the line's words, its
  link, one line at 1440, 390 and 360. `site.test.ts` also holds "Cancel
  anytime" (or its Spanish) under the trial button on every comparison, feature
  comparison and cost guide page.

## Rejected

- **Keeping Start free trial in the bar beside the menu.** The brief moves it
  into the menu; the hero's own Start free trial is the first thing under the
  header on the front page.
- **A `<button>` with a script-driven panel in place of `<details>`.** It would
  stop the menu working without JavaScript (0029).
- **Setting `aria-expanded` in the markup.** Without the script nothing would
  keep it true, so a closed-looking attribute would sit on an open menu.
