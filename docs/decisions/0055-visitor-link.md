# 0055 "Visitor sign-in by Entrisa" under the visitor screens

**Status: Proposed.** For the owner to accept. The owner can change the default
in review.

**Changed by decision 0097:** the link now goes to `/for-your-site` through a
counting redirect on the app's address, and its target is 44px or more. The
label, the switch and everything else below stand.

**Problem:** every visitor who checks in at a customer's site is a person who
works at, or visits, other plants and warehouses. Today nothing tells them what
they just used. A small, quiet line naming the product is the usual way a
self-serve tool is found by the next customer. It must never get in the way of
signing in or out, never pull a visitor off a shared tablet, and never carry
anything about the visitor or the site.

**Decided:**

- **One line, at the very bottom.** "Visitor sign-in by Entrisa" (es: "Registro
  de visitantes con Entrisa") under every check-in screen (EntryPage) and the
  pass (PassPage). It is rendered by `Screen` after the footer, never inside it,
  with 32px between it and the last button, so it is never tapped in place of
  Continue or Sign out. Muted text (`--color-ink-muted`, 7.5:1 on white),
  underlined, at least 24px tall (WCAG 2.5.8); not a main control, so not 44px.
- **The same link for everyone.**
  `https://entrisa.com/?utm_source=entrisa-app&utm_medium=referral&utm_campaign=check-in`
  (or `visitor-pass`). `target="_blank" rel="noopener"`, with screen-reader text
  "(opens in a new tab)". No cookie, no ID, nothing about the visitor or the site
  in the URL. `noopener` without `noreferrer`: the browser's own referrer policy
  applies, as for any other link.
- **On by default; any site's owner or admin can turn it off.** A switch in
  Setup → Site look, saved as soon as it is flipped, through the same
  `PUT /api/staff/branding` as the color and welcome line (owner and admin only;
  staff get 403). Each change is one `entrisa_link.changed` audit row with
  `from` and `to`, like the other look settings. There is one plan (decision 0010) and no free tier, so there is no tier to tie it to.
- **Stored with the look.** `org_branding.show_entrisa_link boolean NOT NULL
DEFAULT true` (migration 0025). No row still means every default, so the link
  is on for every site that never saved a look. The row's check now also allows a
  row that only turns the link off, and a row back at every default is deleted.
- **Decided on the server, in one place.** The entry config's
  `site.entrisaLink` and the pass's `entrisaLink` are `show_entrisa_link` and
  "this entry point is not a kiosk". The page also checks `site.kiosk`.
- **Never on a kiosk tablet** (a shared tablet must not steer the next visitor
  away), **never printed** (`print:hidden`), and **never on the poster** (staff
  screens have no link context). The demo site (decision 0049) shows it, as any
  site with the default does.

**Rejected:**

- _Tying it to a plan._ There is one plan.
- _Putting it in the footer._ Next to Sign out it would be tapped by mistake.
- _A per-site or per-visit tag in the URL._ It would tell Entrisa which site a
  visitor came from. The campaign says only which screen.
- _A Save button for the switch._ A switch takes effect when flipped (Apple
  HIG). One click, not two (decision 0012).
