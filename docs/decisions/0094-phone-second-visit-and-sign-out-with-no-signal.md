# 0094 A second visit and a sign-out with no signal on a visitor's own phone

**Status: Accepted (owner, December 15, 2026)** (PR-T of the December 14 build
plan). Builds on decision 0090 (sign-in with no signal on a kiosk tablet) and
uses its queue as it is. Amends decision 0072 (the paper-sheet fallback) on a
visitor's own phone that has loaded the form before, as 0090 did on a kiosk.
Keeps decisions 0021 (screening answers are never kept) and 0081 ("Welcome
back").

**Problem:** a driver or contractor scans the poster on the way in every day.
At a dock door or a back gate there is often no signal. Until now a phone with
no signal showed the paper-sheet screen on the second visit, and on the way out
the pass could not be loaded, so the visitor could not sign out at all and
stayed "on site" for staff and for a roll call.

## Decided

**After the first scan the phone keeps what it needs.** Once the form has
loaded with signal on a QR poster (never the demo, never a staff preview), the
page fetches its offline part (decision 0090's on-demand file) after the first
screen is up, and that part:

- keeps the site's form in localStorage (`entrisa:kiosk:config:<token>`, the
  same key as a kiosk's: visitor types, questions, agreements, host names; no
  visitor's data);
- registers `/entry-sw.js` for `/e/` only (never `/app`), and fetches the
  screens of a second visit and a sign-out ("Welcome back", the document step,
  the pass, the phone's own screens) so the worker keeps them. The worker keeps
  the page, built files and brand files, **never an `/api` answer** (unchanged
  from 0090). The CSP needed nothing new: the worker is same-origin under
  `script-src 'self'`.

Nothing of this is in the first download: initial JavaScript is **89.8 KB**
gzipped of 90 (main alone: 89.6 KB; this PR adds 0.2 KB, the glue in the
check-in page). `check-initial-chunks.ts` now also fails if the phone's words
(`phone-en.ts`) or its files (`PhoneOffline`, `phone-offline`) are in the first
download.

**A sign-in with no signal is kept, as on a kiosk, with its own pass.** Every
sign-in from a phone that has its offline part carries an id and a pass the
phone made (24 random bytes, the same as a pass the server makes;
`SignInRequest.passToken`, accepted only with `clientId`). With no answer in 8
seconds, or none at all, the sign-in is kept on the phone under that id
(decision 0090's queue, unchanged rules: never a screening answer, only
"passed" or "stopped"; sent oldest first; removed as soon as the server has
it; 7 days at most). The phone then shows **its pass, from what it kept**, with
a plain line above it:

> Not sent yet. Your sign-in is kept on this phone and will be sent when you
> have signal. Until then, do not clear this browser's history or website data.

Because the pass is the phone's own, the visitor can show it at the gate and
sign out with it before the server has it, and a sign-in whose answer was lost
and that is kept and sent again is one visit with the same pass. The server
stores the phone's pass with the visit (`POST /api/entry/:token/offline-visits`
now takes a QR poster's sign-ins, which must carry their pass; a kiosk's must
not, it is never given one). A pass another visit already has is refused (400),
never stored twice.

**A second visit with no signal** opens from the worker (or, with a weak signal,
from the page once the form has not come in 8 seconds) with the kept form:
"Welcome back" as usual (0081). Nothing can be said to be covered with no
signal, so every agreement is signed; the questions are asked fresh, as
always. The phone remembers the visitor and the pass as after any sign-in.

**A stop answer with no signal** follows the kiosk's rule exactly: screening is
decided on the phone from the kept questions (`stoppedBy`, the server's rule),
the site's stop message is shown at once, and the refusal is kept as "stopped"
with the name and contact only and sent later as an audit entry
`visit.blocked` with no question and no answer. Since decision 0091 (stop at the
questions screen), a phone with no signal stops at the questions exactly as a
kiosk does, with the same `keepFrom`; the kept refusal carries the phone's pass,
as every kept sign-in from a phone must.

**A site's safety video (decision 0089) with no signal** follows the kiosk's
rule (0090): the phone skips the video, the kept sign-in carries no video
fields, and the visit is recorded as not watched. While the sign-in waits, its
pass says plainly: "This site asks you to watch its safety video. With no
signal it could not play, so please see the front desk before you go in." The
reason "offline" and the staff flag come with PR-S's change for kiosks, on the
same server path, and reach a phone's kept sign-in with it. Broken on purpose:
without the line, its browser test fails (EN and ES).

**A sign-out with no signal** is kept on the phone
(`entrisa:phone:signouts:<token>`: the pass and the phone's time when Sign out
was tapped), the pass turns gray, and the line above says "Not sent yet. Your
sign-out is kept on this phone…". A sign-out with signal that gets no answer in
8 seconds is kept the same way (sent twice, a sign-out changes nothing). Kept
sign-outs are sent after every kept sign-in, so a sign-out never arrives before
its own sign-in, through `POST /api/entry/:token/passes/:pass/offline-sign-out`.
**The visit closes when the server receives it**, on the server's clock as
every sign-out (so On site now, roll call and every list stay on one clock),
with the phone's time beside it in `visits.offline_signed_out_at` (migration 0052) and both phone times in the audit entry. A visit already closed (by
staff, at the end of the day, or "replaced") is left as it is. The packet says
"Signed out offline 4:10 PM (the phone's clock), received at 5:02 PM"; the
spreadsheet has a "Signed out offline (the phone's clock)" column after 0090's.
0090's labels now say "the device's clock", since a phone's kept sign-in uses
them too. The same 7-day limit applies, by the server's clock (410).

**The open pass is kept** (`entrisa:phone:pass:<token>`: name, company, host,
site and time, as the site last showed it), so a visitor signed in with signal
in the morning can show it and sign out with none in the afternoon. **It is
deleted when the visit ends or 7 days after sign-in, whichever is first**
(Lowry, December 15): the visitor's own sign-out once it is sent; a sign-out by
staff or the site's automatic one as soon as the phone next hears of it (the
next pass check that answers); 7 days by the phone's clock, in the same cleanup
as kept sign-ins and sign-outs, which runs when the page opens and on its timer
and never waits on sending. Checked, each broken once on purpose and seen to
fail: gone after a sent sign-out (sent from the check-in page, so only the
sending can delete it); gone once the phone reconnects after a staff sign-out;
gone after 7 days and a minute with no sign-out. And a kept sign-out past 7
days is deleted with no signal while a younger sign-in still waits to be sent
(broken: the sign-out's own expiry removed, so it waits on sending).

**Nothing is dropped silently.** The phone keeps a short list of what it gave
up unsent (`entrisa:phone:unsent:<token>`: what, when and why only) and says it,
above the screens or as the pass page's own "Not sent" page, until the visitor
taps OK or Sign in again:

- waited more than 7 days: "Your sign-in from Dec 7, 2026, 4:46 PM was not
  sent. It waited more than 7 days for signal. Please tell site staff." (the
  same for a sign-out);
- refused by the site (it could not have come from the form): "… was not sent.
  The site could not accept it. Please tell site staff."

**The site's 7 days too (decision 0128, December 28).** A kept sign-in the
site refuses as older than 7 days by its own clock (410 `offline_expired`,
when the 7 days end while it is on its way) is said exactly as the phone's own
7 days are, once; its kept sign-out and its pass go with it, unsaid. Until
then the queue forgot it with nothing on screen, and the phone said only that
its sign-out "could not be accepted". And the cleanup runs one at a time, so
a phone woken with focus, pageshow and visibilitychange together says each
expired sign-in once, not twice.

**Safari clearing the phone's data.** Safari may delete a site's storage after
7 days without a visit, and a visitor may clear history; then the phone itself
has nothing left. So the pass page's address carries the fact: a kept sign-in's
pass opens at `?kept=in`, a kept sign-out's at `?kept=out` (an open tab keeps
its address when storage is cleared). Opened again with nothing kept:

