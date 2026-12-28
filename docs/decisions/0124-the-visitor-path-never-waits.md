# 0124 The visitor path never waits without end, and the kept queue always moves on

**Status: Proposed (December 28, 2026)**, fixes from the read-only review of
main at 6e34f5a (findings M2, M3, M8, M9, L1, L11). Amends decision 0120 (how
long a kept send is waited for) and decision 0090 (sign-in with no signal),
and keeps 0071, 0072, 0094 and 0021: no screening answer is kept or sent, and
nothing here changes what is kept.

## What happened

Decision 0120 bounded the kept queue's sends. The review found the same fault
in six more places: something a visitor, or the queue, waits on with no end.

- **M2. The pass.** `GET /passes/:p` that never answered showed "Loading…"
  for good, even on a phone that kept a copy of the pass. The copy was used
  only when the request failed.
- **M3. The returning check and the document step.** The returning check
  (decision 0035) from "Welcome back" and from the details, the certificate
  kept on the phone (decision 0096) sent at another site, and a document sent
  on a phone whose offline part could not be fetched, each waited for the
  server with no limit. A returning check that never answered held up the
  sign-in for good.
- **M8. The service workers** (`entry-sw.js`, and `app-sw.js` with the same
  code). A page request waited for the network with no limit, and a 5xx was
  passed through. Any 200 HTML was kept as the page to open with no signal,
  and keeping it dropped every kept file the new page did not name. A Wi-Fi
  login page (a captive portal answers 200 HTML for every address) replaced
  the tablet's kept page and emptied its files: the next reload with no signal
  showed the login page.
- **M9. A sign-in the server never takes.** Any failure of a whole send was
  "try later", a 400 or a 413 included. One kept sign-in the server refuses
  whole was sent again every 15 seconds for 7 days, and every sign-in kept
  after it waited behind it.
- **L1. A full device.** Writing a refusal's mark with the device full threw,
  and the throw stopped the send half way: a sign-in the server had just taken
  stayed, and was sent again. A file kept before its sign-in could be written
  stayed in IndexedDB with nothing naming it, past the 7 days.
- **L11. An answer that leaves a sign-in out.** The queue sent again at once,
  in a loop: 1,067 sends in 3 seconds in the test below.

## Decided

- **One bound, the queue's own.** Every limit here is `bounded()` from
  `bounded.ts` (decisions 0120, 0122): no new timeout helper. It takes one
  option, `visitor`: a request a person waits on goes through `stallBounded`
  alone, the flat 8 seconds of decision 0072 (`SEND_TIMEOUT_MS`), no part of
  the queue (it neither counts as a stall nor waits longer after one), and
  the signal coming back leaves it be. `stallBounded()` now also gives up a
  request that ignores its signal (a promise of the upload engine), so any
  promise can be bounded, on the same one timer. The queue's own sends
  behave exactly as before.
- **The pass** waits 8 seconds, then does what a failed request does: the pass
  the phone kept, else "We couldn't load…".
- **The returning check** waits 8 seconds, then covers nothing: the agreements
  are asked, as on any visit. A check from "Welcome back" that got no answer
  covers nothing at Sign in, rather than asking again for 8 seconds more;
  "too many requests" is asked again, as decision 0035 says. "Welcome back"'s
  other checks that Sign in waits on (a document on file, an invite) get the
  same 8 seconds. The check-in page is in the first download, so it reaches
  `bounded()` through its offline part (`KioskOffline.tsx`, fetched with the
  form); where that part could not be fetched, nothing is covered.
- **The document step**: issuing an upload, for a file chosen now or a kept
  certificate, waits 8 seconds without the upload moving on, then the form
  says "The file didn't send", or, on a kiosk, keeps the file (decision 0090).
  The 8 seconds start again each time the upload moves on (the file made
  ready, the issue sent), as in decision 0120.
- **The service workers** wait for a page 5 seconds, then open the kept page;
  so do a network error and a 5xx. With no kept page, the network's answer.
  A page is kept only if it names a built `/assets/*.js` file, as the app's
  page does; anything else (a login page) is shown, never kept, and drops
  nothing. The workers are served with no cache (`routes/web.ts`, max-age 0)
  and the browser compares them byte for byte at each visit, so the changed
  files reach every device as they are, under the same names.
