// Sign-ins finished with no signal, kept on the device and sent in order when
// the signal is back. Written for a kiosk tablet (decision 0090); nothing here
// knows it is one, and a visitor's own phone uses it as it is (decision 0094).
//
// The rules:
// - A sign-in is kept with an id made here, before anything is sent. The
//   server stores one visit (or one refusal) per id, so sending again after
//   a lost answer is always safe.
// - Never a screening answer: only "passed" or "stopped" (decision 0021).
//   The type below has no field that could hold one.
// - Sent oldest first; files kept here go one sign-in at a time, others up to
//   25 at once. A file already in the bucket is named by its upload id only.
// - Removed, with its files, as soon as the server has it. Removed unsent once
//   it is older than OFFLINE_EXPIRE_DAYS by this device's clock.
// - One the server refused for good (it could not have come from the form)
//   stays, marked, and is not sent again: staff see it as not sent.
// - A send is never waited for without end (decision 0120): one where
//   nothing moves for SEND_TIMEOUT_MS (no byte going out, then no answer) is
//   given up, and one that left before the browser said the signal was back
//   is given up then. A slow send that keeps moving is never cut off. Either
//   way the next run sends again, which the server answers from what it
//   already stored.
import type {
  DocumentKind,
  ErrorCode,
  ErrorResponse,
  LocalizedText,
  OfflineBatchResponse,
  OfflineSignInRequest,
} from '@app/shared';
import { OFFLINE_EXPIRE_DAYS } from '@app/shared/rules';
import { ApiError, rememberErrorId } from '../api.ts';
import { FALLBACK_MS } from './fallback.tsx';
import { KIOSK_QUEUE } from './kiosk-keys.ts';
import { dropFiles, keepFile, keptFile } from './kiosk-files.ts';

export interface KeptSignIn {
  request: Omit<OfflineSignInRequest, 'sentAt' | 'documents'>;
  /**
   * Its documents: a file waiting in IndexedDB, sent with it, or one that
   * reached the bucket before the signal dropped, named by its upload id.
   */
  files: ({ kind: DocumentKind; expiresOn: string } | { kind: DocumentKind; uploadId: string })[];
  /** For this device's On site now (staff, decision 0090): the type's name. */
  typeName: LocalizedText;
  /** The server refused it for a reason a resend will not change. */
  refused?: ErrorCode;
}

const BATCH = 25;
const DAY_MS = 86_400_000;

/**
 * What a send is given (see `bounded`): `signal` aborts it, and `moving` is
 * called each time it shows it is still under way.
 */
export interface Watch {
  signal: AbortSignal;
  moving: () => void;
}

/** `postWatched` with the queue's own request. */
export type Send = (signIns: OfflineSignInRequest[], watch: Watch) => Promise<OfflineBatchResponse>;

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
 * Runs one request, given up once it has not moved for `wait` (decision
 * 0120: no byte going out, then no answer). The queue's sends use it through
 * `bounded`; a request outside the queue (the safety video's link and ticket,
 * decision 0119) uses it alone, with the plain 8 seconds and none of the
 * queue's state. Throws when it fails or is given up.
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
  const moving = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      onStall?.();
      controller.abort();
    }, wait);
  };
  moving();
  try {
    const result = await request({ signal: controller.signal, moving });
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
 */
export async function bounded<T>(request: (watch: Watch) => Promise<T>): Promise<T> {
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
  return requestWatched<T>('POST', path, json, watch);
}

/** `postWatched` for a GET (the safety video's link, decision 0119). */
export function getWatched<T>(path: string, watch: Watch): Promise<T> {
  return requestWatched<T>('GET', path, undefined, watch);
}

function requestWatched<T>(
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
    // Bytes going out, then all of them out (the wait for the answer's headers
    // starts), then the headers and the answer arriving.
    xhr.upload.onprogress = moving;
    xhr.upload.onload = moving;
    xhr.onreadystatechange = moving;
    xhr.onprogress = moving;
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
    xhr.send(json === undefined ? null : JSON.stringify(json));
  });
}

function read(token: string): KeptSignIn[] {
  try {
    const text = localStorage.getItem(KIOSK_QUEUE + token);
    return text ? (JSON.parse(text) as KeptSignIn[]) : [];
  } catch {
    return [];
  }
}
function write(token: string, list: KeptSignIn[]) {
  if (list.length) localStorage.setItem(KIOSK_QUEUE + token, JSON.stringify(list));
  else localStorage.removeItem(KIOSK_QUEUE + token);
}