- the site does not have the visit: **"Your sign-in was not sent. It was
  deleted from this phone before it could be sent, when the browser's data was
  cleared. Please sign in again."** with Sign in again;
- the site has the visit still open: "Your sign-out was not sent… You are still
  signed in. Please sign out again.", above the pass and its Sign out;
- no signal to ask: "This phone no longer has what was waiting to be sent, and
  with no signal it cannot check whether it was sent. Open this page again when
  you have signal, or tell site staff."

Once what was kept is sent, the address drops `?kept`. The phone also asks the
browser to keep its storage (`navigator.storage.persist()`) when it keeps
something; nothing depends on the answer. **Not covered:** with the pass page
closed and its tab gone, a cleared phone has nothing left to say anything
from; the waiting line tells the visitor not to clear data until it is sent.

**With decision 0072, on a phone that has its offline part:**

| What happens                           | Before (0072)                       | Now                                                                                     |
| -------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| The form fails or takes 8 s, kept form | The site's sentence and paper sheet | The kept form, at once ("Welcome back" for a remembered visitor).                       |
| A phone that never loaded the form     | The site's sentence and paper sheet | The same.                                                                               |
| The sign-in fails or has no answer 8 s | "Still sending…", sentence and Call | Kept on the phone under the same id; its pass, "Not sent yet". Late answer: the site's. |
| The phone cannot keep it               |                                     | Sentence and Call, as before.                                                           |
| The pass cannot load                   | "We couldn't load…"                 | The kept pass, with Sign out.                                                           |

