// When a safety video watch counts (decision 0089): played to the end without
// skipping ahead. The player reports each position while it plays; the tracker
// keeps the furthest point reached by playing, and says where to send a seek
// that jumps past it. Only playing moves the furthest point (decision 0131): a
// seek of any size never does, and a step is never more than the time that
// passed. Faster than normal speed is skipping too: set back to 1.
// Pure, so the rule is the same on the gate, the invite page and the preview.

/**
 * Time a playing step may take from earlier, slower steps: a timeupdate that
 * arrives late leaves the next one less time than it moved. Never a skip: a
 * step is at most the time since the last one plus this.
 */
export const PLAY_SPARE_S = 0.5;
/**
 * A seek this little past the furthest point is the player's own rounding: not
 * sent back, and never counted as watched either (decision 0131).
 */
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
  /** The last position reported while playing, and when (ms); none since a seek. */
  private last: { time: number; at: number } | null = null;
  /** Time left over from slower steps, at most PLAY_SPARE_S. */
  private spare = 0;

  /**
   * A timeupdate (or "ended"): the player's position at `at` ms on the page's
   * clock (the event's timeStamp). Only playing counts: paused (unless at the
   * end) or seeking, the position moved only by a seek, if at all. The first
   * position played after a seek only says where playing starts. Each next
   * step moves the furthest point by what was played, at most the time since
   * the last step (plus PLAY_SPARE_S left over), and only on from the furthest
   * point: a step that starts ahead of it, after a seek a little past it,
   * moves it by what was played and no more, so the part skipped never counts.
   */
  played(
    video: { currentTime: number; paused: boolean; seeking: boolean; ended: boolean },
    at: number,
  ): void {
    if (video.seeking || (video.paused && !video.ended)) return;
    const time = video.currentTime;
    const last = this.last;
    this.last = { time, at };
    if (!last || time < last.time) {
      // Where playing starts (or it went back without a seek): nothing played yet.
      this.spare = 0;
      return;
    }
    const available = this.spare + Math.max(0, (at - last.at) / 1000);
    const step = Math.min(time - last.time, available);
    this.spare = Math.min(PLAY_SPARE_S, available - step);
    const reached = Math.min(time, Math.min(last.time, this.furthest) + step);
    if (reached > this.furthest) this.furthest = reached;
  }

  /**
   * A seek (the visitor's, or one sent back) or a new player: the position it
   * lands on was not reached by playing, so the next report only starts again.
   */
  sought(): void {
    this.last = null;
    this.spare = 0;
  }

  /**
   * Where a seek may land: back anywhere, forward only to the furthest point.
   * A seek within SEEK_SLACK_S past it is let through, but counts for nothing.
   */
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
