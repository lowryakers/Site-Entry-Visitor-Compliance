// How many times something happened in the last window, in memory, per
// instance: the overall cap on new customers an hour (the Dec 11 audit).
// Running more than one instance would need a shared store, as the rate limits
// do (docs/architecture.md).
export class SlidingWindow {
  readonly max: number;
  readonly windowMs: number;
  private readonly now: () => number;
  private readonly times: number[] = [];
  private warned = false;

  constructor(max: number, windowMs: number, now: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
  }

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    while (this.times.length > 0 && (this.times[0] ?? 0) <= cutoff) this.times.shift();
    if (this.times.length < this.max) this.warned = false;
  }

  /** The window already holds `max`: refuse the next one. */
  full(): boolean {
    this.prune();
    return this.times.length >= this.max;
  }

  record(): void {
    this.times.push(this.now());
  }

  /** True once per full window, so a refusal is logged once, not each time. */
  firstRefusal(): boolean {
    if (this.warned) return false;
    this.warned = true;
    return true;
  }
}
