# 0072 When the check-in page cannot load or send: the site's sentence, a paper sheet, and a slow-connection budget

**Status: Accepted (owner, December 14, 2026)** (PR-D of the December 14 build plan).

**Problem:** a visitor at a dock door or a gate often has weak signal. When the
check-in page could not load, the visitor saw "We couldn't load the sign-in
form" and a bare Try again, and when a sign-in could not be sent, "Sign-in
didn't go through". Neither told them what to do instead, and there was no
check on how long the page takes to appear on a slow phone connection.

## Decided

**After 8 seconds, the site's own sentence and phone number.** If the visitor
check-in page has not loaded its form within 8 seconds of the visitor opening
the link, or a sign-in has not been answered within 8 seconds of the tap, or
either fails outright, the visitor is shown
the site's sentence and, when the site gave one, a Call button (a `tel:` link).
Try again stays, as the second button. The default sentence, used until the
site writes its own:

- "Please write your name on the paper sheet at the front desk. We will add you."
- "Por favor escriba su nombre en la hoja de papel de la recepción. Nosotros lo agregaremos."

The owner edits both languages and the phone under Setup, Site look. They are
two new columns on `org_branding` (migration 0033): `fallback`, localized text
with the welcome line's rules (plain text, one line, English first) up to 200
characters, and `fallback_phone`, as typed, 7 to 15 digits (decision 0044).
Changes are audited by language and by "set" or "reset", never the words or
the number, as for the welcome line.

**What happens in each failure, and where the words come from:**

| Failure                                           | What the visitor sees                                                                                                                                                                | The sentence and number                                                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The page's HTML never arrives                     | The browser's own error page. The app cannot run.                                                                                                                                    | None on the phone. The paper sheet at the desk is the fallback.                                                                                                                                              |
| The HTML arrives, the app's JavaScript never does | A blank page. The app cannot run.                                                                                                                                                    | None on the phone (see Rejected).                                                                                                                                                                            |
| The form's config fails (no connection, 5xx)      | At once: the site's sentence, Call, Try again.                                                                                                                                       | Kept on the phone from its last successful load of this QR link (`localStorage`, `fallback:<token>`), with the site's name. A phone that never loaded the link gets the default sentence and no Call button. |
| The form's config is slow                         | The same screen at 8 seconds. The request carries on, and if it arrives the form replaces that screen by itself.                                                                     | As above.                                                                                                                                                                                                    |
| The sign-in POST fails (no connection, 5xx)       | The site's sentence and Call, above the Sign (or Continue) button, which sends again.                                                                                                | From the config already loaded.                                                                                                                                                                              |
| The sign-in POST is slow                          | At 8 seconds: "Still sending. This is taking longer than usual.", the sentence and Call. The button stays "Signing in…" until the request answers, so a sign-in is never sent twice. | From the config already loaded.                                                                                                                                                                              |

A staff preview (decision 0057) reads nothing kept on the phone and shows the
default sentence. On a kiosk tablet the number is still shown, so a visitor can
dial it from their own phone. Errors the site answered on purpose (a rate
limit, a changed agreement, a demo at capacity) keep their own messages.

**The form's request starts with the page.** A small script,
`public/entry-early-v1.js` (445 bytes gzipped, loaded `async` and allowed by
the existing `script-src 'self'`), starts the config request for `/e/<token>`
while the app downloads. The app takes that answer once (`api.entryConfig`) and
asks again itself on Try again. On Slow 4G this saves one round trip, about 600
ms. The JavaScript budget now counts every same-origin script in
`index.html`, not just the ones Vite builds, so this file is in the 90 KB.

