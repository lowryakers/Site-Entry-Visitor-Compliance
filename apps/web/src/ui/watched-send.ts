// A file sent with XMLHttpRequest under the stall rule (decision 0125): the
// bucket PUT of a visitor's document (upload-engine.ts), Setup's safety video
// and its previous-system records. Loaded only with them, never in a
// visitor's first download.
//
// A slow send that keeps moving is never cut off; one where nothing moves is
// given up (stall.ts, decision 0120). What counts as "nothing moving" has to
// allow for how a browser reports a file going out: it counts bytes as sent
// once the device's network buffer has taken them. The buffer can take
// megabytes at once and then nothing for a long time while it empties, and
// once the last byte is reported everything it holds has yet to leave. So
// the wait allows for the line: on the slowest uplink served, everything
// reported so far has left by the send's start plus that many bytes at that
// speed. Until then the send may be silent; after it, 8 seconds of nothing is
// a stall. Never more than decision 0120's 60 seconds at a time.
import { STALL_CAP_MS, STALL_MS, stallTimer, watchXhr } from '../stall.ts';

/**
 * The slowest uplink served: 256 kbps, a weak 3G line, about a
 * third of Chrome's "Slow 4G" upload (decision 0072).
 */
export const SLOW_UPLINK_BYTES_PER_S = 32 * 1024;

/**
 * How long nothing may move, `elapsedMs` into a send that has reported
 * `sent` bytes: the time left until the slowest uplink served would have
 * carried them all, plus the 8 seconds, never more than 60.
 */
export const stallWaitMs = (sent: number, elapsedMs: number): number =>
  Math.min(
    STALL_CAP_MS,
    Math.max(0, (sent / SLOW_UPLINK_BYTES_PER_S) * 1000 - elapsedMs) + STALL_MS,
  );

/** Why a send did not get an answer. */
export class SendFailed extends Error {
  override name = 'SendFailed';
  readonly reason: 'stalled' | 'network' | 'cancelled';
  constructor(reason: SendFailed['reason']) {
    super(`Send failed (${reason})`);
    this.reason = reason;
  }
}

export interface Sent {
  status: number;
  text: string;
}

/**
 * Sends `body` and resolves with the answer, whatever its status. Rejects
 * with SendFailed: 'stalled' when nothing moved for the stall wait,
 * 'network' when there was no answer, 'cancelled' when `signal` aborted.
 */
export function sendWatched(o: {
  method: 'PUT' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body: Blob;
  /** Bytes of the body sent so far, and the whole. */
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<Sent> {
  return new Promise<Sent>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let failed: SendFailed['reason'] = 'network';
    let sent = 0;
    let started = 0;
    const timer = stallTimer(
      () => stallWaitMs(sent, performance.now() - started),
      () => {
        failed = 'stalled';
        xhr.abort();
      },
    );
    const end = (fn: () => void) => {
      timer.stop();
      o.signal?.removeEventListener('abort', cancel);
      fn();
    };
    const cancel = () => {
      failed = 'cancelled';
      xhr.abort();
    };
    xhr.open(o.method, o.url);
    for (const [name, value] of Object.entries(o.headers ?? {}))
      // The browser sets Content-Length itself.
      if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    // Before watchXhr's own listener, so the wait it sets counts this step.
    xhr.upload.addEventListener('progress', (e) => {
      sent = e.loaded;
      if (e.lengthComputable && e.total > 0) o.onProgress?.(e.loaded, e.total);
    });
    watchXhr(xhr, timer.moving);
    xhr.onload = () => {
      end(() => {
        resolve({ status: xhr.status, text: xhr.responseText });
      });
    };
    const noAnswer = () => {
      end(() => {
        reject(new SendFailed(failed));
      });
    };
    xhr.onerror = noAnswer;
    xhr.onabort = noAnswer;
    xhr.ontimeout = noAnswer;
    if (o.signal?.aborted) {
      reject(new SendFailed('cancelled'));
      return;
    }
    o.signal?.addEventListener('abort', cancel, { once: true });
    started = performance.now();
    timer.moving();
    xhr.send(o.body);
  });
}