const listeners = new Set<() => void>();
const changed = () => {
  for (const l of listeners) l();
};
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab of this device (the staff app) changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith(KIOSK_QUEUE)) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export const kept = (token: string): KeptSignIn[] => read(token);

/**
 * Keeps a finished sign-in. Its files first: a sign-in is in the list only
 * once everything it needs is kept. Throws if the device cannot keep it.
 */
export async function keep(
  token: string,
  signIn: KeptSignIn,
  files: { kind: DocumentKind; data: string }[],
): Promise<void> {
  for (const f of files) await keepFile(signIn.request.clientId, f.kind, f.data);
  const list = read(token);
  if (!list.some((k) => k.request.clientId === signIn.request.clientId)) list.push(signIn);
  write(token, list);
  changed();
}

/** The server has it (by another way, e.g. an answer that came late): it goes. */
export async function forget(token: string, clientId: string): Promise<void> {
  write(
    token,
    read(token).filter((k) => k.request.clientId !== clientId),
  );
  await dropFiles(clientId).catch(() => undefined);
  changed();
}

const expired = (k: KeptSignIn, now: number) =>
  now - Date.parse(k.request.recordedAt) > OFFLINE_EXPIRE_DAYS * DAY_MS;

/**
 * Deletes every kept sign-in older than OFFLINE_EXPIRE_DAYS by this device's
 * clock, with its files, whatever its state: waiting, or refused by the
 * server. Nothing a visitor gave stays on the device longer than that.
 */
export async function expireOld(
  token: string,
  /** A visitor's own phone says so on screen (decision 0094); a kiosk just deletes it. */
  onExpired?: (k: KeptSignIn) => void,
): Promise<void> {
  const now = Date.now();
  for (const k of read(token).filter((x) => expired(x, now))) {
    onExpired?.(k);
    await forget(token, k.request.clientId);
  }
}

/**
 * One run at a time. A call while one runs does not just share it: that run's
 * request may have left before the signal came back and still fail, and the
 * caller (the browser saying it is online, a new sign-in) would then wait for
 * the next retry. It shares it and asks for one more run straight after.
 * The later calls' arguments are the first call's, as before.
 */
export function oneAtATime<A extends unknown[], T>(
  run: (...args: A) => Promise<T>,
): (...args: A) => Promise<T> {
  let running: Promise<T> | null = null;
  let calls = 0;
  return (...args) => {
    calls++;
    if (running) return running;
    running = (async () => {
      try {
        for (;;) {
          const seen = calls;
          const result = await run(...args);
          // Nobody called while it ran: done. Else once more, now.
          if (calls === seen) return result;
        }
      } finally {
        running = null;
      }
    })();
    return running;
  };
}

/**
 * Sends what is kept, oldest first, until all is sent or one send fails.
 * 'later': it stopped for want of a connection or a working server.
 * One flush at a time (oneAtATime).
 */
export const flush = oneAtATime(
  async (
    token: string,
    send: Send,
    /** A visitor's own phone says so on screen (decision 0094); a kiosk just drops it. */
    onExpired?: (k: KeptSignIn) => void,
  ): Promise<'sent' | 'later'> => {
    for (;;) {
      await expireOld(token, onExpired);
      const open = read(token).filter((k) => !k.refused);
      const first = open[0];
      if (!first) return 'sent';
      // A sign-in with files kept here goes alone; others go together, up to the next one.
      const heavy = (k: KeptSignIn) => k.files.some((f) => !('uploadId' in f));
      const withFiles = open.findIndex(heavy);
      const sendNow = heavy(first)
        ? [first]
        : open.slice(0, withFiles === -1 ? BATCH : Math.min(BATCH, withFiles));
      const signIns: OfflineSignInRequest[] = [];
      for (const k of sendNow) {
        const documents = [];
        for (const f of k.files) {
          if ('uploadId' in f) {
            documents.push(f);
            continue;
          }
          const data = await keptFile(k.request.clientId, f.kind);
          if (data) documents.push({ ...f, data });
        }
        signIns.push({ ...k.request, sentAt: new Date().toISOString(), documents });
      }
      let answer: OfflineBatchResponse;
      try {
        answer = await bounded((watch) => send(signIns, watch));
      } catch {
        return 'later';
      }
      for (const r of answer.results) {
        if ('outcome' in r || r.error.code === 'offline_expired') await forget(token, r.clientId);
        else {
          write(
            token,
            read(token).map((k) =>
              k.request.clientId === r.clientId ? { ...k, refused: r.error.code } : k,
            ),
          );
          changed();
        }
      }
    }
  },
);
