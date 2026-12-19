# 0111 Pricing list, demo tabs on a phone, and "Book another"

**Status: Accepted (December 19, 2026).** Owner: Lowry. A polish batch from
Lowry's brief of December 19, 2026. Builds on decisions 0088 (pre-registration
invites), 0079 (the pricing words), 0066 (the feature comparison), 0109 (AI
reading of a contractor's certificate) and 0102 (the demo tabs). **Amends
0102** on one point (below); 0102 itself is not edited. No migration.

## Decided

- **Pre-registration invites are included, and listed as included.** They
  shipped with decision 0088 (migration 0043) but the front page still listed
  "Pre-registration" under Not included, and the comparison still said "Not
  offered today". The front page lists "Pre-registration invites" under
  Included. On the comparison the row is Included, sits with signing in, and
  is no longer under "Where others offer more today". Booking a dock time
  (decision 0047) is still switched off, and its wording is unchanged.
- **Each remaining Not included item says why, in a short muted parenthetical**,
  so it reads as a choice and not a missing feature: printed badges (a pass on
  the visitor's phone instead), visitor photos and ID scans (less personal data
  stored), text-message alerts (email alerts to the host are included). Single
  sign-on has none. The front page's fine print no longer says "Text-message
  alerts and printed badges, if offered, are priced separately; nothing else
  is." It is one of the lines the payment processor reviewed, so its saved copy
  (`stripe-reviewed.html`) changes with this record. The conditional line in
  Plain terms is still true and stays.
- **The demo tab bar shows all four tabs on a phone, with no sideways
  scrolling.** This **amends 0102's "on a phone the bar scrolls sideways
  inside itself"**: on a 390 px iPhone, "Front desk" was cut off and "Setup"
  was off screen, with no cue that the bar scrolled. The labels are shorter
  ("Sign-in", "Delivery", "Front desk", "Setup"; "Registro", "Entrega",
  "Recepción", "Configuración"). Each tab's sample line and panel heading still
  say what it is. Even with the shorter labels, the four Spanish tabs do not fit
  in one row at 320 px ("Configuración" alone is about 95 px), so below 640 px
  the tabs are two rows of two, in reading order, in both languages. From 640 px
  up they are one centered row, as before. The ARIA tabs pattern, the single tab
  stop, the arrow keys, Home and End, the 48 px minimum each way and the visible
  focus are unchanged. The arrow keys follow reading order, which matches the
  grid.
- **"Book another" works.** It and the booking form's "Book" were the same
  `<button>` node to React (each the only child of the screen's footer, with no
  key). A real tap, click, Enter or Space set the booking back to the form, the
  node became `type="submit" form="demo-booking"`, and the browser then ran the
  click's default action on it, which booked again. The two buttons now have
  their own keys. The front desk's "Back to who is on site" cannot swap with a
  submit button (the screen it opens has no footer), and no other demo button
  can.
- **Every sample screen change goes back to the top of the page** (booked, Book
  another, roll call opened and closed) and focuses the new heading without
  scrolling, as `useNewScreen` does, so the tab bar stays in view under the
  demo banner.

- **/contractor-coi-tracking says what /contractor-sign-in says about the
  date** (decision 0109). Entrisa reads the certificate and fills in the
  expiration date when it can read it clearly, the contractor checks it before
  it is saved, and the contractor types it when it cannot be read clearly.
  Staff can open the file and what was read from the visit. The FAQ asks "Does
  it read the date off the certificate?" on both pages, with the same answer.
  This **amends 0107's** "the COI page says the contractor types the
  expiration date and never suggests Entrisa reads it (certificate reading is
  not live)". That held only while reading was not live. Its test now holds
  the page to 0109's wording instead: same question and answer as
  /contractor-sign-in, the old claim gone, never "verified", nothing
  "automatic". This item depends on reading being on in production.

## Tests

`e2e/demo-tabs.spec.ts`: every tab whole on the screen at 320, 360, 375, 390
and 430 px in English and Spanish, with no sideways scroll in the bar or the
page, each tab at least 48 px each way, and axe. One centered row on a tablet.
"Book another" by a real tap, a click, Enter and Space, with the form still
there a second later, the page at the top and the tab bar below the banner.
Roll call opened and closed back at the top. API: pre-registration invites
under Included and not under Not included in both languages, every left-out
item but SSO says why, and the fine-print sentence is gone. The comparison's
row is Included, in the sign-in group, on every format. `/security` lists
exactly the sub-processors the current Privacy Policy lists, inside a scrolling
region.