**Print paper sheet.** Setup, Site look has a "Print paper sheet" button that
opens a one-page landscape PDF (`GET /api/staff/paper-sheet.pdf`, any signed-in
member of the site): the site's name, the sheet's number line, the instruction
in English and Spanish, and twelve rows. Its columns are the audit packet's
visit fields, with the packet's own words (`exports/labels.ts`), each heading
in English over Spanish: Signed in, Name, Company, Visitor type, Visiting,
Contact, Signature, Signed out. The packet prints the name as each visit's
heading; on paper it is a column. The sheet has no screening column: answers
are never written down or stored (decision 0021). The table is drawn by the
same code as the free tools' sheets (decision 0053, `sheetTable`); their
committed files are unchanged byte for byte.

**A slow-connection check in CI.** `e2e/slow-connection.spec.ts` runs on the
Android project (Chromium, where the DevTools protocol can throttle): Chrome's
"Slow 4G" preset (1.6 Mbps down, 750 kbps up, 562.5 ms latency, each throughput
at 90%) and a 4x CPU slowdown, a cold cache, the QR link's first screen. It
fails when Largest Contentful Paint is over 2.5 seconds and prints the figure on
every run. It adds one test of about 8 seconds to one of the three device jobs.
Measured locally: 2,536 to 2,736 ms before the early request (over budget),
1,872 to 1,968 ms after.

**The Team section's role list fits a phone.** Setup in Spanish on an iPhone
scrolled sideways by 43 px: Safari's engine draws a `<select>` as wide as its
longest option, whatever width the page gives it, and the invite list's options
were "role · what it can do" ("todo, incluida la facturación y administrar
propietarios"). The list now names the role, and what it can do is a line under
it. This is the same change as PR-J (#111), which met the same failure. It was
on main before this change; the Spanish Setup check here is the first to open a
staff screen in Spanish on an iPhone.

**The focus check measures the drawn frame** (added December 14, after PR-H
merged). The check that focus is never hidden (WCAG 2.4.11) failed 3 times in
80 on the iPhone project: each time the focused element was still below the
screen. WebKit scrolls a newly focused element into view on its next rendering
update, not during the key press as Chromium does. The check now measures
each element two animation frames after the Tab, as the screen shows it; what
it requires is unchanged. 80 of 80 passed after the change.

**The 8 seconds count from opening the link** (Lowry, December 14). A page
load's 8 seconds start when the visitor opens the link (the page's navigation
start, which `performance.now()` measures from), so the app's own download on
a slow phone counts too: the timer fires at 8 seconds less the time already
passed, and an app that starts after 8 seconds shows the fallback as its first
screen. A sign-in's 8 seconds still start at the tap. The browser suite checks
a slow load then a slow sign-in, a fast load (no fallback however long the
visitor then takes), and an app that arrives after 8 seconds; counting from the
app's start again fails the first and the last.

This also settles a one-off failure on the iPhone project (December 15, after
#122) that did not repeat in 120 runs: the load test reloaded the page under a
still clock and expected the timer at exactly 8 seconds after "Loading…".
Each scenario now opens the link in a fresh page whose clock starts with it,
and the 8 seconds are measured by the page's own time since opening.

## Rejected

- **A watchdog for a page whose JavaScript never arrives.** It would have to
  be inline in `index.html`, which the Content Security Policy forbids, or
  another file that fails to arrive for the same reason. The paper sheet covers
  this case.
- **Cancelling a sign-in after 8 seconds.** The server may already have
  recorded it; sending again would make a second visit. The request is left
  to finish.
- **Writing the preload into `index.html` on the server.** The browser tests
  serve the app with Vite's preview server, not the API, so the check would
  have measured a different page from production.
- **Keeping the sentence in the app's own code per site.** It changes per site
  and per edit; the phone keeps what its last load said.

## Not checked here

Production serves the app's files through the API (`routes/web.ts`), which has
no compression of its own; the browser tests' preview server gzips. Whether
phones get the JavaScript compressed in production depends on what sits in
front of the API, which this change did not look at. If it is not compressed,
the first download is about 284 KB, not 87 KB, and the page is slower than the
CI figure.
