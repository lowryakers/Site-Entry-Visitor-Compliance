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
