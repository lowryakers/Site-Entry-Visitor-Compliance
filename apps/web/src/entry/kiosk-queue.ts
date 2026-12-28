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
// - The queue always moves on (decision 0124). A batch the server refuses
//   whole (400, or 413: too large) is split until the one it refuses is
//   alone, and that one is marked refused. A device too full to write a mark
//   keeps it in memory and goes on. An answer that leaves a sign-in out is
//   tried again only after a wait that doubles, as a stalled send's does.
//   A kept file no kept sign-in names is deleted at the 7-day cleanup.
//   A batch the server fails on (500) goes one at a time; one it fails on
//   alone stays kept, never refused, and waits before it is sent again,
//   while those after it go on.
import type {
  DocumentKind,
  ErrorCode,
  ErrorResponse,
  LocalizedText,
  OfflineBatchResponse,
  OfflineSignInRequest,
} from '@app/shared';
import { OFFLINE_EXPIRE_DAYS, signInBodyLimit } from '@app/shared/rules';
import { ApiError } from '../api.ts';
import { DOCUMENT_MAX_BYTES } from '../ui/document-file.ts';
import { FALLBACK_MS } from './fallback.tsx';
import { KIOSK_QUEUE } from './kiosk-keys.ts';
import { dropFiles, dropFilesExcept, keepFile, keptFile } from './kiosk-files.ts';

/** Why a kept sign-in is not sent: the server's code, or too large to send at all. */
export type Refusal = ErrorCode | 'too_large';

export interface KeptSignIn {
  request: Omit<OfflineSignInRequest, 'sentAt' | 'documents'>;
  /**
   * Its documents: a file waiting in IndexedDB, sent with it, or one that
   * reached the bucket before the signal dropped, named by its upload id.
   */
  files: ({ kind: DocumentKind; expiresOn: string } | { kind: DocumentKind; uploadId: string })[];
  /** For this device's On site now (staff, decision 0090): the type's name. */
  typeName: LocalizedText;
  /**
   * The server refused it for a reason a resend will not change; 'too_large'
   * when its body is over what the server takes (decision 0124).
   */
  refused?: Refusal;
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
/** The wait after `n` failures in a row: 8, 16, 32 seconds, up to STALL_CAP_MS. */
const capped = (n: number) => Math.min(SEND_TIMEOUT_MS * 2 ** n, STALL_CAP_MS);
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
 * Runs one request of the queue: given up once it has not moved for the
 * stall wait (SEND_TIMEOUT_MS, longer after stalls in a row), or by
 * `signalBack`. Throws when it fails or is given up (as ApiError 'network').
 *
 * `visitor`: a request a person on the visitor path is waiting on (decision
 * 0124), such as their pass or the returning check. It gets a flat
 * SEND_TIMEOUT_MS, the 8 seconds of decision 0072, and is no part of the
 * queue: it neither counts as a stall nor waits longer after one, and the
 * signal coming back leaves it be. `request` may ignore the signal (a promise
 * of the upload engine): it is given up all the same.
 */
export async function bounded<T>(
  request: (watch: Watch) => Promise<T>,
  { visitor = false }: { visitor?: boolean } = {},
): Promise<T> {
  const controller = new AbortController();
  const mine = { controller, afterSignal: retryPending !== 0 };
  if (!visitor) {
    retryPending = 0;
    onTheirWay.add(mine);
  }
  const wait = visitor ? SEND_TIMEOUT_MS : stallMs();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const moving = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!visitor) stalls++;
      controller.abort();
    }, wait);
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
    // Given up as its answer arrived: what was read may be cut short. Sent again.
    if (controller.signal.aborted) throw new Error('Given up');
    if (!visitor) stalls = 0;
    return result;
  } catch (e) {
    // The server answered, if only with an error: the connection works.
    if (!visitor && e instanceof ApiError && e.status > 0) stalls = 0;
    throw e;
  } finally {
    clearTimeout(timer);
    onTheirWay.delete(mine);
  }
}

/**
 * A JSON POST of the queue, watched as it goes (decision 0120). Through
 * XMLHttpRequest, not fetch, because only it says how much of the body has
 * gone out: a large file on a slow connection is still moving, a dead one is
 * not. Fails as ApiError, as `call` does ('network' when there was no answer).
 */
