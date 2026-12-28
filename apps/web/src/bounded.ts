// A request that is never waited for without end (decision 0120): given up
// once nothing has moved for the stall wait, or when the browser says the
// signal is back, so one request with no answer cannot hold back every later
// one. The kiosk queue's sends (kiosk-queue.ts) and the evacuation roll call's
// (decision 0122) go through it. Its own module, so the staff app has it
// without the kiosk queue. One stall count and one "signal back" for the
// page: they describe its connection, whichever feature is sending.
import type { ErrorResponse } from '@app/shared';
import { ApiError } from './api.ts';
import { FALLBACK_MS } from './entry/fallback.tsx';

/**
 * What a send is given (see `bounded`): `signal` aborts it, and `moving` is
 * called each time it shows it is still under way, with the bytes of its
 * body reported sent so far when it knows them (decision 0125).
 */
export interface Watch {
  signal: AbortSignal;
  moving: (sent?: number) => void;
}

/**
 * A send where nothing moves for this long is given up, as a sign-in with no
 * answer is (decision 0072): on weak Wi-Fi a request may hang rather than
 * fail, and every later run would otherwise wait behind it (decision 0120).
 * Counted from the last byte that went out, so a large file on a slow
 * connection takes as long as it takes; once all is sent, the answer's
 * headers have this long to arrive.
 */
export const SEND_TIMEOUT_MS = FALLBACK_MS;
/** The longest wait for a send to move again, however often sends stalled. */
export const STALL_CAP_MS = 60_000;

/**
 * A body going out is allowed for at this speed (decision 0125). A browser
 * counts bytes as sent once the device's network buffer has taken them: it
 * can take megabytes at once, then say nothing while they leave, and the
 * last of them are still leaving when it says all is sent. So a send may be
 * silent until the bytes it reported would have arrived at this speed, plus
 * its usual wait. With no body, the usual wait alone.
 */
export const FLOOR_BYTES_PER_S = 16 * 1024;
/** The longest silence a queue's send with a body is allowed (decision 0125). */
export const BODY_CAP_MS = 120_000;

/** A signed bucket link's life when its address does not say: PUT_TTL_SECONDS in the API. */
const LINK_TTL_MS = 600_000;
/** A send to a signed link is given up this long before the link ends. */
export const LINK_MARGIN_MS = 15_000;

/**
 * When a send to a signed link must have finished, as a `performance.now()`
 * time: the link's life from its signature (X-Amz-Expires, set by the API's
 * signing), counted from when the link arrived on this device, less
 * LINK_MARGIN_MS. Counted on this device, so a wrong clock on it changes nothing.
 */
export function linkEndsAt(url: string, arrivedAt: number): number {
  const seconds = Number(new URL(url).searchParams.get('X-Amz-Expires'));
  const life = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : LINK_TTL_MS;
  return arrivedAt + life - LINK_MARGIN_MS;
}

/**
 * The one stall timer (decisions 0120, 0125): `onStall` once nothing has
 * moved for `base` ms, plus the time left until the bytes reported would
 * have arrived at FLOOR_BYTES_PER_S, never past `capMs()` from now.
 */
function stallTimer(base: number, capMs: () => number, onStall: () => void) {
  const started = performance.now();
  let sent = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const moving = (bytes?: number) => {
    if (bytes !== undefined) sent = bytes;
    const due = (sent / FLOOR_BYTES_PER_S) * 1000 - (performance.now() - started);
    clearTimeout(timer);
    timer = setTimeout(onStall, Math.max(0, Math.min(capMs(), Math.max(0, due) + base)));
  };
  const stop = () => {
    clearTimeout(timer);
  };
  return { moving, stop };
}

/**
 * Sends given up in a row for not moving. Each doubles the next one's wait,
 * up to STALL_CAP_MS: a connection with long pauses still gets its file
 * through, rather than being cut off and started again every 8 seconds.
 * Any answer from the server starts it again at 8 seconds.
 */
let stalls = 0;
const stallMs = () => Math.min(SEND_TIMEOUT_MS * 2 ** stalls, STALL_CAP_MS);

/** The sends on their way now. */
const onTheirWay = new Set<{ controller: AbortController; afterSignal: boolean }>();
/** How often the browser said the signal is back. */
let signals = 0;
/** The signal whose own retry has sent nothing yet, or 0: the next send is that retry. */
let retryPending = 0;

/**
 * The browser says the signal is back. A send that left before then went out
 * on the connection that had none and may never be answered: it is given up
 * now, and the run it belongs to (oneAtATime) sends again at once. The send
 * that follows left after the signal came back, so later calls leave it be;
 * the stall wait still bounds it. Called again and again, it never gives up
 * the send that followed it, so the queue always moves on.
 *
 * Returns this signal, for `signalHandled` once its retry has run: a signal
 * whose retry sent nothing (nothing waiting) must not mark a later send,
 * made with no signal, as the one that followed it.
 */
export function signalBack(): number {
  for (const s of onTheirWay) if (!s.afterSignal) s.controller.abort();
  signals++;
  retryPending = signals;
  return signals;
}

/** The retry started by this signal has run, whether or not it sent anything. */
export function signalHandled(signal: number): void {
  if (retryPending === signal) retryPending = 0;
}

