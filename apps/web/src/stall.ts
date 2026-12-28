// The stall rule (decisions 0120 and 0125): a request is given up once nothing
// about it has moved for a while, never because it is slow. Shared by the
// queue of kept sign-ins (entry/kiosk-queue.ts) and the uploads that send a
// file with XMLHttpRequest (ui/watched-send.ts). No imports: it adds nothing
// to a chunk beyond these few lines.

/** Decision 0072's 8 seconds: nothing moving for this long is no connection. */
export const STALL_MS = 8_000;
/** The longest wait for a request to move again, whatever else would allow (decision 0120). */
export const STALL_CAP_MS = 60_000;

/**
 * What a watched request is given: `signal` aborts it, and `moving` is called
 * each time it shows it is still under way.
 */
export interface Watch {
  signal: AbortSignal;
  moving: () => void;
}

/**
 * Calls `onStall` once `moving` has not been called for `wait()` milliseconds.
 * The wait is read again at every move, so it can grow as a request shows
 * how it moves. Call `moving` once to start it and `stop` when done.
 */
export function stallTimer(
  wait: () => number,
  onStall: () => void,
): { moving: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    moving: () => {
      clearTimeout(timer);
      timer = setTimeout(onStall, wait());
    },
    stop: () => {
      clearTimeout(timer);
    },
  };
}

/**
 * An XMLHttpRequest's signs of life: bytes of the body going out, then all of
 * them out (the wait for the answer's headers starts), then the headers and
 * the answer arriving. Listeners, so the caller's own handlers still run.
 */
export function watchXhr(xhr: XMLHttpRequest, moving: () => void): void {
  xhr.upload.addEventListener('progress', moving);
  xhr.upload.addEventListener('load', moving);
  xhr.addEventListener('readystatechange', moving);
  xhr.addEventListener('progress', moving);
}
