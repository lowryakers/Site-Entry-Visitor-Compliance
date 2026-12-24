# 0115 Site copy refresh, "Appointment & delivery scheduling" and the footer logo

**Status: Accepted (December 24, 2026).** Owner: Lowry. From Lowry's brief of
December 24, 2026. Builds on decisions 0047 (delivery scheduling), 0049 (the
demo band), 0079 (the copy rules), 0111 (the pricing list) and 0114 (the
palette). **Amends 0111** on one point (below); 0111 itself is not edited. No
migration.

## Decided

- **The front page's words are refreshed** section by section, as the brief
  lists them: the hero's lead says where the QR code goes and what the visitor
  does; the problem cards, the facts strip ("Just a QR code and a phone"), the
  industries heading and descriptions, the roll call and audit packet heading
  ("Ready for an evacuation. Ready for an audit.") and the closing heading
  ("Ditch the clipboard.") are new. The H1, the three steps, the pricing plans,
  the FAQ's first four questions, Refund & Cancellation, Your data and the
  contact card are as before.
- **The hero has no second line.** Its scheduling line ("Carriers can book…")
  is gone; scheduling has its own section after the video, as before.
- **"Try a check-in yourself" has two lines, by the rule that already splits
  its QR code from its button** (hover, a fine pointer and 900 px or wider).
  The desktop line says to use your phone, for the QR code beside it; the phone
  line does not, because the reader is already on one, and asks for no scan.
  The desktop link reads "or try it right here".
- **The video's line follows the cut.** With scheduling on (the full cut):
  "Setup, visitor check-in, appointment booking, start to finish." With it off
  (the core cut, no booking scenes): "Setup and visitor check-in, start to
  finish." The transcript and captions are unchanged; they match the audio.
- **Scheduling is "Appointment & delivery scheduling"** on the front page, in
  the Included list, in the footer and /llms.txt, and on /dock-scheduling (its
  title, H1, lead and steps; the address is unchanged). It names what the code
  takes: deliveries, pickups and visits (`BookingKind`), deliveries and pickups
  held to the site's dock doors (`usesDoor`), a 14-day window in 30-minute
  slots (`HORIZON_DAYS`, `STEP_MINUTES`), and a six-character code. With the
  switch off, none of it shows, as before.
- **The Included list** is: hands-on setup help for your first location,
  industry templates in English and Spanish, your written visitor entry
  procedure, the one-click audit packet (PDF and spreadsheet), host alerts by
  email, Slack, Microsoft Teams and Google Chat, pre-registration invites, and
  "30 days to download your records after your plan ends", always last. With
  scheduling on, its item goes just before that last line. "After your plan
  ends", not "after canceling": the Terms (section 4) give 30 days after the
  subscription ends, which is the close of the period already paid for, not
  the day someone cancels. "Hands-on setup help" replaces "Setup by us".
- **Amends 0111: text-message alerts no longer say why** they are left out.
  0111 gave them the parenthetical "alerts to the host by email, Slack,
  Microsoft Teams and Google Chat are included". Those alerts are now an item
  of the Included list, beside it, so the reason is on the screen without the
  parenthetical. Single sign-on and text-message alerts are the two left-out
  items without one; the test checks that the Included list names every
  channel instead.
- **One wording across the public site**: "at the gate" becomes "at the dock",
  "at the entrance" or "at the dock or entrance"; "works without signal"
  becomes "works offline"; "one tap" becomes "one click" where it is the audit
  packet (a roll call's check-off and reusing a certificate stay "one tap",
  being taps on a phone); "packs" become "industry templates" in the pricing,
  the feature comparison and Plain terms. The footer's "Visitor management for
  manufacturing" is "Manufacturing visitor sign-in" (its page keeps its
  address, title and H1). Every changed English line has its Spanish, marked
  for a native read where its file already is.
- **The dark footer's logo mark is Sunset Orange** (`#FF6B35`,
  `--accent-on-dark`), in a file of the public site's own,
  `entrisa-logo-horizontal-dark-sunset.svg`; the app keeps
  `entrisa-logo-horizontal-dark.svg`. The mark is a graphic, so it needs 3:1
  against the footer (WCAG 1.4.11): it is 4.34:1 on the footer's `--ink`
  (`#0B3B3C`), the white wordmark 12.32:1, and the glyph 5.96:1 on the orange.

## Kept as they were

The pricing paragraph, Refund & Cancellation and `<footer class="bottom">`
(what the payment processor reviewed, `stripe-reviewed.html`), every legal,
billing, refund and data-retention fact, and every URL.

## Tests

`test/invariants/contrast.test.ts` reads the footer logo's file from
`pages.ts` and its colours from the file, and checks each colour drawn on the
footer against the footer's own background, and the glyph against the tile
(3:1), so a new logo or footer colour is checked without anyone listing it.
`e2e/home-redesign.spec.ts` photographs the footer and measures the drawn
mark against the footer beside it. `site.test.ts` holds this record's
amendment of 0111. `e2e/demo.spec.ts` checks the band's line on a phone (no
"phone", "scan" or "QR") and on a desktop. `site-delivery.test.ts` places the
scheduling item just before the records line, and `home-delivery.spec.ts`
checks the video's line with scheduling on.