/**
 * Runs one request of the queue: given up once it has not moved for the
 * stall wait (SEND_TIMEOUT_MS, longer after stalls in a row), or by
 * `signalBack`. Throws when it fails or is given up.
 */
export async function bounded<T>(request: (watch: Watch) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const mine = { controller, afterSignal: retryPending !== 0 };
  retryPending = 0;
  onTheirWay.add(mine);
  const { moving, stop } = stallTimer(
    stallMs(),
    () => BODY_CAP_MS,
    () => {
      stalls++;
      controller.abort();
    },
  );
  moving();
  try {
    const result = await request({ signal: controller.signal, moving });
    // Given up as its answer arrived: what was read may be cut short. Sent again.
    if (controller.signal.aborted) throw new Error('Given up');
    stalls = 0;
    return result;
  } catch (e) {
    // The server answered, if only with an error: the connection works.
    if (e instanceof ApiError && e.status > 0) stalls = 0;
    throw e;
  } finally {
    stop();
    onTheirWay.delete(mine);
  }
}

/**
 * A send of its own, not the queue's (decision 0125): a file to the bucket or
 * to Setup. The same stall rule, with its own state: its wait is always the
 * 8 seconds plus the bytes' time, its stalls never lengthen the queue's next
 * wait, and "signal back" leaves it be. Never silent past `endsAt` (a
 * `performance.now()` time: a signed link's end), else BODY_CAP_MS at a time.
 * `signal` cancels it. Throws when it fails, stalls or is cancelled.
 */
export async function boundedSend<T>(
  request: (watch: Watch) => Promise<T>,
  { endsAt, signal }: { endsAt?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) controller.abort();
  const { moving, stop } = stallTimer(
    SEND_TIMEOUT_MS,
    () => (endsAt === undefined ? BODY_CAP_MS : endsAt - performance.now()),
    cancel,
  );
  moving();
  try {
    const result = await request({ signal: controller.signal, moving });
    if (controller.signal.aborted) throw new Error('Given up');
    return result;
  } finally {
    stop();
    signal?.removeEventListener('abort', cancel);
  }
}

/**
 * A JSON POST of the queue, watched as it goes (decision 0120). Through
 * XMLHttpRequest, not fetch, because only it says how much of the body has
 * gone out: a large file on a slow connection is still moving, a dead one is
 * not. Fails as ApiError, as `call` does ('network' when there was no answer).
 */
export function postWatched<T>(path: string, json: unknown, watch: Watch): Promise<T> {
  return sendWatched<T>('POST', path, json, watch);
}

/**
 * `postWatched` for any method, with no body when `json` is undefined: the
 * roll call's requests (decision 0122).
 */
export function sendWatched<T>(
  method: 'GET' | 'POST',
  path: string,
  json: unknown,
  { signal, moving }: Watch,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const noAnswer = () => {
      reject(new ApiError(0, 'network', 'No connection'));
    };
    xhr.open(method, path);
    if (json !== undefined) xhr.setRequestHeader('content-type', 'application/json');
    watchXhr(xhr, moving);
    xhr.onerror = noAnswer;
    xhr.onabort = noAnswer;
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON: an error page, read as the server's error below.
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as T);
        return;
      }
      const error = (body as Partial<ErrorResponse> | null)?.error;
      reject(new ApiError(xhr.status, error?.code ?? 'internal', error?.message ?? xhr.statusText));
    };
    if (signal.aborted) {
      noAnswer();
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        xhr.abort();
      },
      { once: true },
    );
    xhr.send(json === undefined ? null : JSON.stringify(json));
  });
}

/**
 * A watched request's signs of life: bytes of the body going out (with how
 * many), then all of them out (the wait for the answer's headers starts),
 * then the headers and the answer arriving.
 */
function watchXhr(xhr: XMLHttpRequest, moving: Watch['moving']) {
  xhr.upload.addEventListener('progress', (e) => {
    moving(e.loaded);
  });
  xhr.upload.addEventListener('load', () => {
    moving();
  });
  xhr.addEventListener('readystatechange', () => {
    moving();
  });
  xhr.addEventListener('progress', () => {
    moving();
  });
}

/**
 * A file (or any body) sent watched (decision 0125): to a signed bucket link
 * or to the API. Resolves with the answer whatever its status; fails as
 * ApiError 'network' when there was no answer or the watch gave it up.
 */
export function sendBody(
  o: {
    method: 'PUT' | 'POST';
    url: string;
    headers?: Record<string, string>;
    body: Blob;
    /** Bytes of the body sent so far, and the whole. */
    onProgress?: (loaded: number, total: number) => void;
  },
  { signal, moving }: Watch,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const noAnswer = () => {
      reject(new ApiError(0, 'network', 'No connection'));
    };
    xhr.open(o.method, o.url);
    for (const [name, value] of Object.entries(o.headers ?? {}))
      // The browser sets Content-Length itself.
      if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && e.total > 0) o.onProgress?.(e.loaded, e.total);
    });
    watchXhr(xhr, moving);
    xhr.onerror = noAnswer;
    xhr.onabort = noAnswer;
    xhr.onload = () => {
      resolve({ status: xhr.status, text: xhr.responseText });
    };
    if (signal.aborted) {
      noAnswer();
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        xhr.abort();
      },
      { once: true },
    );
    xhr.send(o.body);
  });
}
