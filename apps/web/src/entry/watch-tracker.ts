// When a safety video watch counts (decision 0089): played to the end without
// skipping ahead. The player reports each position; the tracker keeps the
// furthest point reached by playing, and says where to send a seek that
// jumps past it. Faster than normal speed is skipping too: set back to 1.
// Pure, so the rule is the same on the gate, the invite page and the preview.

/** A timeupdate comes about every quarter second: a gap of this much is still playing. */
export const PLAYING_GAP_S = 1.5;
/** A seek this little past the furthest point is the player's own rounding. */
export const SEEK_SLACK_S = 1;
/** How far short of the duration a stopped playhead is still at the end (decision 0092). */
export const END_EPSILON_S = 0.001;
/**
 * Waiting this long on the load with no progress, the player offers Try again
 * (decision 0092). Never a failure and never a watch: the load goes on.
 */
export const STALL_MS = 20_000;
/** The end, give or take the last frame. */
export const END_SLACK_S = 1;
/**
 * Asked to play, with the next second already downloaded, and still in the
 * same place after this long: the player is stuck, not loading (decision 0105).
 */
export const STUCK_MS = 1_000;
/**
 * Started again (or a stuck seek sent again, decision 0112) this many times in
 * a row at most; then Try again (STALL_MS) is what is left.
 */
export const MAX_RESTARTS = 3;

interface Ranges {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
}

export class WatchTracker {
  furthest = 0;

  /** A position while playing: moves the furthest point only by playing on from it. */
  played(time: number): void {
    if (time > this.furthest && time <= this.furthest + PLAYING_GAP_S) this.furthest = time;
  }

  /** Where a seek may land: back anywhere, forward only to the furthest point. */
  seekTarget(time: number): number | null {
    return time > this.furthest + SEEK_SLACK_S ? this.furthest : null;
  }

  /**
   * Whether the playhead is at the end: "ended" fired, or the position is the
   * duration. WebKit can stop one nanosecond short (2.999999999 of 3 s),
   * playing, with nothing left to load, and then never fire "ended"
   * (decision 0092), so a position within END_EPSILON_S of the duration is
   * the end too. Not a slack: a millisecond is under a frame at any rate.
   */
  static atEnd(video: { ended: boolean; currentTime: number; duration: number }): boolean {
    return (
      video.ended ||
      (Number.isFinite(video.duration) && video.currentTime >= video.duration - END_EPSILON_S)
    );
  }

  /**
   * Whether the player is stuck rather than loading or playing: asked to
   * play (not paused, seeking or ended), still at `at`, where it was STUCK_MS
   * ago, although the next second (or everything to the end) is already
   * downloaded. WebKit can sit like this for good when play starts while it
   * sends a skip back (decision 0105), at any ready state. A slow network
   * has nothing downloaded ahead, so it is never this; playing moves.
   */
  static stuck(
    video: {
      paused: boolean;
      seeking: boolean;
      ended: boolean;
      currentTime: number;
      duration: number;
      buffered: Ranges;
    },
    at: number,
  ): boolean {
    if (video.seeking) return false;
    return WatchTracker.heldInPlace(video, at);
  }

  /**
   * Whether a seek never finished while the visitor has it playing: asked to
   * play, still seeking to `at`, where it was STUCK_MS ago, although the next
   * second there (or everything to the end) is already downloaded. Seen on
   * the Android project (Chromium) after a refused skip (decision 0112): the
   * seek back never completed, so nothing played and `stuck` (which leaves a
   * seek alone) never fired. Paused, a seek is the visitor's business: never this.
   */
  static stuckSeeking(video: Parameters<typeof WatchTracker.stuck>[0], at: number): boolean {
    return video.seeking && WatchTracker.heldInPlace(video, at);
  }

  private static heldInPlace(video: Parameters<typeof WatchTracker.stuck>[0], at: number): boolean {
    if (video.paused || video.ended || video.currentTime !== at) return false;
    if (!Number.isFinite(video.duration)) return false;
    const want = Math.min(video.duration, at + 1) - END_EPSILON_S;
    for (let i = 0; i < video.buffered.length; i++)
      if (video.buffered.start(i) <= at && video.buffered.end(i) >= want) return true;
    return false;
  }

  /** At the end: whether everything up to it was played. */
  complete(duration: number): boolean {
    return Number.isFinite(duration) && duration > 0 && this.furthest >= duration - END_SLACK_S;
  }
}
