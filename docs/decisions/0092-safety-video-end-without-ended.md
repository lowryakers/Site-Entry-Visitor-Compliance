# 0092 The safety video's end, with or without "ended"; a failed load always says so

**Status: Proposed (December 15, 2026)**, a fix to decision 0089's player
(`apps/web/src/entry/SafetyVideo.tsx`, `watch-tracker.ts`). The rule for what
counts does not change.

## What happened

Two browser tests on the iPhone project (WebKit) failed now and then, waiting
for `data-watched="true"`. Instrumented and repeated 30 times each (60 runs),
one failed. In that run `play()` resolved, `playing` fired, `timeupdate`
came every 250 ms from 0.25 to 3.000 s (the fixture's duration), the position
equalled the duration with `paused` false, `readyState` 4 and no error, and
every media request was answered 200. `ended` never fired. The player counted
a watch only at `ended`, so the visitor was at the end of the video with
Continue shut and nothing to do but start it again.

Writing a test for the failure path found a second dead end: when the file
fails to load, the player asks for a new link and keys the `<video>` on its
URL. A link signed in the same second is the same text, so the element is not
replaced, does not load again and never fails again: no message, no
"Try again", a black box.

## Decided

- **The end is "ended", or a `timeupdate` at the duration.** Either one calls
  the same check: the watch counts only if the furthest point reached by
  playing is at the end (`WatchTracker.complete`, unchanged). There is no new
  slack: a position short of the duration is not the end. A seek to the end is
  still sent back and does not count.
- **Every load is a new player.** The `<video>` is keyed on the load attempt
  as well as the link, so a retry loads again even with an identical link. Once
  the first load and three new links in a row fail, the visitor sees "The
  video did not load. Check your connection and try again." (Spanish too)
  with **Try again**, and Continue stays shut.
- The browser suite's `play()` waits for the browser's answer, so a refused
  start fails with its reason instead of as a 15-second wait.

## Tests

- `a full watch counts when the browser never reports "ended"`: no `ended`
  reaches the page at all, every time (the WebKit case made certain). Fails
  without the fix.
- The failure-path test, `when the video cannot load, …` (EN and ES): every
  bucket request fails; the message and Try again show, Continue stays shut; with the signal back, Try again loads it and only
  a full watch opens Continue. Fails without the fix.

## Not done

- A stalled load (no error, no data) still shows the native player's own
  loading state with Continue shut and the status line saying what opens it. A
  timer that calls a slow network "failed" would be a guess; not added.
- This was seen in Playwright's WebKit on Linux, not on a real iPhone. The fix
  costs nothing where `ended` does fire.