The fallback suite now runs decision 0072's cases on a phone without its
offline part (the file blocked), which is where they still apply.

**Amends decision 0081's storage check, strictly (Lowry, December 15).** 0081
said the phone stores exactly the visitor's details, last type and host, and its
tokens, and its browser check found no question key in any stored value. The
phone now also keeps the site's form, which names its questions. The check
(PR-S's `e2e/kept-storage.ts`, now also used by `ten-minute.spec.ts` and
`phone-offline.spec.ts`; the phone suite adds the service worker's caches)
now requires the kept form to be **exactly the form the server publishes for
that link** (compared with `GET /api/entry/:token`), so nothing can hide inside
it; every other stored value still names no question at all. A kept sign-in's
screening is only "passed" or "stopped": the browser suite checks its fields
against the list a kept sign-in may have and finds no question key or wording
in it. The check's own test stores one answer inside the kept form and one
beside it, and the check reports both.

**At 7 days, everything is deleted, whatever its state (Lowry, December 15;
the same fixed rule as PR-S's kiosk).** A kept sign-in (waiting or refused by
the site) and a kept sign-out are deleted 7 days after the phone made them, by
its clock, with their files, the pass shown for them and the phone's pointer to
that pass. The cleanup runs once when the page opens, when the signal comes
back, and on the 15-second timer. What stays is the "Not sent" line (what,
when, why: no name, no id, no pass) until the visitor taps OK or Sign in
again. Checked: a sign-in kept, refused by the site, then 7 days and a minute
later: the phone's localStorage, sessionStorage, IndexedDB and caches hold
nothing of it (its id, its pass, its name); the same for a kept sign-in still
waiting (EN, ES) and for a kept sign-out. Broken on purpose: without the
cleanup all four fail.

**The "Not sent" page** has one heading ("Not sent"), the message itself on the
page, and Sign in again as its main button (the 7-day and refused cases, and
the case where the browser's data was cleared). With no signal and nothing left
on the phone, it says it cannot check and offers no new sign-in, which could be
a second one.

**A phone's battery (Lowry, December 17).** With nothing waiting to be sent,
an open check-in or pass page does no work on a timer except a cleanup every
15 minutes. What the phone keeps is read again only when it changes (here or
in another tab) or when the page is shown again, focused or reopened, never on
a poll. Sending is tried every 15 seconds only while something waits, and at
once when the browser says it is online. The 7-day cleanup (sign-ins,
sign-outs, the open pass) runs on page open, focus, being shown again,
'online', and on that 15-minute timer, so it never depends on sending. The pass
page's own live clock no longer re-reads anything kept. Found while checking a
slower iPhone CI job: a bisect on scratch branches showed the job times
followed CI load, not this code (the same commit took 23 to 26 minutes as the
pull request's run and 20 minutes as a branch push), but a phone polling every
2 seconds and trying to send every 15 with nothing to send costs battery all
the same. Checked: with nothing waiting, a minute on the open pass page and a
minute on the check-in page read nothing kept, and the 15-minute cleanup does
run; a pass page left open, untouched, deletes its pass within 15 minutes of
its 7 days. Broken on purpose: the 2-second poll back, or the 15-second loop
with nothing waiting, fails the first; no 15-minute timer fails both. The 2-second poll had also hidden a real bug: the
status line read what was kept when it was drawn but subscribed to changes only
after, so a change in between (the pass page switching screens just as a send
finished) left it saying "Not sent yet" after everything was sent. It now reads
again as soon as it subscribes. Seen about once in twelve runs of the second-visit
test; 0 in 32 with the fix, and back without it.

## Checked

- API (`phone-offline.test.ts`): a phone's kept sign-in sent four times, two at
  once: one visit, its pass the phone's; sent with signal, the answer lost,
  then kept: one visit; a pass without its id, and a pass reused: refused,
  nothing stored; a screening answer from a phone: refused; a kept sign-out:
  closed at receipt, the phone's time beside it, sent again (and twice at
  once): unchanged, one audit entry; before its sign-in: 404, then in order: closed;
  a visit already replaced: unchanged; 7.5 days old: 410; sent before it was
  made: 400; the packet and spreadsheet, EN and ES, show both clocks.
  `offline-sign-in.test.ts`: a QR poster's kept sign-in without its pass, or a
  kiosk's with one: refused.
- Browser (`phone-offline.spec.ts`, phone-android and phone-iphone): the second
  visit and the sign-out with no signal (EN, ES; WCAG 2.2 AA, no sideways
  scroll, targets), still there after a reload, then sent in order (sign-in
  before sign-out), once, with both phone times in the spreadsheet; a stop
  answer with no signal: the stop screen, a refusal later with no answer, and
  localStorage, sessionStorage, IndexedDB and Cache Storage hold no answer; the
  phone's data cleared (as Safari may): "unknown" with no signal, "not sent"
  with Sign in again once the site says it does not have it; a kept sign-out
  cleared the same way (EN, ES); 7 days by the phone's clock (EN, ES): "not
  sent", nothing at the site, OK clears it; a sign-in with no answer in 8 s is
  kept and a late answer makes it the site's (one visit). Chromium only: the
  poster opened with the network off, from the worker, the second visit and
  sign-out, the worker's caches holding only the page's files and never an
  `/api` answer (WebKit cannot load a page offline under Playwright, as in
  0071 and 0090).
- Broken on purpose: screening answers kept on a refusal fails the stop test;
  the `?kept` check removed fails the storage-cleared test; the 7-day notice
  removed fails both expiry tests; the phone's words imported in the first
  download fails `check-initial-chunks`; the server ignoring the phone's pass
  fails six API tests; a kept sign-out applied to a closed visit fails two.

## Rejected

- **Background Sync to send from the worker.** Safari has none; the page sends
  when it is open, which is when the visitor is at the gate.
- **Caching the form's API answer in the service worker.** The same reason as
  0071 and 0090: data in a second place no code clears.
- **The phone's time as the sign-out time.** A wrong clock would put the record
  out of order; both are shown instead, as for 0090's sign-ins.
- **A cookie set by the server to notice storage clearing.** No server to set
  it while there is no signal, and clearing history removes it too.

## Later

- A phone's kept visit is not linked to its returning token (0035), so its
  signatures do not cover the next visit's agreements on this phone.
- The privacy notice line 0090 queued should also name a visitor's own phone
  (its kept sign-in, sign-out and last pass, at most 7 days).
