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
 * Waiting this long to play with the next second already downloaded, the
 * player is stuck, not loading: it is sent to where it is (decision 0098).
 */
export const STUCK_MS = 1_000;
/** That many times in a row at most; then Try again (STALL_MS) is what is left. */
export const MAX_NUDGES = 3;
/** HTMLMediaElement.HAVE_FUTURE_DATA, here so the tracker stays free of the DOM. */
const HAVE_FUTURE_DATA = 3;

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
   * Whether the player is stuck rather than loading: asked to play, not
   * enough to play on (below HAVE_FUTURE_DATA), and yet the next second (or
   * everything to the end) is already downloaded. WebKit can sit like this
   * for good after a seek back while it starts to play (decision 0098); a
   * seek to the same position gets it going. A slow network has nothing
   * downloaded ahead, so it is never this.
   */
  static stuck(video: {
    paused: boolean;
    readyState: number;
    currentTime: number;
    duration: number;
    buffered: Ranges;
  }): boolean {
    if (video.paused || video.readyState >= HAVE_FUTURE_DATA) return false;
    if (!Number.isFinite(video.duration)) return false;
    const t = video.currentTime;
    const want = Math.min(video.duration, t + 1);
    for (let i = 0; i < video.buffered.length; i++)
      if (video.buffered.start(i) <= t && video.buffered.end(i) >= want - END_EPSILON_S)
        return true;
    return false;
  }

  /** At the end: whether everything up to it was played. */
  complete(duration: number): boolean {
    return Number.isFinite(duration) && duration > 0 && this.furthest >= duration - END_SLACK_S;
  }
}
