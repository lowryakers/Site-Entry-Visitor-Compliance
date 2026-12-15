// When a safety video watch counts (decision 0089): played to the end without
// skipping ahead. The player reports each position; the tracker keeps the
// furthest point reached by playing, and says where to send a seek that
// jumps past it. Faster than normal speed is skipping too: set back to 1.
// Pure, so the rule is the same on the gate, the invite page and the preview.

/** A timeupdate comes about every quarter second: a gap of this much is still playing. */
export const PLAYING_GAP_S = 1.5;
/** A seek this little past the furthest point is the player's own rounding. */
export const SEEK_SLACK_S = 1;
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
   * Whether the playhead is at the end: "ended" fired, or the position equals
   * the duration. WebKit can play to the very end and never fire "ended"
   * (decision 0092), so the last timeupdate counts as the end too. Not a
   * slack: a position short of the duration is not the end.
   */
  static atEnd(video: { ended: boolean; currentTime: number; duration: number }): boolean {
    return video.ended || (Number.isFinite(video.duration) && video.currentTime >= video.duration);
  }

  /** At the end: whether everything up to it was played. */
  complete(duration: number): boolean {
    return Number.isFinite(duration) && duration > 0 && this.furthest >= duration - END_SLACK_S;
  }
}
