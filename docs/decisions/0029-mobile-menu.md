# 0029 A phone menu in the public header, without script

**Decided:** at 480px and under, the shared public header (the front page and
the legal pages) shows the logo, **Start free trial** and a menu button. The
menu is a `<details>` element: no JavaScript, as decision 0020 requires. Open,
it holds **Pricing** and **Sign in** as full-width rounded rows under the
header. At 360px and under, the header's Start free trial is left out, because
it does not fit beside the logo and the menu button; the hero's button is just
below. Above 480px the header is unchanged: Pricing, Sign in, Start free trial.

**Why:** since #21, Pricing was hidden at 480px and under to keep the header on
one row, so phones, where most visitors arrive, could not reach Pricing from
the header at all.

**Known limit:** a `<details>` stays open after an anchor jump, so choosing
Pricing scrolls to the section with the panel still showing. While the menu is
open, `scroll-padding-top` is 244px (`html:has(details.menu[open])`), so the
pricing heading lands below the open panel instead of under it. A browser test
checks the heading ends up below the panel, and fails when the padding is not
there.

**Rejected:**

- **A `:target` menu.** The toggle would be a link, so it has no expanded
  state for screen readers, and it puts `#menu` in the URL and the history.
- **The popover API.** It also stays open after an in-page jump, so it does not
  solve the known limit, and it is newer than `<details>`.
- **A script that closes the menu on navigation.** It would be the first
  script on the public pages (0020).
