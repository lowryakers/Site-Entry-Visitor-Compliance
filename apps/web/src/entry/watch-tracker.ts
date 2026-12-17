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

  /** At the end: whether everything up to it was played. */
  complete(duration: number): boolean {
    return Number.isFinite(duration) && duration > 0 && this.furthest >= duration - END_SLACK_S;
  }
}
