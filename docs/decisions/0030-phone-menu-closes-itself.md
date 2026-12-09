# 0030 The phone menu closes itself

**Decided:** the public pages (the front page and the legal pages) load one
small self-hosted script, `/site/menu-v1.js`, with `defer`. It closes the phone
menu (0029) when a link in it is chosen, when the visitor scrolls (more than
24px, so rubber-banding does not count), on Escape (focus goes back to the
menu button) and on a tap outside the menu.

- **External file, no inline script.** It sits in `apps/web/public/site/` and
  is served from there like the fonts.
- **Versioned name, cached for a year**, as for fonts (0028): served
  `public, max-age=31536000, immutable`. A changed script is `menu-v2.js`,
  with the `<script src>` moved in the same change. A test refuses a script
  in `/site/` without `-v<number>` in its name, and any page that asks for a
  script that is not there.
- **Closing before the jump** restores the normal 84px `scroll-padding-top`,
  so choosing Pricing lands the heading just under the header, with the menu
  closed.
- **The unsubscribe page does not load it.** Opening that page must run
  nothing (its test says so); its menu works as in 0029.

**Supersedes** the "Known limit" in 0029 (the menu stayed open after the jump
and visitors had to tap the X).

**Why:** tested live after #23, the menu stayed open after choosing Pricing,
even while scrolling the page.

**Without JavaScript:** unchanged from 0029. The menu opens and closes with its
button, and the 244px scroll padding while it is open still lands the heading
below the open panel. A browser test runs with JavaScript off to keep this
true.

**Amends 0020:** the public pages are still server-rendered HTML that reads
and works the same without JavaScript. The one exception is this script, and
it only closes the menu.

**Not done:** no Content Security Policy is set on the public site yet; this
change does not add one.