export function postWatched<T>(path: string, json: unknown, { signal, moving }: Watch): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const noAnswer = () => {
      reject(new ApiError(0, 'network', 'No connection'));
    };
    xhr.open('POST', path);
    xhr.setRequestHeader('content-type', 'application/json');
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
    xhr.send(JSON.stringify(json));
  });
}

/**
 * What this page knows that it could not write to the device (decision 0124):
 * a refusal it could not mark, a sign-in the server has that it could not
 * remove. Read as if written, and written again with the next change, so a
 * full device never sends the same sign-in again and again.
 */
const refusedHere = new Map<string, Refusal>();
const goneHere = new Set<string>();

function read(token: string): KeptSignIn[] {
  let list: KeptSignIn[];
  try {
    const text = localStorage.getItem(KIOSK_QUEUE + token);
    list = text ? (JSON.parse(text) as KeptSignIn[]) : [];
  } catch {
    return [];
  }
  return list
    .filter((k) => !goneHere.has(k.request.clientId))
    .map((k) => {
      const refused = refusedHere.get(k.request.clientId);
      return refused && !k.refused ? { ...k, refused } : k;
    });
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
  const id = signIn.request.clientId;
  keeping.add(id);
  try {
    for (const f of files) await keepFile(id, f.kind, f.data);
    const list = read(token);
    if (!list.some((k) => k.request.clientId === id)) list.push(signIn);
    write(token, list);
  } catch (e) {
    // Not kept after all (the device is full): its files go too, never left behind.
    await dropFiles(id).catch(() => undefined);
    throw e;
  } finally {
    keeping.delete(id);
  }
  changed();
}

/** Sign-ins whose files are being kept right now, not yet in their list. */
const keeping = new Set<string>();

/**
 * Writes the list; a device too full for it is not a reason to stop. Too
 * full for a refusal's mark, it writes the list without the marks it keeps
 * in memory, so a sign-in the server has is still removed.
 */
function tryWrite(token: string, list: KeptSignIn[]) {
  try {
    write(token, list);
    return;
  } catch {
    // Storage refused: what this page knows stays in memory (refusedHere, goneHere).
  }
  try {
    write(
      token,
      list.map((k) => {
        if (!refusedHere.has(k.request.clientId)) return k;
        const { refused: _, ...unmarked } = k;
        return unmarked;
      }),
    );
  } catch {
    // Not even that: the next change tries again.
  }
}

/** The server refused it for good: marked, kept, and not sent again. */
function markRefused(token: string, clientId: string, code: Refusal) {
  refusedHere.set(clientId, code);
  tryWrite(
    token,
    read(token).map((k) => (k.request.clientId === clientId ? { ...k, refused: code } : k)),
  );
  changed();
}

/** The server has it (by another way, e.g. an answer that came late): it goes. */
export async function forget(token: string, clientId: string): Promise<void> {
  goneHere.add(clientId);
  refusedHere.delete(clientId);
  tryWrite(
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
  await dropOrphans();
}

/**
 * Deletes every kept file that no kept sign-in on this device names, for any
 * link (decision 0124): one whose sign-in could not be written, or was
 * removed while its file was not. Its sign-in would have expired with it, so
 * no file outlives OFFLINE_EXPIRE_DAYS. Nothing is deleted when the lists
 * cannot be read.
 */
async function dropOrphans(): Promise<void> {
  const named = new Set(keeping);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(KIOSK_QUEUE)) continue;
      for (const k of JSON.parse(localStorage.getItem(key) ?? '[]') as KeptSignIn[])
        if (!goneHere.has(k.request.clientId)) named.add(k.request.clientId);
    }
  } catch {
    return;
  }
  await dropFilesExcept(named).catch(() => undefined);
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

/** The largest body the server takes for a batch: the same as for one sign-in. */
const BODY_LIMIT = signInBodyLimit(DOCUMENT_MAX_BYTES);

/** Answers in a row that left a sent sign-in out, and when the next send may go. */
let incomplete = 0;
let holdUntil = 0;

