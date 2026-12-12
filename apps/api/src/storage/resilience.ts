// What keeps a slow or failing bucket from slowing anything else (decision
// 0058): a circuit breaker, a cap on calls in flight, timeouts on every call,
// and retries for the calls that are safe to repeat.
import { StorageNotFound, StorageUnavailable } from './errors.ts';

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface BreakerOptions {
  /** Failures within the window that open the breaker. */
  threshold: number;
  windowMs: number;
  /** How long it stays open before one probe is let through. */
  openMs: number;
  now?: () => number;
  onChange?: (from: BreakerState, to: BreakerState) => void;
}

/**
 * Opens after `threshold` failures within `windowMs`; while open every call
 * fails at once. After `openMs` one call is let through (half-open): success
 * closes it, failure opens it again.
 */
export class CircuitBreaker {
  private failures: number[] = [];
  private openedAt = 0;
  private stateNow: BreakerState = 'closed';
  private probing = false;
  private readonly now: () => number;
  private readonly o: BreakerOptions;

  constructor(o: BreakerOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
  }

  get state(): BreakerState {
    if (this.stateNow === 'open' && this.now() - this.openedAt >= this.o.openMs)
      this.set('half-open');
    return this.stateNow;
  }

  private set(to: BreakerState): void {
    if (to === this.stateNow) return;
    const from = this.stateNow;
    this.stateNow = to;
    this.o.onChange?.(from, to);
  }

  /** Before a call: throws if the breaker will not let it through. Returns a release. */
  admit(): { probe: boolean } {
    const state = this.state;
    if (state === 'open') throw new StorageUnavailable('breaker_open');
    if (state === 'half-open') {
      if (this.probing) throw new StorageUnavailable('breaker_open');
      this.probing = true;
      return { probe: true };
    }
    return { probe: false };
  }

  success(probe: boolean): void {
    if (probe) this.probing = false;
    if (this.stateNow !== 'closed') {
      this.failures = [];
      this.set('closed');
    }
  }

  failure(probe: boolean): void {
    const at = this.now();
    if (probe) this.probing = false;
    if (probe || this.stateNow === 'half-open') {
      this.trip(at);
      return;
    }
    this.failures = this.failures.filter((t) => at - t < this.o.windowMs);
    this.failures.push(at);
    if (this.failures.length >= this.o.threshold) this.trip(at);
  }

  private trip(at: number): void {
    this.openedAt = at;
    this.failures = [];
    this.set('open');
  }
}

/** At most `max` calls in flight; one more fails at once, it never waits in a queue. */
export class ConcurrencyCap {
  private inFlight = 0;
  readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  get active(): number {
    return this.inFlight;
  }
  acquire(): () => void {
    if (this.inFlight >= this.max) throw new StorageUnavailable('busy');
    this.inFlight++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.inFlight--;
      }
    };
  }
}

/** A call that ran out of its time. */
export class StorageTimeout extends StorageUnavailable {
  override name = 'StorageTimeout';
  constructor() {
    super('timeout');
  }
}

export interface RetryOptions {
  /** Attempts in all, the first included. 1: no retry. */
  attempts: number;
  baseMs: number;
  capMs: number;
  /** The whole call, every attempt and wait included, ends by then. */
  budgetMs: number;
  random?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const abortableSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new StorageTimeout());
      return;
    }
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new StorageTimeout());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Runs `attempt` with an abort signal that fires when the budget is spent.
 * Retries (with full-jitter exponential backoff) only failures that are not a
 * definite answer: a missing object is an answer and returns at once. A wait
 * that would pass the budget is not started.
 */
export async function withRetry<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  o: RetryOptions,
): Promise<T> {
  const controller = new AbortController();
  const deadline = Date.now() + o.budgetMs;
  const timer = setTimeout(() => {
    controller.abort();
  }, o.budgetMs);
  const random = o.random ?? Math.random;
  const sleep = o.sleep ?? abortableSleep;
  try {
    for (let n = 1; ; n++) {
      try {
        return await raceAbort(attempt(controller.signal), controller.signal);
      } catch (err) {
        if (controller.signal.aborted) throw new StorageTimeout();
        if (err instanceof StorageNotFound || n >= o.attempts) throw err;
        const wait = random() * Math.min(o.capMs, o.baseMs * 2 ** (n - 1));
        if (Date.now() + wait >= deadline) throw err;
        await sleep(wait, controller.signal);
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Settles when the work does, or rejects the moment the signal fires, whichever is first. */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new StorageTimeout());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new StorageTimeout());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}
