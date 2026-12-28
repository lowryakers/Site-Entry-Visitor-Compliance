# 0122 A roll call's send is never waited for without end, and only a refusal drops it

**Status: Proposed (December 28, 2026)**, a fix to the evacuation roll call
(`apps/web/src/staff/RollCallPage.tsx`, decisions 0018 and 0071). Both
decisions stand. This applies decision 0120's rule to the roll call, and says
which answers may drop a roll call started with no signal.

## What happened

Two faults turned up in a read-only review of main at 6e34f5a.

- **One hung request stopped every later sync until reload.** The roll call
  sends one sync at a time: `while (syncing.current) await syncing.current`.
  Its requests went through `call()`, which is fetch with no limit. A request
  that never got an answer held back every later tap, the 4-second sync and
  every "online" event, until the page was reloaded. On weak signal a request
  can hang instead of failing. This is the bug #211 fixed in the kiosk queue
  (decision 0120).
- **A roll call started with no signal was dropped on almost any answer.** When
  its start was finally sent, any answer except "no answer" (no connection, or
  5xx) counted as a refusal. The roll call and every tap on it were deleted
  from the phone. That included a 401 (the sign-in ended while the phone had
  no signal) and a 429 (rate limited). Main already kept it on a 5xx. The
  review said a 5xx dropped it too, but that was wrong.

## Decided

- **The roll call's requests go through `bounded()`** (decision 0120): the
  current roll call, start, mark, the roll call by id, and finish. If nothing
  moves for 8 seconds, the request is given up. When the browser says the
  signal is back, a request still waiting is given up at once (`signalBack`).
  Either way the sync ends as with no answer, and the next one sends again.
  The 8 seconds are the same: `SEND_TIMEOUT_MS`, doubling after stalls in a
  row up to 60 seconds, back to 8 after any answer.
- **`bounded()` and its watched request live in their own module,
  `apps/web/src/bounded.ts`.** `kiosk-queue.ts` re-exports them unchanged, so
  the staff app gets them without the kiosk queue. `postWatched` gains a
  sibling, `sendWatched`, for any method and for no body (a GET, or a finish).
  The stall count and "signal back" are still one per page, since they
  describe the page's connection.
  Merged with #212 (decision 0119): its `stallBounded()` (the timer alone,
  for the safety video) lives here too. Its `getWatched()` is
  `sendWatched('GET', …)`, so there is one timer and one request helper. The
  request helper still keeps an error answer's id for Help
  (`rememberErrorId`).
- **Sending again is safe**, checked on the server
  (`apps/api/src/domain/roll-calls.ts`):
  - A start carries the phone's id. A second start with that id returns the
    same roll call, or the one it joined.
  - Accounting for someone keeps the first time and the first person
    (`coalesce`). Marking them not accounted for clears both. The same mark
    sent twice changes nothing, and the last mark sent wins.
  - Finishing a roll call that is already finished returns it as it stands.
- **Only a refusal drops a roll call started with no signal.** That means 400
  `invalid_request` (a start ahead of the server's clock, more than 12 hours
  old, or a body it will not take) or 409 `invalid_request` (an id already
  taken). Any other answer keeps the roll call and its taps, and the next sync
  sends them again. That covers no answer, a request given up, 401, 403, 429
  and 5xx.
- **On a 401, the roll call says so and offers "Sign in again"**, in English
  and Spanish. The taps stay on screen and on the phone. The staff app had no
  sign-in-again prompt before this; this is the first.
- **A session that ends on its own keeps a roll call that has not been sent.**
  When the staff app opens and finds the session ended (401), it still removes
  the saved session and the saved "On site now" list. Before, it removed
  everything, so a reload wiped the taps. Now it keeps a roll call started
  with no signal, and its taps (visit ids and true or false), for the next
  sign-in (`sessionEnded` in `offline.ts`). Signing in again as the same
  person sends them when Roll call is opened. Signing out still removes
  everything. So does anyone else signing in on the phone (`rememberSession`).

- **Signing in again goes straight to Roll call** (Lowry's review). After
  the emailed link, the sign-in page has the session. It opens Roll call
  instead of On site now when this phone holds something unsent for that
  person, so the taps go at once with no tap from the warden. That means a
  roll call they started with no signal, or taps on a shared roll call made
  while they were the last one signed in here (`unsentRollCallFor`). A
  session that ends keeps the name of who was signed in for this alone.
  Someone else signing in lands on On site now as usual, and the kept roll
  call is removed, as before. Only the landing page changes, not sign-in.

## Checked

Browser, on phone-android and tablet-kiosk, each run 20 times
(`e2e/roll-call-bounded.spec.ts`):

- A started roll call, the first mark never answered, a second mark tapped
  behind it, then one "online" event. Both reach the server before the 8
  seconds would.
- The same with no "online" event: on the page's clock, the hung mark is given
  up at 8 seconds and both reach the server.
- A roll call started with no signal, both people marked, the cookie cleared
  (the sign-in ended), then the signal back. The taps and the saved-list
  notice stay, and the prompt shows. "Sign in again" goes to the sign-in page.
  Opening the app before signing in sends you to sign in, and the roll call
  stays on the phone. After signing in by email, the app opens on Roll call,
  both marks reach the server with no further tap, and one roll call is
  finished, 2 of 2. Then nothing is left on the phone. The same again,
  signing in straight from the prompt.
- After the same 401, a coworker signs in on the phone. They land on On site
  now, nothing of the roll call is left on the phone, and nothing was sent.
- The same start answered with 429, then with 503. It is kept, sent again on
  the next sync, and then sent with both taps.

On 6e34f5a's code (with only the two new strings added), the hang tests, the
401 test and the 429 test fail. The 503 test passes there, because main
already kept a start through a 5xx. It is kept as a guard.

Broken on purpose, each test fails:

- Without the give-up on "online", the first test fails.
- Without the abort at the stall wait, the clock test fails.
- With the staff app removing everything on a 401 at opening, the 401 test
  fails.

## Rejected

- **A timeout of the roll call's own.** That would be a second rule for the
  same connection. The kiosk queue's rule already handles a slow send that is
  still moving and a send that left before the signal came back.
- **Giving up on every request when "online" fires.** Decision 0120 rejected
  this for the same reason: an "online" event that fires again and again would
  never let a request finish.
- **Dropping a start on any 4xx.** A 401, 403 or 429 says nothing about the
  roll call itself. Only 400 and 409 do.
- **A return address in the emailed sign-in link.** That is a change to
  sign-in. The phone already knows what it holds unsent, and for whom, so the
  sign-in page chooses the landing page from that.