/**
 * Kept sign-ins the server failed on alone (500), and when each may go again
 * (decision 0124): never refused, only waited for, 8, 16, 32 seconds, up to a
 * minute, the stall wait's doubling. The rest go on without them.
 */
const failedOn = new Map<string, { until: number; times: number }>();

/** The server failed on the whole request (500): one sign-in in it may be the cause. */
const serverFailed = (e: unknown) => e instanceof ApiError && e.status === 500;

/** A whole request the server will never take as it is: 400, or 413 (too large). */
const refusedWhole = (e: unknown) =>
  e instanceof ApiError && (e.status === 400 || e.status === 413);

/**
 * Sends what is kept, oldest first, until all is sent or one send fails.
 * 'later': it stopped for want of a connection or a working server.
 * 'held': what is left waits after the server failed on it alone (500).
 * One flush at a time (oneAtATime).
 */
export const flush = oneAtATime(
  async (
    token: string,
    send: Send,
    /** A visitor's own phone says so on screen (decision 0094); a kiosk just drops it. */
    onExpired?: (k: KeptSignIn) => void,
  ): Promise<'sent' | 'later' | 'held'> => {
    // The most sent together: halved while the server refuses the batch whole,
    // one at a time for the rest of the run once it failed on a batch (500).
    let most = BATCH;
    let alone = false;
    for (;;) {
      await expireOld(token, onExpired);
      const waiting = read(token).filter((k) => !k.refused);
      if (!waiting.length) return 'sent';
      const now = Date.now();
      const open = waiting.filter((k) => (failedOn.get(k.request.clientId)?.until ?? 0) <= now);
      const first = open[0];
      if (!first) return 'held';
      // The last answer left one out: not again before its wait is over.
      if (Date.now() < holdUntil) return 'later';
      // A sign-in with files kept here goes alone; others go together, up to the next one.
      const heavy = (k: KeptSignIn) => k.files.some((f) => !('uploadId' in f));
      const withFiles = open.findIndex(heavy);
      const sendNow = heavy(first)
        ? [first]
        : open.slice(0, withFiles === -1 ? most : Math.min(most, withFiles));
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
      // Larger than the server takes in one body: never sent, refused here
      // as the server would refuse it (413), and the next one goes.
      if (heavy(first) && new Blob([JSON.stringify({ signIns })]).size > BODY_LIMIT) {
        markRefused(token, first.request.clientId, 'too_large');
        continue;
      }
      let answer: OfflineBatchResponse;
      try {
        answer = await bounded((watch) => send(signIns, watch));
      } catch (e) {
        if (serverFailed(e)) {
          // Failed on a batch: each goes alone, so the others get through.
          // Failed on one alone: it stays kept, not refused, and waits its turn.
          if (sendNow.length > 1) {
            most = 1;
            alone = true;
          } else {
            const times = failedOn.get(first.request.clientId)?.times ?? 0;
            failedOn.set(first.request.clientId, {
              until: Date.now() + capped(times),
              times: times + 1,
            });
          }
          continue;
        }
        if (!refusedWhole(e)) return 'later';
        // Refused whole: split it, until the one the server will not take is
        // alone. That one is refused for good, as the server would have said.
        if (sendNow.length > 1) most = Math.ceil(sendNow.length / 2);
        else
          markRefused(
            token,
            first.request.clientId,
            e instanceof ApiError && e.status === 413 ? 'too_large' : 'invalid_request',
          );
        continue;
      }
      if (!alone) most = BATCH;
      for (const s of signIns) failedOn.delete(s.clientId);
      for (const r of answer.results) {
        if ('outcome' in r || r.error.code === 'offline_expired') await forget(token, r.clientId);
        else markRefused(token, r.clientId, r.error.code);
      }
      // Every sign-in sent has its answer, or the queue would send it again at
      // once, and again: it waits 8, 16, 32 seconds, up to a minute.
      const answered = new Set(answer.results.map((r) => r.clientId));
      if (signIns.some((s) => !answered.has(s.clientId))) {
        holdUntil = Date.now() + capped(incomplete++);
        return 'later';
      }
      incomplete = 0;
    }
  },
);
