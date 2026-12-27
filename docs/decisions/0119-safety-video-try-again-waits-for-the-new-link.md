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

## Not done

- The browser suite's 30-second limit, 15-second waits and no-retries setting
  stay as they are.
