# 0119 The safety video: Try again waits for the new link

**Status: Proposed (December 27, 2026)**, a fix to the player's reload
(`apps/web/src/entry/SafetyVideo.tsx`). Decisions 0092, 0105 and 0112 stand.
The rule for what counts does not change: a watch counts only when it plays to
the end without skipping ahead, for the current version.

## What happened

The tablet-kiosk project (Chromium) failed twice after Try again, at the
same assertion (`data-watched` never `true`):

- main 7d14993, `a player that stays stuck offers Try again; only a full watch
then counts`;
- #202's first run (b88251e), `a seek back that stays unfinished offers Try
again; only a full watch then counts`.

Both showed the same Media line: `video at 0.000 of 3.000: paused=true
readyState=4 buffered=[0.000-3.000] error=none`. The test's `play()` had
resolved, yet the video on the page was paused at the start.

On main's run the call log names the cause. During the failing wait, the
`<video>` first had the old link (`X-Amz-Date=…212858Z`, signed when the test
began) and then a new one (`…212903Z`, signed at Try again). The player had
been replaced under the test.

That is what the code did. Try again (and the reload after a link error)
bumped `attempt` and asked for a new link, but kept the old `playback`. React
mounted a new player at once **on the old link**, and when the new link came
back (a different signature a second or more later) it mounted another one.
Whatever the visitor did with the first (a tap on play) was thrown away. The
second player sat paused at the start (or at the furthest point played). The
test hit this whenever the API answered after the old link's metadata had
loaded, which happens on a busy CI runner and almost never locally (0 of 100
runs unforced).

For a visitor at a kiosk: they tap Try again, a player appears, they tap play,
and a moment later it is back to a paused player. They are not locked out (a
second tap plays it), but it looks broken just after it already failed once.
When the old link had run out, the stopgap player also failed on it and used up
one of the reloads (`MAX_RELOADS`).

## Decided

- **Try again and the reload drop the old link** (`setPlayback(null)` in
  `load()`). The step shows "Loading the video…" until the new link arrives, and
  the only player the visitor can tap is the one that stays. Its key still
  carries `attempt`, so a new link that reads the same as the last one still
  gives a fresh player.
- Nothing else about the player changes: no extra play, nothing started that
  the visitor did not start, and no change to what counts.

## Tests

- Browser, every device: `Try again with a slow new link: the player the
visitor starts is the one that plays` holds the new link 2 seconds after Try
  again, then waits for a player with metadata, plays it and expects a full
  watch. On the old player it fails every time with CI's Media line; with this
  change it passes. The two tests that failed in CI are unchanged.
- Locally, 50 runs each of the new test and the two CI tests, tablet-kiosk
  and phone-android: before, the new test failed 50 of 50 on both and the CI
  tests passed 100 of 100 (the race needs a slow API); after, 300 of 300 passed.

## Amended (December 28, 2026): the new link is waited for 8 seconds at most

A bug review of main 6e34f5a found the gap this record left open. Try again
drops the old link and shows "Loading the video…" until the new one arrives,
but the request for it had no time limit, and the only Try again on that
screen needs a player. On weak Wi-Fi a request can hang rather than fail
(decision 0120), and then the visitor sat at "Loading the video…" with no Try
again, for good. The gate's code (`VideoFirst`: the ticket and its status) and
the page it opens on the visitor's phone (`TicketWatchPage`) had the same gap.

- **The link, the ticket and the phone's page are each given up after 8
  seconds with nothing moving**, by the queue's own stall wait
  (`stallBounded` in `kiosk-queue.ts`, decision 0120). `bounded` keeps the
  queue's state (its longer waits after stalls in a row, and the give-up on
  "online"); these requests use the 8 seconds alone, so they neither read nor
  change it. A request given up fails as one with no answer: the step shows
  "The video did not load" with Try again, the gate shows "Get a new code",
  and the phone's page shows Try again (a link the server refuses still shows
  that it ended).
- **Only the last load's answer is used.** Each new load gives up the one
  before it, and an earlier load's answer, if it still lands, is dropped. So
  a player is never swapped out under the visitor, which is this record's
  rule.
- **The gate asks about the ticket one question at a time**, each given up
  after 8 seconds, and an answer about a code the gate has left behind (after
  "Get a new code", or once watched or ended) is dropped. Before, a question
  about the old code could land after "Get a new code" and mark the new code
  watched, and questions piled up while one hung.
- **Try again starts the reloads in a row again** (Lowry's review). The
  visitor asked for a new start, so a player error after Try again gets a new
  link (up to `MAX_RELOADS`), as on the first load. Before, the count stayed
  at what had failed, and one error after Try again failed at once.
- **Help keeps the id of an error the API answered with** (decision 0085,
  Lowry's review). The new request path (`requestWatched` in
  `kiosk-queue.ts`) keeps it as `call` does (`rememberErrorId` in `api.ts`).
  An owner whose staff preview could not load the video sees its code in Help
  afterwards. A request given up had no answer and so has no id: Help keeps
  the last one, as with `call`. The kiosk queue's sends go the same way now,
  which none of its state (stall waits, the give-up on "online") reads.
- On failure, a browser test's Media line now says the player's attempt, when
  its link was signed (`X-Amz-Date` only) and its reloads in a row
  (`e2e/failure-evidence.ts`).

Tests, each passing with this change:

- `Try again whose new link never answers still offers Try again within 8 s` (fails on 6e34f5a);
- `a ticket request that never answers offers a new code within 8 s` (fails on 6e34f5a);
- `a stale ticket poll answer does not change the new ticket's state` (fails on 6e34f5a);
- `after Try again, a single player error gets a new link instead of failing`
  (fails on 6e34f5a and on e55b9e1, this amendment's first version);
- `a refused video link in the staff preview leaves its error code for Help`
  (passes on 6e34f5a, fails on e55b9e1).

The 8 seconds run on the page's clock (`page.clock`), so no test waits for
them.

## Not done

- The browser suite's 30-second limit, 15-second waits and no-retries setting
  stay as they are.
