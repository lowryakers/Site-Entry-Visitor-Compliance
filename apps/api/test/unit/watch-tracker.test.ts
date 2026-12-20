// The safety video's watch rule (decision 0089) and the stuck player (decision
// 0105), as the browser runs them (apps/web/src/entry/watch-tracker.ts). A
// watch counts only when it plays to the end without skipping ahead; a player
// that stops in place with the video already downloaded is stuck, not loading.
import { describe, expect, it } from 'vitest';
import { END_SLACK_S, PLAYING_GAP_S, WatchTracker } from '../../../web/src/entry/watch-tracker.ts';

/** TimeRanges, as the browser reports what is downloaded. */
const ranges = (...spans: [number, number][]) => ({
  length: spans.length,
  start: (i: number) => spans[i]?.[0] ?? Number.NaN,
  end: (i: number) => spans[i]?.[1] ?? Number.NaN,
});

/** A 3-second video, asked to play, everything downloaded, at 0. */
const playing = (over: Partial<Parameters<typeof WatchTracker.stuck>[0]> = {}) => ({
  paused: false,
  seeking: false,
  ended: false,
  currentTime: 0,
  duration: 3,
  buffered: ranges([0, 3]),
  ...over,
});

describe('what counts as a watch', () => {
  it('counts a play from the start to the end in quarter seconds', () => {
    const t = new WatchTracker();
    for (let s = 0.25; s <= 3; s += 0.25) t.played(s);
    expect(t.complete(3)).toBe(true);
  });

  it('does not count a jump ahead, however it arrives', () => {
    const t = new WatchTracker();
    t.played(0.25);
    t.played(0.25 + PLAYING_GAP_S + 0.5);
    t.played(3);
    expect(t.furthest).toBe(0.25);
    expect(t.complete(3)).toBe(false);
  });

  it('sends a seek past the furthest point back to it, and lets a seek back through', () => {
    const t = new WatchTracker();
    t.played(0.25);
    expect(t.seekTarget(2.8)).toBe(0.25);
    expect(t.seekTarget(0)).toBeNull();
  });

  it('is complete only within END_SLACK_S of the end', () => {
    const t = new WatchTracker();
    for (let s = 0.25; s < 3 - END_SLACK_S - 0.25; s += 0.25) t.played(s);
    expect(t.complete(3)).toBe(false);
  });
});

describe('a stuck player (decision 0105)', () => {
  it('is stuck: asked to play, in the same place, the next second downloaded', () => {
    expect(WatchTracker.stuck(playing(), 0)).toBe(true);
    // Near the end, everything to the end is the next second.
    expect(WatchTracker.stuck(playing({ currentTime: 2.5 }), 2.5)).toBe(true);
  });

  it('is loading, not stuck, when the next second is not downloaded yet', () => {
    expect(WatchTracker.stuck(playing({ buffered: ranges([0, 0.4]) }), 0)).toBe(false);
    expect(WatchTracker.stuck(playing({ buffered: ranges() }), 0)).toBe(false);
    // Downloaded further on, but not where it is.
    expect(
      WatchTracker.stuck(playing({ currentTime: 1, buffered: ranges([0, 0.5], [1.5, 3]) }), 1),
    ).toBe(false);
  });

  it('is not stuck when it moved, or was not asked to play', () => {
    expect(WatchTracker.stuck(playing({ currentTime: 0.25 }), 0)).toBe(false);
    expect(WatchTracker.stuck(playing({ paused: true }), 0)).toBe(false);
    expect(WatchTracker.stuck(playing({ seeking: true }), 0)).toBe(false);
    expect(WatchTracker.stuck(playing({ ended: true, currentTime: 3 }), 3)).toBe(false);
    expect(WatchTracker.stuck(playing({ duration: Number.NaN }), 0)).toBe(false);
  });
});

describe('a seek that never finishes while playing (decision 0112)', () => {
  it('is stuck: asked to play, still seeking in the same place, the next second downloaded', () => {
    expect(WatchTracker.stuckSeeking(playing({ seeking: true }), 0)).toBe(true);
    expect(WatchTracker.stuckSeeking(playing({ seeking: true, currentTime: 2.5 }), 2.5)).toBe(true);
  });

  it('is never stuck while paused: the visitor did not ask it to play', () => {
    expect(WatchTracker.stuckSeeking(playing({ seeking: true, paused: true }), 0)).toBe(false);
  });

  it('is loading, not stuck, when the place it seeks to is not downloaded yet', () => {
    expect(
      WatchTracker.stuckSeeking(playing({ seeking: true, buffered: ranges([0, 0.4]) }), 0),
    ).toBe(false);
    expect(WatchTracker.stuckSeeking(playing({ seeking: true, buffered: ranges() }), 0)).toBe(
      false,
    );
  });

  it('is not stuck once the seek finished, when it moved, or with no duration', () => {
    expect(WatchTracker.stuckSeeking(playing(), 0)).toBe(false);
    expect(WatchTracker.stuckSeeking(playing({ seeking: true, currentTime: 0.25 }), 0)).toBe(false);
    expect(WatchTracker.stuckSeeking(playing({ seeking: true, duration: Number.NaN }), 0)).toBe(
      false,
    );
  });
});
