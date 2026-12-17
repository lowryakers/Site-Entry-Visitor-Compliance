# 0092 The safety video's end, with or without "ended"; a failed load always says so

**Status: Proposed (December 15, 2026)**, a fix to decision 0089's player
(`apps/web/src/entry/SafetyVideo.tsx`, `watch-tracker.ts`). The rule for what
counts does not change.

## What happened

Two browser tests on the iPhone project (WebKit) failed now and then, waiting
for `data-watched="true"`. Instrumented on CI (every media event at full
precision, `play()`'s answer, the media requests, the element's state at the
timeout), 5 runs in 180 failed, all the same way: `play()` resolved, `playing`
fired, `timeupdate` came every 250 ms, and the playhead stopped at
**2.999999999 s of a 3 s video**, `paused` false, `readyState` 4, buffered to
3 s, no error, every media request answered 200. One nanosecond short of the
duration, WebKit never sets `ended` and never fires it. The player counted a
watch only at `ended`, so the visitor sat at the last frame with Continue shut.
The other 175 stopped at exactly 3 s and fired `ended`.

Writing a test for the failure path found a second dead end: when the file
fails to load, the player asks for a new link and keys the `<video>` on its
URL. A link signed in the same second is the same text, so the element is not
replaced, does not load again and never fails again: no message, no
"Try again", a black box.

## Decided

- **The end is "ended", or a `timeupdate` within a millisecond of the
  duration** (`END_EPSILON_S`). Either one calls the same check: the watch
  counts only if the furthest point reached by playing is at the end
  (`WatchTracker.complete`, unchanged). A millisecond is under one frame at any
  frame rate, so this is not a slack: Continue does not open early. A seek to
  the end is still sent back and does not count.
- **Every load is a new player.** The `<video>` is keyed on the load attempt
  as well as the link, so a retry loads again even with an identical link. Once
  the first load and three new links in a row fail, the visitor sees "The
  video did not load. Check your connection and try again." (Spanish too)
  with **Try again**, and Continue stays shut.
- The browser suite's `play()` waits for the browser's answer, so a refused
  start fails with its reason instead of as a 15-second wait.

## Tests

- `a full watch counts when the browser never reports "ended"`: every run is
  the WebKit case: the position stops a nanosecond short of the duration and
  `ended` is never set or fired. Fails on main, and on a fix that only accepts
  a position equal to the duration.
- The failure-path test, `when the video cannot load, …` (EN and ES): every
  bucket request fails; the message and Try again show, Continue stays shut; with the signal back, Try again loads it and only
  a full watch opens Continue. Fails without the fix.

## Not done

- A stalled load (no error, no data) still shows the native player's own
  loading state with Continue shut and the status line saying what opens it. A
  timer that calls a slow network "failed" would be a guess; not added.
- This was seen in Playwright's WebKit on Linux, not on a real iPhone. The fix
  costs nothing where `ended` does fire.
- The browser suite's 15-second wait and its no-retries setting stay as they
  are.

## Addendum, December 15, 2026: the front desk, and a load that hangs

Decided by the owner. What counts as a watch does not change
(`WatchTracker`, untouched): nothing here fails a load or counts anything.

- **The front desk.** Under Try again, the box now says "If it still won’t
  load, see the front desk." / "Si aún no carga, acuda a la recepción." (the
  owner's exact text in both languages).
- **A load that hangs** (no error, no data) is no longer left to the native
  player's spinner. After **20 seconds** (`STALL_MS`) of waiting on the load
  with no progress, the same box shows "The video is taking a while to load." /
  "El video está tardando en cargar." with Try again and the front-desk line.
  This replaces the "Not done" note above: it is an offer, not a verdict. The
  player stays mounted and keeps loading, and if it then plays the box goes
  away. Try again asks for a new link from where the visitor was, as after an
  error. Continue stays shut until a full watch.
- **The signal.** The visitor is _waiting on the load_ while the element has
  no metadata (`readyState < HAVE_METADATA`), or while playing has been asked
  for (`!paused`) and it is below `HAVE_FUTURE_DATA`. _Progress_ is the
  position moving (`timeupdate` with a new `currentTime`), or the state rising
  (`loadedmetadata`, `canplay`). One timer: started on `loadstart` (each load
  attempt), restarted on progress, stopped once the visitor is not waiting
  (`play`, `pause`, `waiting` and the events above re-check), and cleared on
  unmount. There is no polling.
  The owner's wording was "below HAVE_FUTURE_DATA". On its own that would fire
  for anyone who reads the intro for 20 seconds: with `preload="metadata"` a
  paused player stops at `HAVE_METADATA` until play is tapped, which iOS
  Safari always does. A paused player with its metadata is showing what it
  can, so it is not counted as waiting. Bytes arriving (`progress`) do not
  count as progress: a trickle that cannot play in 20 seconds still gets the
  offer.
- Tests (every device): `a load that hangs offers Try again and the front desk
after 20 seconds; nothing counts` (EN and ES; the bucket's requests are held;
  the page's clock is moved, so the box is absent at 19.9 s and present at
  20.1 s) and `a load that hangs, then arrives, plays on; only a full watch
opens Continue`. The failure-path test also checks the front-desk line.
  Broken on purpose, each failed: a 25-second timer (all three), a stall that
  fails the load (all three), a box that stays once it plays (the second), and
  no front-desk line (the failure-path test).
