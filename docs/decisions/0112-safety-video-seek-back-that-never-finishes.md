# 0112 The safety video: a seek back that never finishes

**Status: Proposed (December 19, 2026)**, an addition to decision 0105's stuck
player (`apps/web/src/entry/SafetyVideo.tsx`, `watch-tracker.ts`). Decision
0105 stands; this covers the case it leaves out. The rule for what counts does
not change: a watch counts only when it plays to the end without skipping
ahead, for the current version.

## What happened

On main (f19c099), the Android project (Chromium) failed `a full watch counts
when the browser never reports "ended"` at the 30-second test limit, waiting on
`play()` just after a refused skip to the end. The page showed "The video is
taking a while to load." with Try again, the status "Skipping ahead is off…",
and Continue shut. The same run passed on the iPhone and tablet projects.

The player's state was not printed, so it was worked out from what the page
did:

- **No restart ran.** The 0105 restart calls `pause()`, and `pause()` rejects a
  pending `play()` with AbortError. The test's `play()` was still pending at
  30 seconds, so no restart happened.
- **The stall timer ran.** "Taking a while" after 20 seconds means the player
  was asked to play, below `HAVE_FUTURE_DATA`, and its position did not move.
- **The video was already downloaded.** In Chromium, `loadedmetadata` for this
  17 KB fixture comes only after the single `bytes=0-` response, with
  `buffered` 0–3 s, in every local run that logged it.
- **`ended` is forced false** by that test.

So `WatchTracker.stuck` was false at every check, even though the player was
asked to play, did not move, had the video downloaded and was not at the end.
The only condition left that makes it false is `seeking`. 0105 skips a player
that is seeking on purpose, because a seek is normally the browser's own
business. Chromium seeks while `readyState` is 1 (HAVE_METADATA, seen in every
logged seek), so the 20-second "taking a while" was the only thing left.

**The browser's trigger was not reproduced locally.** In about 430 Chromium
runs, `play()` was forced into every moment of the refused skip (before,
during and after the seek back, at `seeked`), with the main thread held,
6–20× CPU throttling, three busy cores and idle gaps of up to 16 s. The seek
back always finished within 5 ms. Why Chromium sometimes leaves it unfinished
is not known.

## Decided

- **While the visitor has it playing, a seek that has not finished in
  `STUCK_MS` is sent again to the same place** (`WatchTracker.stuckSeeking`).
  This applies only when the player is asked to play, still seeking to the same
  position, and the next second there (or everything to the end) is already
  downloaded. Without a pause, the visitor's own start stays in place and a
  pending `play()` is never rejected by the player. The resend goes to where
  the seek was already going, never forward, so nothing about what counts
  changes.
- **Counted with 0105's restarts:** at most `MAX_RESTARTS` in a row, then Try
  again (which loads it afresh from the furthest point played). It is the same
  offer as before, just sooner.
- **A paused player is never touched.** If the visitor paused, the seek is
  left alone and nothing starts that they did not start. When they tap play,
  it is theirs to have playing, and the check applies.
- **The on-failure summary of the browser tests now prints each video's
  state** (position, duration, `paused`, `seeking`, `ended`, `readyState`,
  `networkState`, `buffered`, error code), so a failure like this one shows the
  state directly instead of leaving it to be worked out.

## Tests

- Unit (`apps/api/test/unit/watch-tracker.test.ts`): stuck seeking when asked
  to play, seeking in place, with the next second downloaded; never when
  paused; not when that second is not downloaded; not once the seek finished,
  when it moved, or with no duration. Each was broken once on purpose and
  failed.
- Browser, every device: a test gate (`holdSeeks`) holds the player's own seek
  back. The element reports `seeking`, HAVE_METADATA and no events, and
  `play()` gets no answer until the next seek. On main's player this produces
  the same screen and timeout as the failure above.
  - `a seek back that never finishes after a refused skip is sent again, and a
full watch counts`
  - `a seek back that stays unfinished offers Try again; only a full watch
then counts`
  - `paused at a refused skip, a seek back that never finishes stays paused
until the visitor plays`, on the page's own clock: no `play()` and no offer
    over every check, then a tap plays it to the end.

  All three fail on the player without this change. Broken on purpose, each
  failed: resuming after every refused skip (the paused test), 0105's
  pause-and-play in place of a second seek (AbortError on the visitor's
  `play()`), and no limit on seeks sent again (no Try again).

## Not done

- Whether a second seek frees Chromium's real stuck seek is not proven, because
  the stuck seek was not reproduced. If it does not, the visitor gets Try again
  after about four seconds instead of twenty, and Try again loads a fresh
  player. The new Media line in the on-failure summary will show the real state
  if it happens again.
- The browser suite's 30-second limit, 15-second waits and no-retries setting
  stay as they are. The failing test and its assertions are unchanged.
