# 0120 A kept sign-in's send is never waited for without end

**Status: Proposed (December 28, 2026)**, a fix to the queue of sign-ins kept
with no signal (`apps/web/src/entry/kiosk-queue.ts`), on a kiosk tablet
(decision 0090) and a visitor's own phone (decision 0094). Both decisions
stand. This adds the rule they were missing: how long a send is waited for.
**Amended by decision 0124:** `bounded()` is also the visitor path's one
bound (its `visitor` option: a flat 8 seconds, no part of the queue); a batch
refused whole (400, 413) is split, never "try later"; an answer that leaves a
sign-in out waits the stall wait's doubling before the next send.
**Narrowed (Lowry, December 29, 2026):** when the signal is back, a send that left before it is given up only if it left while the browser said there was no signal, or has moved no bytes for the stall window (8 seconds, plus decision 0125's time at 16 KB/s for the bytes it reported); one still moving bytes is never cut off and started again from zero.

## What happened

On main after #209 (e87c28c), the tablet-kiosk job failed one test:
"connected but nothing gets through: the photo cannot reach the bucket, so
the tablet keeps it and goes on". The sign-in was kept, the signal came back,
and the queue still held it 5 seconds later (`Expected: 0, Received: 1`).
That job had no API answer of 400 or above, so the server did not refuse or
rate-limit it. It is the test's only real failure in about 690 runs since
December 15. The other one was a diagnostic branch that broke the offline code
on purpose.

The queue sends one run at a time (`oneAtATime`). A trigger that comes while
a run is under way waits for that run. Neither the queue nor `call()` ever
gave up on a request. So **one send that never got an answer held back every
later send: the 15-second retry and every "online" event alike, until the page
was reloaded.** On a phone it was worse, because the retry timer is set again
only once a run ends. Decision 0090 already says that on weak Wi-Fi a request
may hang rather than fail, and it bounds the sign-in and the photo at 8
seconds. The queue had no such bound.

Reproduced: the tablet's first send of a kept sign-in held with no answer, then
the signal back. The queue still had the sign-in 28 seconds later, through
several "online" events and the 15-second retry. Without the fix, the new tests
below fail with the same message and attachment as the job on main.

## Decided

- **A send where nothing moves for 8 seconds is given up** (`SEND_TIMEOUT_MS`,
  the same 8 seconds as decision 0072). It fails as having no connection, and
  the queue sends again on its next try, as after any failure. This holds for
  a phone's kept sign-outs too.
- **A slow send that is still moving is never cut off.** A kept file travels
  inside the sign-in's body (decision 0090), and a PDF is never shrunk, so a
  body can be about 11 MB (8 MB, base64). That takes over a minute on 1 Mbps
  Wi-Fi. A flat 8 seconds would cut it off on every try, forever. So the queue
  sends with XMLHttpRequest (`postWatched`), which reports how much of the body
  has gone out: the 8 seconds start again with every byte sent, and once the
  whole body is out, the answer's headers have 8 seconds to arrive. fetch
  cannot report this on HTTP/1.1. It is the same origin as fetch, under the
  same `connect-src 'self'`.
- **Sends that keep stalling wait longer** (Lowry's review): each send given
  up in a row for not moving doubles the next one's wait, 8, 16, 32 seconds,
  up to 60 (`STALL_CAP_MS`). Any answer from the server starts it again at 8.
  A connection with long pauses gets its file through, rather than being cut
  off and started again every 8 seconds.
- **When the browser says the signal is back** ("online"), a send that left
  before then is given up at once, and the run sends again straight away. That
  send went out on the connection that had no signal. The send that follows
  left after the signal came back, so a later "online" event does not give it
  up; the 8 seconds still apply to it. So repeated "online" events never stop
  the queue from moving. Only the retry that event started counts as following
  it (`signalHandled`; Lowry's review): an "online" while nothing waits marks
  no later send, made with no signal, as safe from the next one.
- Giving up is always safe. The server stores one visit, one refusal or one
  sign-out per id, and answers a resend from what it already stored (decision
  0090).
- **The server never refuses a kept sign-in it has already stored** (found in
  Lowry's review). A send the device gave up may still be stored while the
  resend is on its way. The resend can pass the check for the id before the
  first commits, then find the file attached and be refused ("That upload was
  already used"). The device would keep that as refused, and a phone would drop
  the visit's kept sign-out. Now any refusal of a kept sign-in looks once more
  for its id, and a stored visit is the answer, as elsewhere when a second
  request loses a race. Bucket calls stay outside every transaction (decision
  0058), so the lock is not held across them.

## Checked

Browser, on the tablet and the phone, with a send held with no answer:

- Tablet: the signal back with one "online" event. The sign-in is sent once,
  with its photo current.
- Tablet: the signal back with no "online" event, the case of Wi-Fi with no
  internet. On the tablet's clock, the send is given up at 8 seconds and the
  15-second try sends it once.
- Tablet and Android (Chromium only: the throttling is CDP): a kept 3 MB PDF
  (a 4.19 MB body) at 230 KB/s arrives in one send after 18.2 seconds, never
  cut off and started again.
- Tablet: an "online" while nothing waits, then a sign-in whose send hangs,
  then the signal back: sent at once.
- API: a kept sign-in with a file in the bucket, its first send and a resend
  arriving a few milliseconds apart, at 12 kiosks: one visit and one document
  each, and both answers "signed_in".
- Phone: a kept sign-in, and a kept sign-out, each with no answer when the
  signal comes back. Each is sent again at once.

Broken on purpose:

- With no fix, all four fail.
- Without the give-up on "online", the first tablet test fails.
- Without the 8 seconds, the clock test fails.
- With a flat 8 seconds (this record's first version), or with the bytes
  going out not counted as moving, the 3 MB PDF is cut off on every try and
  still on the tablet after 60 seconds.
- With the flag of the signal kept after its retry (the second version), the
  "online" test with nothing waiting fails.
- Without the server's second look, the API test fails in 9 runs of 10, with
  "That upload was already used".

## Rejected

- **A longer wait in the test.** The test was right: a tablet that keeps a
  sign-in after the signal is back is the fault.
- **A bound that grows with the body's size.** It still cuts off a
  connection slower than the size allows, on every try.
- **Giving up every send under way at each "online" event.** A test or a flapping
  connection that fires "online" again and again would give up every send and
  never finish one.
