# 0090 Sign-in with no signal on a kiosk tablet

**Status: Accepted (owner, December 14, 2026)** (PR-S of the December 14 build
plan). Amends decision 0072 (the paper-sheet fallback) on a kiosk tablet only.
Builds on decision 0071 (roll call with no signal) and keeps decisions 0021
(screening answers are never kept) and 0081 (no "Welcome back" on a kiosk).
**Amended by decision 0124:** a kept sign-in the server refuses whole (400,
413, or larger than its limit) is marked refused like any other; a kept file
no kept sign-in names is deleted at the 7-day cleanup; the page's worker opens
the kept page after 5 seconds or a 5xx, and keeps only the app's own page.

**Problem:** a kiosk tablet at a gate or dock door loses its signal for minutes
or hours. Until now every sign-in needed the server: with no answer in 8
seconds the visitor was sent to the paper sheet (0072), and a tablet that
reloaded with no signal could not open the form at all. Worse, on a weak
signal a sign-in could reach the server while its answer was lost; sending it
again would have made a second visit.

## Decided

**Every kiosk sign-in has an id the tablet makes** (a random UUID, made at the
final tap). With signal it is sent with the sign-in as before (`clientId` on
`POST /api/entry/:token/visits`). If no answer comes within 8 seconds, or none
at all, the tablet keeps the sign-in under that same id and sends it later
through `POST /api/entry/:token/offline-visits`. The server stores one visit,
or one refusal, per id per site, whichever way it arrives and however often:
`visits.client_id` and the refusal's audit entry are unique per site, and the
server takes a transaction lock on the id before it looks. An online sign-in
whose id the server already has is answered 409 `already_received`.

**What the tablet keeps, and where.** Everything is in the tablet's own
storage, by entry token, and none of it is a screening answer:

- `entrisa:kiosk:config:<token>` (localStorage): the sign-in form it last
  loaded. The site's form only: visitor types, questions, agreements, host
  names. Kept each time the form loads with signal.
- `entrisa:kiosk:queue:<token>` (localStorage): each finished sign-in, oldest
  first: its id, the tablet's time, the visitor type, name, contact, company,
  host, the answers to questions that are not screening questions, the
  signatures (typed or drawn), and **"passed" or "stopped"**. Never a
  screening question's key or answer.
- IndexedDB `entrisa-kiosk`: a document's file, by sign-in id, until it is sent.

A sign-in leaves the tablet, with its files, as soon as the server has it.
One not sent after **7 days** (by the tablet's clock) is removed unsent, and
the server refuses one older than that by its own clock (`offline_expired`,
410), so a tablet found in a drawer cannot add visits to a closed week.

**The 7 days hold whatever state a kept sign-in is in** (found by the Privacy
review, PR #147; fixed December 15). The tablet deletes every kept sign-in
older than 7 days, with its signatures and files, whether it is waiting or was
refused by the server, each time it opens the kiosk page, when the signal comes
back, after each new sign-in and every 15 seconds. Before this, a tablet whose
kept sign-ins were all refused skipped the cleanup and kept them with no limit.
A kiosk upload never named by a kept sign-in is swept and its object deleted
from the bucket once its 7-day hold is over. Checked: a sign-in with a file,
refused by the server, still on the tablet at 6 days and gone from
localStorage and IndexedDB at 7 days and a minute (browser, every device);
the same at 7 days and a minute when the page is opened, with no other trigger;
an unused kiosk upload still in the bucket at 6 days and gone from it, not just
marked expired, after the sweep and the deletion job (API). Broken on purpose:
the cleanup skipped when every sign-in is refused, the cleanup not run at page
open, and the deletion job not deleting each fail their test. The browser tests for the 7 days cut the signal by failing every request, not
with the browser's offline switch: under that switch WebKit (the iPhone
project) also refuses to read a file the visitor chose ("could not be read"),
which a phone with no signal does not; the same reading passes on WebKit with
every request failing (CI, December 17). The same work
found that a tablet losing its signal before the document step's code had
arrived could not show that step; the kiosk now fetches it as soon as it
starts.

**Screening runs on the tablet, from the questions it loaded,** with the same
rule as the server (`stoppedBy` in `@app/shared/rules`). The answers exist only
in the page's memory while the visitor is on the form, as they always have on
a phone; what is written to storage is only the outcome. A stopped sign-in is
kept as "stopped" with the visitor's name and contact and nothing else (no
signatures, no files), and the visitor sees the site's own stop message as
online. It is sent as a refusal and recorded as one is online, an audit entry
`visit.blocked`, without the question or the answer. The API refuses a kept
sign-in that carries a screening answer (400), so the rule holds even if a
tablet's code is wrong. For a passed one, the server rebuilds which questions
were asked from "passed" (each screening question asked answered with its
allowed answer), so the visit's record reads "Passed screening" exactly as
online.

