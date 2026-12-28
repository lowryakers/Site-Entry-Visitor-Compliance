# 0131 The safety video: only playing counts as watched

**Status: Proposed (December 28, 2026)**, Lowry's fix to decision 0089's
player (`apps/web/src/entry/watch-tracker.ts`, `SafetyVideo.tsx`). It
tightens "played to the end without skipping ahead". It does not loosen
anything, and decisions 0092, 0105, 0112 and 0119 stand as they are.

## What was wrong

Small forward scrubs beat the "no skipping" rule on any phone. A seek of up to
1 s past the furthest point watched was let through (`SEEK_SLACK_S`, there for
the player's own rounding). The next `timeupdate` then moved the furthest point
to where the seek landed, because `played()` took any step of up to 1.5 s
(`PLAYING_GAP_S`), paused or not. With the video paused and nothing played,
scrubbing to 0.9, 1.8, 2.7 and then 3.0 s opened Continue ("Thank you for
watching"). Confirmed on main by the PR 11 session, and by the new browser
test below.

## Decided

- **Only real playback moves the furthest point.** A `timeupdate` counts only
  while the player is playing: not paused (unless it is at the end, where the
  browser pauses it before `ended`), and not seeking.
- **A seek counts for nothing.** Every `seeking` event, and every new player
  (`loadstart`), starts the count again. The first position played after it
  only says where playing starts, so the step a seek made is never counted,
  whatever its size.
- **A step is never more than the clock.** Each step between two playing
  positions counts for at most the time between their events
  (`Event.timeStamp`), plus up to `PLAY_SPARE_S` (0.5 s) left over from
  earlier steps that took longer than they moved. That leftover covers a
  `timeupdate` that arrives late and leaves the next one less time. It cannot
  turn a skip into a watch: across any stretch, what counts is at most the time
  that passed plus 0.5 s. Double speed counts at normal speed.
- **On from the furthest point only.** Playing from a spot a little past the
  furthest point (after a scrub within `SEEK_SLACK_S`, still let through)
  moves the furthest point by what was played and no more. The part skipped
  stays unwatched, and the next scrub is measured from the furthest point, so
  scrubs cannot be chained.
- **Unchanged:** a seek past the furthest point by more than `SEEK_SLACK_S` is
  sent back to it ("Skipping ahead is off"). Seeking back and watching again
  works. The end is "ended", or a position within a millisecond of the
  duration (decision 0092), with everything up to `END_SLACK_S` before it
  played. Pausing and playing on counts from where it was. No new strings.
- **Replaced:** the 1.5-second gap rule (`PLAYING_GAP_S`, kept by decision
  0105). The clock bound is stricter, and it does not stall the count for good
  when a browser slows down `timeupdate` in a background tab.

## What is still allowed, and why

A visitor can still leave up to about 1 s unwatched: one scrub within
`SEEK_SLACK_S`, then the end's `END_SLACK_S`. Before this fix the skip had no
limit. Removing the last second needs `SEEK_SLACK_S` gone, which would send
back the player's own rounding. That is not done here.

As decision 0089 says, this is the phone's own measurement. Someone who edits
the page can still fake it. This closes the hole that ordinary controls open.

## Tests

- `small scrubs ahead while paused do not count as watching` (browser, every
  device): paused, nothing played, scrub to 0.9, 1.8, 2.7 and 3.0 s. The
  status must say skipping ahead is off, `data-watched` must stay `false` and
  Continue must stay shut. A full watch from there then opens it. On main it
  fails on phone-android and tablet-kiosk with "Thank you for watching. You
  can continue."
- Unit tests (`apps/api/test/unit/watch-tracker.test.ts`) cover:
  - small scrubs while paused;
  - a 0.9 s scrub while playing and the `timeupdate` after it;
  - a normal watch, including the last position at the end;
  - a step bigger than the clock is cut to it, and double speed counts at
    normal speed;
  - a late `timeupdate` is made up for, but a long pause leaves at most
    `PLAY_SPARE_S`;
  - a position reported paused counts for nothing;
  - seeking back and then playing to the end counts.

  Each was broken on purpose and watched fail: no clock bound, a seek that
  does not start the count again, paused positions counted, the skipped part
  credited, no leftover, unbounded leftover, and the end not counted.

- Every existing safety-video browser test still passes. That includes the
  WebKit end without "ended", the stuck player, and the unfinished seek back.
