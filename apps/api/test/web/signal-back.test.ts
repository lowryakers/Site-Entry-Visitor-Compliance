// The signal coming back (decision 0120, as amended), as the browser runs it
// (apps/web/src/bounded.ts): an "online" event gives up a send of the queue
// that left before it only when that send left while the browser said there
// was no signal, or is not moving (nothing reported for the stall window,
// plus the time its reported bytes take at the floor speed of decision 0125).
// A send that is moving bytes is left be. The queue's run (oneAtATime) sends
// again at once after one given up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Bounded from '../../../web/src/bounded.ts';
import type { Watch } from '../../../web/src/bounded.ts';
import type * as KioskQueue from '../../../web/src/entry/kiosk-queue.ts';

// Imported again for each test, below: the page's state starts afresh.
let b: typeof Bounded;
let oneAtATime: (typeof KioskQueue)['oneAtATime'];

/** What the browser says of its signal. */
const browser = { onLine: true };

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', browser);
  browser.onLine = true;
  // Each test starts with the page's own state: no stalls, no signal yet.
  vi.resetModules();
  b = await import('../../../web/src/bounded.ts');
  ({ oneAtATime } = await import('../../../web/src/entry/kiosk-queue.ts'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A send of the queue that answers only when told, and moves when told. */
function send() {
  let watch: Watch | undefined;
  let answer: (value: string) => void = () => undefined;
  const outcome = { settled: 'pending' as 'pending' | 'answered' | 'given up' };
  const done = b
    .bounded(
      (w) =>
        new Promise<string>((resolve) => {
          watch = w;
          answer = resolve;
        }),
    )
    .then(
      (value) => {
        outcome.settled = 'answered';
        return value;
      },
      (e: unknown) => {
        outcome.settled = 'given up';
        throw e;
      },
    );
  done.catch(() => undefined);
  return {
    done,
    outcome,
    /** Its body's bytes reported going out, so far. */
    moves: (sent?: number) => {
      watch?.moving(sent);
    },
    answer: (value: string) => {
      answer(value);
    },
  };
}

/** The browser says the signal is back, and the retry it starts has run. */
async function back() {
  const signal = b.signalBack();
  await vi.advanceTimersByTimeAsync(0);
  b.signalHandled(signal);
}

const MB = 1024 * 1024;

describe('the signal back', () => {
  it('gives up a send that left while the browser said there was no signal, and the run sends again at once', async () => {
    browser.onLine = false;
    let tries = 0;
    let first: ReturnType<typeof send> | undefined;
    let second: ReturnType<typeof send> | undefined;
    const run = oneAtATime(async () => {
      tries++;
      const s = send();
      if (tries === 1) first = s;
      else second = s;
      return s.done.then(
        () => 'sent',
        () => 'later',
      );
    });
    const runs = run();
    await vi.advanceTimersByTimeAsync(0);
    // It is moving bytes, as a send into a dead connection can report.
    first?.moves(2 * MB);
    await vi.advanceTimersByTimeAsync(500);
    first?.moves(3 * MB);
    browser.onLine = true;
    const signal = b.signalBack();
    void run();
    await vi.advanceTimersByTimeAsync(0);
    expect(first?.outcome.settled).toBe('given up');
    // Sent again at once, not at the next 15-second try.
    expect(tries).toBe(2);
    second?.answer('ok');
    expect(await runs).toBe('sent');
    b.signalHandled(signal);
    expect(second?.outcome.settled).toBe('answered');
  });

  it('gives up a send that has moved nothing at all (one the line holds)', async () => {
    const s = send();
    await vi.advanceTimersByTimeAsync(100);
    await back();
    expect(s.outcome.settled).toBe('given up');
  });

  it('leaves be a send that left with signal and is moving bytes, however silent its buffer', async () => {
    const s = send();
    await vi.advanceTimersByTimeAsync(5);
    // The device's buffer takes 4 MB at once, then says nothing while they
    // leave (decision 0125): 20 seconds later it is still moving.
    s.moves(4 * MB);
    await vi.advanceTimersByTimeAsync(20_000);
    await back();
    expect(s.outcome.settled).toBe('pending');
    s.moves(5 * MB);
    await vi.advanceTimersByTimeAsync(1_000);
    await back();
    expect(s.outcome.settled).toBe('pending');
    s.answer('ok');
    expect(await s.done).toBe('ok');
  });

  it('gives up a send with no bytes moving for the stall window, before its doubled wait', async () => {
    // One send given up for not moving: the next one waits 16 seconds.
    const stalled = send();
    await vi.advanceTimersByTimeAsync(b.SEND_TIMEOUT_MS);
    expect(stalled.outcome.settled).toBe('given up');

    const s = send();
    s.moves(2_600);
    // The stall window: 8 seconds, plus the bytes reported at the floor speed.
    const window = b.SEND_TIMEOUT_MS + (2_600 / b.FLOOR_BYTES_PER_S) * 1000;
    // Within the stall window: still moving, left be.
    await vi.advanceTimersByTimeAsync(window - 1_000);
    await back();
    expect(s.outcome.settled).toBe('pending');
    // Past it, and short of the 16 seconds: the signal back gives it up.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.outcome.settled).toBe('pending');
    await back();
    expect(s.outcome.settled).toBe('given up');
  });

  it('never gives up the send that followed a signal, moving or not', async () => {
    b.signalBack();
    const s = send();
    await vi.advanceTimersByTimeAsync(100);
    await back();
    expect(s.outcome.settled).toBe('pending');
  });
});
