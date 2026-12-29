// The safety video's watch rule (decisions 0089 and 0131) and the stuck player
// (decision 0105), as the browser runs them (apps/web/src/entry/watch-tracker.ts).
// A watch counts only when it plays to the end without skipping ahead: only
// playing moves the furthest point, never a seek, and never faster than the
// clock; a player that stops in place with the video already downloaded is
// stuck, not loading.
import { describe, expect, it } from 'vitest';
import { END_SLACK_S, PLAY_SPARE_S, WatchTracker } from '../../../web/src/entry/watch-tracker.ts';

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

/** The player's state at a timeupdate: playing, unless told otherwise. */
const at = (currentTime: number, over: { paused?: boolean; ended?: boolean } = {}) => ({
  currentTime,
  paused: false,
  seeking: false,
  ended: false,
  ...over,
});

/**
 * Plays from `from` to `to` in quarter seconds, a timeupdate each quarter
 * second of the clock, starting at `ms`: returns the clock at the last one.
 */
function playThrough(t: WatchTracker, from: number, to: number, ms: number): number {
  let clock = ms;
  for (let s = from; s <= to + 1e-9; s += 0.25, clock += 250) t.played(at(s), clock);
  return clock - 250;
}

/** A seek the visitor makes: the player's own handling of it (the seeking event). */
function seek(t: WatchTracker, to: number): number {
  t.sought();
  return t.seekTarget(to) ?? to;
}

describe('what counts as a watch', () => {
  it('counts a play from the start to the end in quarter seconds', () => {
    const t = new WatchTracker();
    playThrough(t, 0, 3, 1_000);
    expect(t.furthest).toBe(3);
    expect(t.complete(3)).toBe(true);
  });

  it('counts the last position at the end, where the player is paused and ended', () => {
    const t = new WatchTracker();
    const ms = playThrough(t, 0, 2.75, 1_000);
    t.played(at(3, { paused: true, ended: true }), ms + 250);
    expect(t.furthest).toBe(3);
  });

  it('counts nothing for small scrubs ahead while paused, and sends one past the furthest point back', () => {
    const t = new WatchTracker();
    let clock = 1_000;
    for (const to of [0.9, 1.8, 2.7, 3]) {
      const landed = seek(t, to);
      // The timeupdate after each seek, paused.
      t.played(at(landed, { paused: true }), (clock += 500));
      expect(t.furthest).toBe(0);
    }
    expect(t.seekTarget(1.8)).toBe(0);
    expect(t.complete(3)).toBe(false);
  });

  it('does not count a scrub of under a second while playing, nor the timeupdate after it', () => {
    const t = new WatchTracker();
    const ms = playThrough(t, 0, 0.5, 1_000);
    expect(seek(t, 1.4)).toBe(1.4); // within SEEK_SLACK_S: let through
    t.played(at(1.4), ms + 100);
    expect(t.furthest).toBe(0.5);
    // Playing on from there counts what was played, not the part skipped.
    t.played(at(1.65), ms + 350);
    expect(t.furthest).toBeCloseTo(0.75, 9);
    // Nor can the gap be chained: the next scrub is measured from the furthest point.
    expect(t.seekTarget(1.65 + 0.9)).toBeCloseTo(0.75, 9);
  });

  it('counts at most the time that passed: a step bigger than the clock is cut to it', () => {
    const t = new WatchTracker();
    t.played(at(0), 1_000);
    t.played(at(1), 1_250);
    expect(t.furthest).toBeCloseTo(0.25, 9);
    t.played(at(3), 1_500);
    expect(t.furthest).toBeCloseTo(0.5, 9);
    expect(t.complete(3)).toBe(false);
  });

  it('counts double speed at normal speed, and no more', () => {
    const t = new WatchTracker();
    for (let i = 0; i <= 12; i++) t.played(at(i * 0.25), 1_000 + i * 125);
    expect(t.furthest).toBeLessThanOrEqual(1.5 + PLAY_SPARE_S);
    expect(t.complete(3)).toBe(false);
  });

  it('counts no position reported paused; playing on counts from the last one played', () => {
    const t = new WatchTracker();
    t.played(at(0), 1_000);
    t.played(at(0.5, { paused: true }), 2_000);
    expect(t.furthest).toBe(0);
    t.played(at(0.75), 30_000);
    expect(t.furthest).toBe(0.75);
  });

  it('keeps at most PLAY_SPARE_S from a long pause: double speed after it still counts at normal speed', () => {
    const t = new WatchTracker();
    const ms = playThrough(t, 0, 1, 1_000);
    // A minute paused, then 1 s to 9 s in 4 s of the clock.
    for (let i = 1; i <= 16; i++) t.played(at(1 + i * 0.5), ms + 60_000 + i * 250);
    expect(t.furthest).toBeLessThanOrEqual(1 + 0.5 + 15 * 0.25 + PLAY_SPARE_S);
    expect(t.complete(10)).toBe(false);
  });

  it('makes up for a late timeupdate with the next one', () => {
    const t = new WatchTracker();
    t.played(at(0), 1_000);
    t.played(at(0.25), 1_250);
    t.played(at(0.5), 1_650); // 150 ms late
    t.played(at(0.75), 1_750); // 100 ms after it
    expect(t.furthest).toBe(0.75);
  });

  it('counts nothing for the first position after a seek, however it is reported', () => {
    const t = new WatchTracker();
    t.played(at(0), 1_000);
    t.sought();
    t.played(at(0.9), 60_000);
    expect(t.furthest).toBe(0);
  });

  it('goes on counting after a pause, from where it was', () => {
    const t = new WatchTracker();
    const ms = playThrough(t, 0, 1, 1_000);
    t.played(at(1.1, { paused: true }), ms + 100);
    playThrough(t, 1.25, 3, ms + 30_000);
    expect(t.furthest).toBe(3);
    expect(t.complete(3)).toBe(true);
  });

  it('counts a seek back and playing on from there to the end', () => {
    const t = new WatchTracker();
    const ms = playThrough(t, 0, 2, 1_000);
    expect(seek(t, 0.5)).toBe(0.5);
    playThrough(t, 0.5, 3, ms + 400);
    expect(t.furthest).toBe(3);
    expect(t.complete(3)).toBe(true);
  });

  it('sends a seek past the furthest point back to it, and lets a seek back through', () => {
    const t = new WatchTracker();
    playThrough(t, 0, 0.25, 1_000);
    expect(t.seekTarget(2.8)).toBe(0.25);
    expect(t.seekTarget(0)).toBeNull();
  });

  it('is complete only within END_SLACK_S of the end', () => {
    const t = new WatchTracker();
    playThrough(t, 0, 3 - END_SLACK_S - 0.25, 1_000);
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
