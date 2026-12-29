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

## Addendum, 2026-12-27: the front page's motion is a script

`/site/motion-v1.js` (external, `defer`, on `/` only, so `script-src 'self'`
and every other page's header are unchanged) now does the entrance, and the
"Three steps" story stays CSS as above.

- **One entrance system, not two.** The scroll-timeline `rise` on
  `main h2.display, .panel, .how-player, .stop-ui, .plan.rec` is gone; the
  script watches the same elements with an IntersectionObserver (once each,
  8% short of the screen's bottom edge) and adds `is-visible`. Chosen over keeping `rise` and
  revealing only other elements because two systems on one page would move in
  two different ways, and the script works in every browser (Firefox has no
  view timelines, so it had no entrance at all). What is on screen when the
  script runs is shown at once, never hidden and brought back.
- **Still no fades, and no blur anywhere.** Elements start 12px low and rise
  into place over 0.35s; the hero's two lines rise 10px once on arrival (60ms
  apart, only if the page has not painted yet). The first version blurred and
  took 0.55s: in WebKit (an iPhone's engine) every screenshot with blurred
  panels on it took twice as long, the browser suite timed out on the front
  page, and even with only the headline blurred the front page's WebKit tests
  ran close to their 30s limit, so the motion is shorter and blur-free
  (Lowry, December 27). Opacity is never touched, so
  axe and `e2e/home-contrast.spec.ts` can never catch text mid-fade, and the
  hero's headline counts for Largest Contentful Paint from its first frame.
  `test/unit/site-motion.test.ts` fails any rule under `motion-on`, or any
  animation one runs, that sets or transitions opacity or filter.
- **Nothing stays hidden.** With no script, reduced motion (the script exits
  and changes nothing) or in print, every element is at opacity 1 with no
  translate and no filter. If the observer has said nothing in 2.5s, everything
  is shown. If it is working, the reveal keeps going past 2.5s (a timer that
  revealed everything at 2.5s regardless would end all motion for anyone who
  reads the hero first).
- **The header lifts once scrolled past 80px** (`nav-scrolled`): a shadow, a
  firmer background and border. Paint only, so its 44x44 targets and the page
  below it do not move. `e2e/home-motion.spec.ts` checks all of the above.

## Addendum, 2026-12-29: one motion system for the public site

Opacity is allowed only inside View Transition snapshot pseudo-elements during navigation; live page text still never fades.

`/site/motion-v2.js` replaces `motion-v1.js` (deleted: nothing names it, and
the old name stays cached as immutable for anyone who has it). It is still on
`/` only, so every other page runs the menu's script alone, as their tests
require; the shared parts below are CSS in `layout()` and work on every public
page with no script at all. Lowry's brief and decisions, December 28 and 29.

- **One set of motion tokens** in the `:root` block of `site/pages.ts`:
  `--ease-out`, `--ease-spring`, `--ease-io`, `--dur-fast` (160ms),
  `--dur-base` (320ms), `--dur-slow` (580ms) and `--dist-reveal` (14px).
- **Reveals** rise 14px in 320ms as they come into view (8% short of the
  bottom edge), siblings 65ms apart; once settled the delay is dropped, so a
  hover answers at once. The hidden state is applied at once, never
  transitioned: an element below the screen is never seen sliding down. The
  video's Captions row travels with its player.
- **The hero's entrance** (about 1.15s, only on arrival at the top and only if
  nothing has been painted): the headline, lead, buttons and price line rise
  in turn, the stage settles, the phone, On site card and three pills rise
  after it, the green dot pulses once, and the signature draws itself once it
  is on screen (on a phone it is below the fold, so it draws when scrolled to).
  From 768px the stage is three depth planes moved by scroll (`--par`, transform
  only); under 768px there is no parallax at all.
- **Chapters:** only the two dark chapters ("Three steps" and the closer)
  start with round top corners (36px, 24px under 768px) and flatten as they
  reach 32% of the screen. The band above "Three steps" paints the corners
  its own colour, so no paper shows between two dark bands.
- **Story-native finishes:** stacked "Three steps" cards draw an orange
  progress bar and tick their checkmarks; the evacuation bar fills, its ticks
  pop and the audit rows settle; an opened industry card's sample settles 8px.
- **Page transitions** between public pages are the browser's own (cross-document
  View Transitions, `navigation: auto`, a `page` type so the industry cards'
  own same-page transition is untouched): the header stays put, the page
  glides 10px and cross-fades its two snapshots, the other way on a back step
  where the front page's script can tell. Unsupported browsers just navigate.
