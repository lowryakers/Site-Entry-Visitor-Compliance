// A file sent with XMLHttpRequest under the stall rule (decision 0125): the
// bucket PUT of a visitor's document (upload-engine.ts), Setup's safety video
// and its previous-system records. Loaded only with them, never in a
// visitor's first download.
//
// A slow send that keeps moving is never cut off; one where nothing moves is
// given up (stall.ts, decision 0120). What counts as "nothing moving" has to
// allow for how a browser reports a file going out: it counts bytes as sent
// once the device's network buffer has taken them, so progress arrives in
// steps the size of what that buffer took at once, and once the last step is
// reported, everything the buffer still holds has yet to leave. On a slow
// line with a large buffer the gaps between steps are long and the answer
// comes long after the last one. So the wait grows with the largest step seen:
// the time that step takes to leave on a slow uplink, never less than the 8
// seconds and never more than the 60 of decision 0120.
import { STALL_CAP_MS, STALL_MS, stallTimer, watchXhr } from '../stall.ts';

/**
 * The slowest uplink a step is allowed for: 256 kbps, a weak 3G line, about a
 * third of Chrome's "Slow 4G" upload (decision 0072).
 */
export const SLOW_UPLINK_BYTES_PER_S = 32 * 1024;

/** How long nothing may move, after a largest step of `step` bytes. */
export const stallWaitMs = (step: number): number =>
  Math.min(STALL_CAP_MS, Math.max(STALL_MS, (step / SLOW_UPLINK_BYTES_PER_S) * 1000));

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
    let step = 0;
    const timer = stallTimer(
      () => stallWaitMs(step),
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
      step = Math.max(step, e.loaded - sent);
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
    timer.moving();
    xhr.send(o.body);
  });
}
