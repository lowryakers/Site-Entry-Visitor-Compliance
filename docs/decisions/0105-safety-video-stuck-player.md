# 0105 The safety video's player stuck in place after a refused skip

**Status: Proposed (December 18, 2026)**, a fix to decision 0089's player
(`apps/web/src/entry/SafetyVideo.tsx`, `watch-tracker.ts`). The rule for what
counts does not change: a watch counts only when it plays to the end without
skipping ahead, for the current version.

## What happened

On the iPhone project (WebKit), two browser tests failed now and then, waiting
for `data-watched="true"`: "at a second location … a full watch counts" and
"es: a full watch at the gate". Both skip ahead to 2.8 s, the player sends
the video back, then the test plays. It failed in 4 of 6 iPhone runs on one
branch and passed on main.

Two causes were suspected: one `timeupdate` gap over 1.5 s stopping the
furthest point from ever moving again, or playing from 2.8 s because the seek
back had not finished. Instrumented on CI (every media event, the media
requests, the element's state at the timeout), neither happened:

- `timeupdate` came every 250 ms in every run, with or without three busy CPU
  cores (largest gap 253 ms; largest position step 0.253 s).
- With `play()` forced into each moment of the refused skip (during the skip
  ahead, during the seek back, just after `seeked`), the failing runs were
  all the same: the whole file downloaded (`buffered` 0–3 s, every request
  answered), `paused` false, no error, and the position at 0.000–0.003 s for
  45 seconds. In some, `readyState` sat at 2 after a `waiting`; in others at 4
  with no more events at all. 5 runs in 210 on main's player.

WebKit's player gets stuck when playing starts while it seeks back. The
tracker had nothing to count, because nothing played. At `readyState` 2 the
visitor would have seen Try again after 20 seconds (decision 0092). At 4 they
would not have seen it at all: a black frame, Continue shut, no way on but
reloading the page.

A seek to the same position did not unstick it (3 tries, 1 s apart).
Pausing and playing again did, every time (9 of 9).

## Decided

- **While the visitor has it playing, the player checks every second whether
  it moved** (`STUCK_MS`). If it is still asked to play, not seeking or at the
  end, in the same place, and the next second (or everything to the end) is
  already downloaded (`WatchTracker.stuck`), it is paused and played again
  from where it is. A slow network has nothing downloaded ahead, so it is
  never taken for stuck; that is still the 20-second Try again.
- **At most three times in a row** (`MAX_RESTARTS`), then the visitor sees
  "The video is taking a while to load" with Try again, which loads it afresh
  from the furthest point played. It stays until the position moves or Try
  again is pressed.
- Starting again never moves forward, so nothing about what counts changes.
  A phone that refuses a start the visitor did not tap shows its play button,
  as when paused.

## Tests

- Unit (`apps/api/test/unit/watch-tracker.test.ts`): stuck when asked to play,
  in place, with the next second downloaded; not stuck when that second is not
  downloaded, when it moved, or when paused, seeking, ended or with no
  duration; and the watch rule itself (a jump ahead never moves the furthest
  point; a seek past it is sent back; complete only at the end). Each was
  broken once on purpose and failed.
- Browser (every device): `a player stuck in place after a refused skip is
started again, and a full watch counts`, where the first start reports
  playing and never moves, as WebKit's does; and `a player that stays stuck
offers Try again; only a full watch then counts`, where every start stays
  stuck. Both fail on the player without this change.
- The two iPhone tests that failed are unchanged: tapping play right after a
  refused skip is what a visitor does.

## Not done

- This was seen in Playwright's WebKit on Linux, not on a real iPhone. The
  check costs one timer while playing.
- The 1.5-second gap rule (`PLAYING_GAP_S`) stays: the gap it guards against
  was never seen, and loosening it would let a skip count.
- The browser suite's 15-second wait and its no-retries setting stay as they
  are.
