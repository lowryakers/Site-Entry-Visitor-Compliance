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

## Addendum (December 22, 2026): the staff-side tabs in the staff app's look

Front desk and Setup no longer draw their samples inside the visitor check-in's
narrow column on a white page. They render one staff-side sample view in the
signed-in staff app's look: the `.staff-shell` warm page and its ~1040 px
column, the staff header (Entrisa's logo, a divider, "Sample Foods Plant"), and
the staff nav pills On site, Visit log, Invites, QR code and Setup (no
Billing). In place of Help and Sign out the header shows a "Sample staff view"
label that is not a control, so nobody thinks they are signed in.

The inner nav is a `nav` of buttons marked with `aria-current="page"`, never a
second set of tabs: the outer bar stays the only `tablist`. Its Setup pill is
the outer Setup tab; its other pills are views of the outer Front desk tab. The
address names only the outer tab (`#front-desk`, `#setup`), as before. The
views follow the real pages' layout and labels: On site (sign out with its
confirm step, roll call, Print list), Visit log (the auditor's downloads and
link, search, From date and the five views over made-up rows), Invites (the
real form's checks, the invited list), QR code (a QR code for a made-up link,
a poster preview, the tablet card) and Setup (all fifteen cards, with the
section menu on large screens). The section menu here never reads or writes
the address, unlike the real one, because the outer tab lives there.

This changes the look only. Every rejection above still holds: no staff screen
is mounted, no staff API or staff catalog is loaded (the views are rebuilt in
`entry/demo-staff/` with demo-only copy in `i18n/demo-*.ts`), there is no demo
user, nothing is written to the server or kept in the browser, and a reload
puts every sample back. Controls that would save, upload, invite or send say
they are a sample. Like the real log (0021), the Visit log and its packet
preview never show screening answers; a refused sign-in is "Not let in", never
why. All of it is fetched on the demo only; the initial JavaScript is
unchanged.

Tests: `e2e/demo-tabs.spec.ts` checks the inner nav and the outer tabs in step
in English and Spanish at 320, 390 and 1280 px (axe, no sideways scroll, no
cut-off text, 48 px targets, focus on the new heading, the fragment after a
reload), every view's local controls and that a reload resets them, that no
request but the app's own files is made (GET `/brand/` added for the logo and
heading font), and that no question's wording reaches the log or the packet
preview. `api/test/invariants/demo-kept-local.test.ts` walks every file the
demo's tabs import and fails on any staff screen, the staff catalog or an API
module, and on any fetch, browser storage, printing or address change in the
demo's own files.
