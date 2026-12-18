# 0102 The demo's tabs

**Status: Accepted (owner, December 17, 2026)** (PR 4 of the "five approved
features" brief). Extends decision 0049 (the live demo). Keeps decisions 0021
(screening answers are never kept), 0012 (fewest clicks) and migration 0022's
demo triggers, unchanged.

**Problem:** the demo shows one thing: a visitor's check-in. A plant manager
deciding whether to try Entrisa also wants to see a driver's booking, the front
desk's list and roll call, and what setup looks like. The demo site has no
users (0049, `users_refuse_demo`), so none of that can be shown from the server
without creating a demo user or letting strangers change shared demo state.

## Decided

**Four tabs on the demo, the check-in first.** Under the demo banner: "Visitor
sign-in", "Delivery / appointment", "Front desk", "Setup". The check-in is the
default and is the same check-in as before, so `/try` and every existing link
open it as they always did. A tab is named in the address as a fragment
(`/e/demo_sample_foods_entry#front-desk`) so a reload or a shared link opens the
same tab; the fragment never reaches the server.

**The ARIA tabs pattern**, not links: `tablist`, `tab` (`aria-selected`,
`aria-controls`), `tabpanel`; one tab stop, arrow keys, Home and End move and
select (automatic activation: nothing to wait for). Each tab is 48 px tall. On a
phone the bar scrolls sideways inside itself, the page never does, and the
current tab is scrolled into view. A tab once opened stays mounted, hidden, so a
visitor halfway through the check-in finds it where they left it. Each tab
opens with one plain line saying it is a sample.

**The three new tabs are sample data in the browser, and never call the
server.** Delivery / appointment is a booking as a driver sees it (kind, time,
prefilled name and company, Book, a sample confirmation code); it books
nothing. Front desk is the On site list and Roll call with five made-up people;
signing someone out and marking roll call change only the page, and a reload
puts the sample back. Setup shows the demo site's own agreements and questions
from the check-in's already-loaded configuration, read-only. No staff API call,
no demo user, no write: the only server writes on the demo remain the check-in's
own. `e2e/demo-tabs.spec.ts` fails if any request other than the app's own
files is made while the three tabs are used.

**Fetched on the demo only.** The tab bar and its text (`DemoTabs.tsx`,
`i18n/demo-*.ts`) are fetched when the configuration says the site is the demo,
and the sample tabs (`DemoSamples.tsx`) when one is opened. A real site's first
download is unchanged; `check-initial-chunks.ts` fails if either is pulled in.

## Rejected

- **A demo staff login, or staff routes that allow the demo.** Breaks 0049 and
  the `users_refuse_demo` trigger, and every stranger would see and change the
  same list.
- **The real staff screens with a stubbed API.** They import `staff-api.ts` and
  the staff catalog (900+ strings); a stub is one missed call from a real write.
- **Edits to the sample saved in the browser.** A reload resetting the sample is
  the plainer promise.