**Stopping at the questions with no signal (decision 0091).** Where the site
checks the answers as the visitor leaves the questions, a tablet with no answer
(none, or none in 8 seconds) decides on the tablet, with the same rule. A stop
is kept as a refusal, with no answer, and the visitor sees the site's stop
message there, as online; a pass goes on to the rest of the sign-in. Checked
in the refusal test above (storage read during the check and after); with the
tablet's own decision removed, the visitor sees the paper-sheet notice instead
and the test fails.

**Documents wait for signal.** With no signal, the document step keeps the
photo or PDF on the tablet (the inline path of decision 0058, never the
bucket's), and it is sent inside the kept sign-in. A sign-in with such a file is
sent alone; others go 25 at a time.

**A tablet that says it is online but reaches nothing** (Wi-Fi with no
internet; also how WebKit behaves under the browser suite's offline switch)
cannot know it has no signal until a request fails. When the document step
cannot send the photo to the bucket for want of a connection, or cannot even
fetch the code that sends it, or gets no answer within the sign-in's 8
seconds (decision 0072: on weak Wi-Fi a request may hang rather than fail),
the tablet marks
itself offline, keeps the same file itself, and goes on to the
agreements on the same tap: the visitor neither chooses the file again nor is
stuck. The kiosk also fetches that code as soon as it starts. Checked on every device with every request failing while the tablet
still says it is online; without the fallback the tablet stays on the document
step and the test fails.

**A file that reached the bucket before the signal dropped is attached when
the sign-in arrives** (Lowry, December 15). The tablet keeps the file's upload
id with the sign-in, not the file. When it arrives, the server checks the
upload is this site's (its location, from a QR or kiosk page), of the kind
named, and attached to nothing, then asks the bucket as a sign-in with signal
does (decision 0058): what is stored and sealed is the server's own copy and
the hash it computed, never what the tablet declared. A file the bucket
refuses (not a photo or PDF) is left out and the visit shows the document as
missing; an upload attached elsewhere, or another site's, refuses the
sign-in. A resend is answered from the visit already stored and never touches
the file again, so the file is attached once. An upload issued to a kiosk
page, or to a QR poster's page (a visitor's own phone keeps sign-ins too,
decision 0094; December 28), is **held for 7 days** instead of 15 minutes
before an unused one is swept from the bucket, so it is still there when the
kept sign-in arrives; a retry never shortens the hold. **An upload whose hold
ran out before the sign-in arrived** (swept, or past its time and about to
be; one issued before this change was held 15 minutes) is this site's and
attached to nothing, so it is treated as a file the bucket refuses: the visit
is stored without it and shows the document as missing (December 28; before,
the sign-in was refused, the phone kept it as refused for good and dropped
its kept sign-out). Checked:
the file uploaded, the signal dropped before the last signature, the first send
reaching the server with its answer lost and the tablet sending again: one
visit, the file on it once, current (browser, every device); in the API, three
hours of sweeps first, then three sends, two at once: one visit, one document,
one link, the document's hash the file's own; the same upload named by a
second sign-in or another site's tablet: refused; a phone's kept sign-in
naming an upload already swept, and one past its hold not yet swept: both
stored, the document missing, neither file attached. Broken on purpose: the
server leaving the named file out makes the browser test find the document
missing; a kiosk upload not held makes the API test find it swept; a QR
upload held 15 minutes, or a lapsed upload refused again, fails its API test.

**The person is already inside, so the server records what the tablet
recorded.** A kept sign-in is not refused for a rule that changed after the
tablet loaded the form: an agreement re-issued since (the signature is
recorded against the revision the visitor saw, still checked by its words'
hash), a visitor type turned off, the site's documents rule (missing or
expired documents are flagged for staff, never "blocked"), or the day's
upload limit (the files are not stored and staff see why, decision 0048).
Nor, since December 28: a host turned off since (the visit keeps the host's
id and name; no host is emailed for a kept sign-in anyway; a host id this
site never had keeps the name the device sent), a document the type no longer
asks for (stored with the visit, whose required list is the type's now), a
file kept on the device that is not a photo or PDF of at most 8 MB (left out,
the document missing, as the bucket's refusal), or questions changed since
(answers are recorded against the questions as they are now: one to a
question removed or no longer asked is left out, a required one added since
is recorded unanswered, one that no longer fits its question is recorded as
given). It is refused only when it could not have come from the form or when
it is too old. A refused one stays on the device, marked, and is not sent
again; it counts as unsent.

**Refused only for these reasons** (`KEPT_REFUSALS` in
`offline-sign-in.ts`; December 28). Each is answered for that sign-in alone;
the batch route answers **any other error as the server's** (500), so the
device keeps the sign-in and sends it again, and the log names the check. A
refusal added later anywhere on the way therefore drops nothing until it is
added to this list, to the code's and to its test, which compares the three:

- `pass_mismatch`: a phone's kept sign-in without the pass it made, or a
  tablet's with one (decision 0094).
- `sent_before_made`: recorded more than 2 minutes after it was sent.
- `expired`: older than 7 days by the server's clock (410 `offline_expired`).
- `unknown_type`: a visitor type this site never had (types are turned off,
  never deleted).
- `screening_answer`: a screening question's answer (decision 0021).
- `stopped_with_evidence`: a stopped sign-in with a signature or a file.
- `foreign_agreement`: an agreement revision this site never had.
- `wording_mismatch`: a signature whose words' hash is not the revision's.
- `signed_twice`: the same agreement signed twice.
- `document_twice`: the same document kind given twice.
- `pass_taken`: a phone's pass another visit already has.
- `upload_not_ours`: an upload attached to something else, another site's,
  or of another kind than named.

Checked (API): the list against this section; a check on the way made to
refuse gives a 500 and stores nothing, and the same sign-in sent again is
stored; a host turned off, a document no longer asked for, and questions
changed, each stored where they were refused before. Broken on purpose: the
route answering any error per sign-in fails the 500 check.

**A kept sign-in replaces only the visits that began before it** (December
28). A visitor signed in with a kept sign-in replaces an open visit of theirs
at the site only if that visit began before the kept one was recorded (the
device's time moved to the server's clock, as for the 7 days). A visit began
at its `signed_in_at`, or, for a kept one (whose `signed_in_at` is when it was
received), at its own recorded time moved the same way.
If they have a visit signed in since, the kept one is the one replaced: it is
stored already signed out (`replaced`, at the time it is stored), and the
newer visit stays open. Checked: a visit signed in online at 9:00 and a kept
sign-in recorded at 6:00 arriving at 10:00: the 9:00 visit stays open; one
recorded after 9:00 still replaces it; two kept sign-ins arriving newest
first leave the newer open. Broken on purpose: without the time condition the
9:00 visit is closed; comparing a kept visit's `signed_in_at` instead of its
recorded time closes the newer kept visit (both fail their tests).

**Both times are stored.** A kept visit's `signed_in_at` is when the server
received it (the server's clock, so the record and every list stay in order),
with `offline_recorded_at` (the tablet's clock when the visitor finished) and
`offline_sent_at` (the tablet's clock when it sent it) beside it. The audit
packet labels the visit **"Recorded offline 9:02 AM (the tablet’s clock),
received at 10:14 AM"**, and the visits spreadsheet has a "Recorded offline
(the tablet’s clock)" column, before the covered-agreements column so the
others keep their places. A tablet whose clock is an hour off shows both
times, an hour apart. The 7-day limit is checked on the server's clock: the
tablet's time is moved by the difference between its clock and the server's at
sending.

**The records seal (decision 0082) places a kept sign-in on the day it was
received.** Every evidence row it writes (the visit's signatures, its document
and the document's link to the visit, the audit entries) takes the database's
own time of writing, never the tablet's, so a sign-in sent days late lands on
the day the server got it and never changes a day already sealed. The
tablet's times are only in the two `offline_` columns, which the seal does not
read. Checked: day D's evidence digest is taken, a sign-in and a refusal
recorded on D are received today, and D's digest is unchanged while today's
grows by exactly their rows; with the tablet's time on the signatures, the
check fails.

**A site's safety video (decision 0089), with no signal** (Lowry, December
15, option 2). A tablet that knows it has no signal cannot play the video or
check a phone's ticket, and the video is not kept on the tablet. So it does
not stop at the video: the sign-in is kept, and its last screen, with no name
on it, says: "The safety video couldn’t play without a connection." / "Please
see the front desk before entering." (Spanish in usted: "El video de seguridad
no se pudo reproducir sin conexión." / "Por favor, pase a la recepción antes de
entrar.", to be read by a native speaker). When the sign-in arrives, the visit
is stored with `visits.video_not_watched = 'offline'`, set with the row (no
sealed table is updated, and visits are not sealed), and the audit entry says
so. Staff see "Safety video not watched (offline)" on the visit log, on site
now and the visit page. No watch is recorded, so the visitor's next sign-in
with signal asks for the video as usual. A video played to the end at the
gate before the signal dropped is sent with the kept sign-in, as online, and
recorded as a gate watch, not flagged. Kept sign-ins still email no host.
Checked in the browser on every device, in English and Spanish: the screen
(WCAG 2.2 AA, no sideways scroll, 44 px targets, no name), the flag on the
log and the visit once sent, and the video asked for on the next sign-in with
signal. Broken on purpose: the server not setting the flag fails the flag
check; a tablet that still thinks it is offline once the signal is back skips
the video on the next sign-in and fails that check. In the API: the flag set
once however often it is sent, no watch, a gate watch before the drop
recorded and not flagged, and no flag at a site with no video.

**The host is not emailed** for a kept sign-in: "has arrived" or "is waiting at
the gate" would be untrue hours later. The done screen says so plainly: "There
is no signal right now. Your sign-in is kept on this tablet and will be sent
when the signal is back." in place of "{host} has been told you're here."

**Sent in order when the signal is back:** at once when the browser says it is
online, after each new sign-in, and every 15 seconds while anything waits. A
send stops at the first failure and starts again from the oldest.

**On the tablet, while anything waits,** a line above every screen: "3
sign-ins on this tablet are waiting for signal to be sent." After **24 hours**
it becomes a line for staff, in the warning style: "Staff: 3 sign-ins on this
tablet have not been sent for more than a day. Check the tablet's connection."
That is the alert: a tablet with no signal for a day can reach no one else, so
it says so where staff pass it. Never a name.

**The tablet's On site now and roll call.** When staff open the staff app on
the tablet itself (the same browser, so the same storage), On site now lists
the people the tablet has not sent yet, each tagged **"Not yet sent"** with the
tablet's time, and counts them. Its roll call warns, by name: "Not on this list
yet: signed in on this tablet with no signal. Look for them too: Ana Gate." They
cannot be marked on the server's roll call until the server has them. Signing
staff out does not remove the queue: it is the tablet's, not the staff member's
(decision 0071's keys are per staff member; these are per entry token).

**How the kiosk page is kept available with no signal: `/entry-sw.js`.** A
service worker registered only by the kiosk's own code, for `/e/`. It is the
staff app's worker (0071) for the check-in page: the page is always fetched
first and the kept copy used only when that fails (so a deploy reaches every
tablet that has signal); built files, the brand's files and the early config
script (0072) are kept; **never an `/api` answer**. Visitors' own phones do
not register it yet.

**With PR-D's fallback (decision 0072), on a kiosk that has its offline part:**

| What happens                                   | Before (0072)                       | Now, on a kiosk                                                                    |
| ---------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------- |
| The form's config fails or takes 8 s           | The site's sentence and paper sheet | The form the tablet kept, at once. The request goes on; if it arrives, it is used. |
| A kiosk that never loaded the form             | The site's sentence and paper sheet | The same: there is nothing kept to sign in from.                                   |
| The sign-in fails (no connection, 5xx)         | Sentence and Call above the button  | Kept on the tablet; the done screen says so.                                       |
| The sign-in has no answer in 8 s               | "Still sending…", sentence and Call | Kept on the tablet under the same id. A late answer removes the kept copy.         |
| The tablet cannot keep it (storage refused)    |                                     | Sentence and Call, as before.                                                      |
| An answer the site gave on purpose (409, 429…) | Its own message                     | Its own message, unchanged.                                                        |

A staff preview (0057) never keeps anything and is unchanged. A visitor's own
phone is unchanged.

**The visitor's first download grows by 0.7 KB** (88.0 to 88.7 KB gzipped, of
90): the check for a kept form and the glue in the check-in page. The queue,
the files store, the worker's registration, screening on the tablet and the
tablet's words (`kiosk-en.ts`, `kiosk-es.ts`) are in the on-demand file
`KioskOffline` (3.0 KB gzipped), fetched only when the form says it is a
kiosk, and `check-initial-chunks.ts` now fails if any of it is in the first
download.

**Built for the visitor's own phone next (PR-T).** `kiosk-queue.ts` knows
nothing of kiosks: it keeps, sends in order and forgets, given a token and a
send function. `entry-sw.js` is scoped to `/e/` and keeps no API answer.
`claimClientId` on the server serves any entry point. A phone that registers
the worker from its own on-demand file adds nothing to the first download.

**Changed in the schema (migration 0051):** `visits.client_id`,
`offline_recorded_at`, `offline_sent_at`, `video_not_watched` (written once with the row; the times
only for a kept sign-in), unique `(org_id, client_id)`, and a unique index on
the refusal audit entries' `clientId`. No new table. `SignInRequest` takes an
optional `clientId`; `OfflineBatchRequest` and `OfflineBatchResponse` are new;
two error codes, `offline_expired` and `already_received`.

## Checked

- API: 200 kept sign-ins sent in batches, then each again, alone and all at
  once: 200 visits, 0 doubled. The same sign-in sent 8 times at once: one.
  Sent with signal, its answer lost, then kept and sent: one visit; online
  again: 409. A screening answer in a kept sign-in: refused, nothing stored. A
  refusal sent three times: one entry, no question, no answer. A clock an hour
  off: both times stored. 8 days old on a fast clock but 7 in truth: stored;
  7.5 days: refused. A re-issued agreement: the signed revision recorded. A
  QR poster: refused. The packet and spreadsheet label both clocks, EN and ES.
- Browser (every device): a sign-in with no signal, the done screen and the
  waiting line, On site now's "Not yet sent", the roll call's warning, then
  sent once and nothing left on the tablet (EN and ES, WCAG 2.2 AA, no sideways
  scroll); a refusal with no signal, with localStorage, sessionStorage and
  every IndexedDB store read during and after, holding no screening answer and
  the queue no screening question; a reload with the server unreachable, the
  kept form and queue still there and a second sign-in from it; a clock an
  hour behind, the spreadsheet's two times an hour apart; 200 kept sign-ins,
  a reload, then a signal that drops every third send and loses every third
  answer: 200 on site, 0 doubled, first sent oldest first. Chromium: the page
  reloaded with the network off, from the worker, queue intact (WebKit cannot
  reload offline under Playwright, as in 0071).
- Broken on purpose: answers kept on a refusal fails the storage test; the
  server's id check removed fails the 200 test (and the API's at-once test);
  the screening-answer refusal removed fails its API test; a Spanish
  placeholder dropped fails the catalog check, which now finds every
  `x-en.ts`/`x-es.ts` pair by name (the invite and auditor catalogs were not
  checked before).

## Rejected

- **Sending every kiosk sign-in through the queue, signal or not.** One path,
  but every kiosk visit would be labelled offline and the host never emailed.
- **Keeping the screening answers until sending, and screening on the
  server.** Health answers on a shared tablet for hours (0021).
- **Using the tablet's time as the visit's sign-in time.** A wrong clock would
  put visits out of order and into the wrong day; both are shown instead.
- **Emailing staff from the server when a tablet has not been heard from in a
  day.** A tablet switched off at night looks the same. Left for later, with a
  tablet's last contact if customers ask for it.
- **Caching the form's API answer in the service worker.** The same reason as
  0071: data in a second place no code clears.

## Later

- The privacy notice should say that a kiosk tablet keeps sign-ins finished
  with no signal (names, contact, signatures, documents; never screening
  answers) until they are sent, at most 7 days, and its last form. Queued for
  the next Privacy version (Lowry, December 15).
