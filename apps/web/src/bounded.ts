// A request that is never waited for without end (decision 0120): given up
// once nothing has moved for the stall wait, or when the browser says the
// signal is back, so one request with no answer cannot hold back every later
// one. The kiosk queue's sends (kiosk-queue.ts), the safety video's link and
// ticket (decision 0119) and the evacuation roll call's requests (decision
// 0122) go through it. Its own module, so the staff app and the safety video
// have it without the kiosk queue. One stall count and one "signal back" for
// the page: they describe its connection, whichever feature is sending.
import type { ErrorResponse } from '@app/shared';
import { ApiError, rememberErrorId } from './api.ts';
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
/** The longest silence a send with a body is allowed, at a time (decision 0125). */
export const BODY_CAP_MS = 120_000;

/**
 * Sends given up in a row for not moving. Each doubles the next one's wait,
 * up to STALL_CAP_MS: a connection with long pauses still gets its file
 * through, rather than being cut off and started again every 8 seconds.
 * Any answer from the server starts it again at 8 seconds.
 */
let stalls = 0;
/** The wait after `n` failures in a row: 8, 16, 32 seconds, up to STALL_CAP_MS. */
export const capped = (n: number) => Math.min(SEND_TIMEOUT_MS * 2 ** n, STALL_CAP_MS);
const stallMs = () => capped(stalls);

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
 * Runs one request, given up once it has not moved for `wait` (decision
 * 0120: no byte going out, then no answer), plus the time left until the
 * bytes of its body reported sent would have arrived at FLOOR_BYTES_PER_S,
 * never more than BODY_CAP_MS at a time (decision 0125). The one stall timer. The queue's sends use it through
 * `bounded`; a request outside the queue (the safety video's link and ticket,
 * decision 0119) uses it alone, with the plain 8 seconds and none of the
 * queue's state. Throws when it fails or is given up (ApiError 'network').
 * A request that ignores its signal (a promise of the upload engine,
 * decision 0124) is given up all the same. A file sent on its own (the
 * bucket, Setup's uploads) uses it alone too, with its own `controller`.
 */
export async function stallBounded<T>(
  request: (watch: Watch) => Promise<T>,
  {
    wait = SEND_TIMEOUT_MS,
    controller = new AbortController(),
    onStall,
  }: { wait?: number; controller?: AbortController; onStall?: () => void } = {},
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const started = performance.now();
  let sent = 0;
  const moving = (bytes?: number) => {
    if (typeof bytes === 'number') sent = bytes;
    const due = (sent / FLOOR_BYTES_PER_S) * 1000 - (performance.now() - started);
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        onStall?.();
        controller.abort();
      },
      Math.min(BODY_CAP_MS, Math.max(0, due) + wait),
    );
  };
  const givenUp = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        reject(new ApiError(0, 'network', 'No connection'));
      },
      { once: true },
    );
  });
  moving();
  try {
    const result = await Promise.race([request({ signal: controller.signal, moving }), givenUp]);
    // Given up as its answer arrived: what was read may be cut short.
    if (controller.signal.aborted) throw new Error('Given up');
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs one request of the queue: given up once it has not moved for the
 * stall wait (SEND_TIMEOUT_MS, longer after stalls in a row), or by
 * `signalBack`. Throws when it fails or is given up; the next run sends again.
 *
 * `visitor`: a request a person on the visitor path waits on (decision 0124),
 * such as their pass or the returning check: `stallBounded` alone, the flat 8
 * seconds of decision 0072, with none of the queue's state.
 */
export async function bounded<T>(
  request: (watch: Watch) => Promise<T>,
  { visitor = false }: { visitor?: boolean } = {},
): Promise<T> {
  if (visitor) return stallBounded(request);
  const controller = new AbortController();
  const mine = { controller, afterSignal: retryPending !== 0 };
  retryPending = 0;
  onTheirWay.add(mine);
  try {
    const result = await stallBounded(request, {
      wait: stallMs(),
      controller,
      onStall: () => {
        stalls++;
      },
    });
    stalls = 0;
    return result;
  } catch (e) {
    // The server answered, if only with an error: the connection works.
    if (e instanceof ApiError && e.status > 0) stalls = 0;
    throw e;
  } finally {
    onTheirWay.delete(mine);
  }
}

/**
 * A JSON POST of the queue, watched as it goes (decision 0120). Through
 * XMLHttpRequest, not fetch, because only it says how much of the body has
 * gone out: a large file on a slow connection is still moving, a dead one is
 * not. Fails as ApiError, as `call` does ('network' when there was no answer),
 * and keeps the error's id for Help as `call` does.
 */
export function postWatched<T>(path: string, json: unknown, watch: Watch): Promise<T> {
  return sendWatched<T>('POST', path, json, watch);
}

/**
 * `postWatched` for any method, with no body when `json` is undefined: the
 * safety video's link and ticket page (decision 0119) and the roll call's
 * requests (decision 0122). With `file`, that is the body instead (decision
 * 0125): a document to its signed bucket link, Setup's video and records,
 * with the link's own headers and the bytes sent so far.
 */
export function sendWatched<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  json: unknown,
  { signal, moving }: Watch,
  file?: {
    body: Blob;
    headers?: Record<string, string>;
    onProgress?: (loaded: number, total: number) => void;
  },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const noAnswer = () => {
      reject(new ApiError(0, 'network', 'No connection'));
    };
    xhr.open(method, path);
    if (json !== undefined) xhr.setRequestHeader('content-type', 'application/json');
    for (const [name, value] of Object.entries(file?.headers ?? {}))
      // The browser sets Content-Length itself.
      if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    // Bytes going out (with how many), then all of them out (the wait for the
    // answer's headers starts), then the headers and the answer arriving.
    xhr.upload.onprogress = (e) => {
      moving(e.loaded);
      if (e.lengthComputable && e.total > 0) file?.onProgress?.(e.loaded, e.total);
    };
    xhr.upload.onload = () => {
      moving();
    };
    xhr.onreadystatechange = () => {
      moving();
    };
    xhr.onprogress = () => {
      moving();
    };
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
      // Its id for Help, as `call` keeps it (decision 0085). A request given up
      // had no answer, so no id: the last one stays.
      rememberErrorId(error?.id);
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
    xhr.send(file ? file.body : json === undefined ? null : JSON.stringify(json));
  });
}