- **A batch the server refuses whole** (400, or 413) is halved until the one
  it refuses is alone; that one is marked refused (`invalid_request`, or
  `too_large` for a 413), and the queue goes on. Refused, it stays on the device, counts as not sent, and is
  not sent again, as any kept sign-in the server refused (decision 0090); a
  phone says so, as for any refusal (decision 0094).
- **A batch the server fails on** (500; Lowry, December 28) goes one sign-in
  at a time for the rest of the run, so the others get through. One the
  server still fails on alone stays kept and is **never** marked refused: it
  is not sent again for 8, 16, 32 seconds, up to 60 (the stall wait's
  doubling), and those kept after it go on, on this run and later ones.
  Staff, and the phone's own line, see it as not sent yet. With decision
  0090's list of refusals (PR #214), any other error on a kept sign-in is a
  500 for the whole request; this holds for any 500, with or without it. A
  502, 503 or 504 is an outage, not a sign-in: still "try later".
- **A kept sign-in larger than the server takes** is never sent: the device
  checks its body against the server's limit first (`signInBodyLimit` in
  `@app/shared/rules`, one formula for both). Through a proxy the server's
  413 can arrive as a 502 or a cut connection (the preview's proxy does both),
  which the device can only take as "try later".
- **Staff see a refused sign-in as not sent, with why** (Lowry, December
  28). The tablet's On site now lists kept sign-ins in two parts: "Not yet
  sent" holds only those still kept and sent again (a lone 500 included),
  with "Sent when the signal is back"; a refused one is "Not sent:" and its
  reason in plain words, never the server's text: it did not match the
  site's form (`invalid_request`), its file is too large to send
  (`too_large`), or the site did not accept it (anything else). It is never
  said to be sent when the signal is back. The roll call still names both:
  the tablet let each of them in.
- **A full device never stops the send.** A refusal it cannot write, and a
  sign-in the server has that it cannot remove, are kept in memory for the
  page's life and written again with the next change; the list is written
  without the marks if it cannot be written with them. A sign-in whose list
  cannot be written takes its files with it.
- **No kept file outlives 7 days.** The 7-day cleanup (`expireOld`) also
  deletes every kept file that no kept sign-in on the device names, for any
  link. Nothing is deleted when the lists cannot be read.
- **An answer that leaves a sign-in out** ends the run, and the next send waits
  8, 16, 32 seconds, up to 60, the stall wait's own doubling (decision 0120).
  A complete answer starts it again.

## Checked

New browser tests, each failing on 6e34f5a and passing with the fix, on the
Android phone and the tablet (the visitor-path ones on phones only):

- `e2e/visitor-path-never-waits.spec.ts`: the pass never answers (with a kept
  copy, and with none); the returning check never answers (from "Welcome
  back", and from the details with a new email); a kept certificate sent at
  another site whose upload never answers; a phone whose offline part never
  loaded, its upload never answered.
- `e2e/kept-queue-moves-on.spec.ts`: an 8 MB PDF and drawn signatures over
  the limit, then a guest behind it; a batch of four refused whole (400); a
  send answered 413; a batch of three whose middle sign-in the server fails
  on (500, by a test route keyed on its id), then a fourth kept later; staff
  on the tablet seeing one refused and one waiting after a 500, in English
  and Spanish, each in its own part of the list (axe passes on it); an answer with no result (the loop); the device full as
  a refusal is marked; a file no sign-in names; and, for both service workers
  (Chromium), a login page, a page request that never answers, and one that
  answers 502.

On 6e34f5a: the guest behind a refused sign-in is never sent; with a 500,
neither sign-in around the failing one is stored; the login page
empties the kept files (13 to 0) and the reload with no signal shows it; a
hanging page request times the navigation out; the queue sends 1,067 times in
3 seconds; the pass shows "Loading…" after 12 seconds; the returning check and
the document step wait past 12 seconds.

## Rejected

- **A timeout of its own on each page.** Decision 0120's bound already
  exists; a second helper would drift from it.
- **Treating a 502 or a cut connection as a 413.** Either is also a server or
  network failing for a moment: the sign-in would be refused for good on a
  bad minute.
- **Dropping a sign-in the server refused whole.** It stays, marked, so staff
  see someone signed in on this device and not sent (decision 0090).
- **Bounding a page's lazy files.** A file of the page that never arrives is
  the same fault, everywhere on the page, and its own change.