- **Interactions** (CSS, every public page): buttons lift 2px on hover and
  keyboard focus with the arrow nudged 3px, and press to 97%; focus rings
  appear at once, never faded in. Links with no underline at rest (header,
  footer) draw one from the left; links in text keep theirs (axe needs more
  than colour in a paragraph). Cards lift 4px on devices that hover. The phone
  menu drops open like a blind (a clip, so its links never move under a quick
  tap), only with its script. FAQ rows open and close to their height: by CSS
  where the browser can animate to `auto`, by the script elsewhere (iPhone
  Safari), at once when a link such as `/#refunds` opens them (so the jump
  lands true), and with no script at once, as before.
- **No blur anywhere, now including the header,** whose `backdrop-filter`
  is removed and its background is solid paper, lifted or not (94% and 98% paper with no blur let the page show through).
- `test/unit/site-motion.test.ts` checks every rule: no blur or
  backdrop-filter on the page; no opacity or filter in the motion system but
  the snapshots; and no other opacity transition or animation on the page but
  the two that predate it (the menu's close fade, decision 0117, and the wide
  "Three steps" story's swap and dimming above). `e2e/site-motion.spec.ts`
  checks reduced motion, the page width, the parallax's range, the keyboard,
  the FAQ rows both ways and the signature.

**Rejected:** loading the script on every public page (their tests hold them
to the menu's script, and the shared parts need none); a translated open for
the phone menu (a tap during it could miss); animating the FAQ rows with no
script (a link to `/#refunds` then landed thousands of pixels off as the row
grew under the jump).

## Addendum, 2026-12-30: motion v3 from Lowry's iPhone

`/site/motion-v3.js` replaces v2 on `/` (v2 stays in place, unreferenced, as
cached files do). Lowry's brief of December 30, from his own iPhone.

- **The motion script runs in `<head>`, without defer,** after the page's
  styles (`layout()`'s `headScripts`, the front page only; still external, so
  the CSP is unchanged). An iPhone paints before deferred scripts run, so v2
  never added `hero-in` there and iPhone visitors never saw the entrance. At
  the top of the page with no anchor and nothing painted, the script adds
  `hero-in` and `motion-on` at once; with an anchor or a restored scroll it
  adds `motion-on` after marking what is already on screen, as before. The
  rest waits for `DOMContentLoaded`. Lighthouse (mobile, median of five, same
  machine): LCP 2,560 ms before, 2,557 ms after; first paint about 210 ms
  later, the price of a blocking script.
- **Reveals are later and slower:** 30px, 780ms on `--ease-reveal`, 100ms
  between siblings, once an element's top passes 78% of the screen (not 92%).
  Nothing stays hidden: an element scrolled past is shown at once, one at the
  line is revealed, and at the page's end anything on screen is revealed.
  The panels' and steps' inner moves are slower to match, and settle after 2s.
- **The signature is no longer under the On site card on a phone** (720px and
  under: the stage is 812px tall and the card 46px from its bottom). It draws
  over 1.3s once its whole box is on screen, with no entrance delay when it
  starts below the first screen.
- **FAQ rows:** 400ms on `--ease-io`; the icon turns back to + as a close
  starts (`is-closing`, the script's path); a rapid re-tap measures after
  cancelling, so it never overshoots; the circle presses to 90%; controls with
  their own press feedback drop the grey tap flash, plain links keep it.
