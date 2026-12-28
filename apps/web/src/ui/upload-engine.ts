// The sending half of direct uploads (direct-upload.ts): loaded only when a
// file is chosen, so a visitor's first download stays small.
//
// Files sent straight from the browser to the site's private file store
// (decision 0058). The API never receives the file: it hands back a signed
// address valid for 10 minutes, and the browser PUTs the bytes there.
//
// One DirectUpload per file slot. It starts the moment a file is chosen:
// photos are shrunk (off the main thread where the browser can), the exact
// bytes to send are hashed (SHA-256), then the upload is issued and sent in
// the background with progress and two retries, each given up only once it
// stops moving (decision 0125), never for being slow. Uploads
// live in a module-level registry, so one started on the document step keeps
// going while the visitor reads and signs, and the confirmation screen can
// still show it and retry it.
import type { UploadTicket } from '@app/shared';
import { DOCUMENT_MAX_BYTES } from './document-file.ts';
import { ApiError } from '../api.ts';
import { sendWatched, stallBounded } from '../bounded.ts';
import type {
  CapError,
  DirectUpload,
  PrepareError,
  UploadSource,
  UploadState,
} from './direct-upload.ts';

/** Photos are shrunk to this many pixels on their longer side. */
export const PHOTO_MAX_EDGE = 2000;
export const JPEG_QUALITY = 0.82;
/** Smaller photos that already fit are sent as they are. */
export const SHRINK_OVER_BYTES = 1024 * 1024;
const PUT_RETRIES = 2;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
type AllowedType = (typeof ALLOWED)[number];

export interface PreparedFile {
  blob: Blob;
  contentType: AllowedType;
  size: number;
  sha256: string;
}

async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Shrunk = { kind: 'kept' } | { kind: 'shrunk'; blob: Blob } | { kind: 'error' };

const workerSupported = () =>
  typeof Worker !== 'undefined' &&
  typeof OffscreenCanvas !== 'undefined' &&
  'convertToBlob' in OffscreenCanvas.prototype;

function shrinkInWorker(file: Blob, force: boolean): Promise<Shrunk> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./shrink-worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve({ kind: 'error' });
      return;
    }
    const done = (r: Shrunk) => {
      worker.terminate();
      resolve(r);
    };
    worker.onmessage = (e: MessageEvent<Shrunk>) => {
      done(e.data);
    };
    worker.onerror = () => {
      done({ kind: 'error' });
    };
    worker.postMessage({
      file,
      maxEdge: PHOTO_MAX_EDGE,
      quality: JPEG_QUALITY,
      force,
      shrinkOverBytes: SHRINK_OVER_BYTES,
    });
  });
}

async function shrinkOnPage(file: Blob, force: boolean): Promise<Shrunk> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const longest = Math.max(bitmap.width, bitmap.height);
    if (!force && file.size <= SHRINK_OVER_BYTES && longest <= PHOTO_MAX_EDGE) {
      bitmap.close();
      return { kind: 'kept' };
    }
    const scale = Math.min(1, PHOTO_MAX_EDGE / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
    });
    return blob ? { kind: 'shrunk', blob } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

const isPdf = (file: File) =>
  file.type === 'application/pdf' || (file.type === '' && /\.pdf$/i.test(file.name));

/**
 * The bytes to send: a PDF as it is; a photo shrunk to 2000 px and JPEG 0.82
 * when it is over 1 MB or larger than 2000 px (kept only if smaller); a photo
 * the browser cannot decode as it is, when its type is allowed and it fits.
 */
export async function prepareForUpload(
  file: File,
): Promise<PreparedFile | { error: PrepareError }> {
  const finish = async (
    blob: Blob,
    contentType: AllowedType,
  ): Promise<PreparedFile | { error: PrepareError }> =>
    blob.size > DOCUMENT_MAX_BYTES
      ? { error: 'tooLarge' }
      : { blob, contentType, size: blob.size, sha256: await sha256Hex(blob) };
  if (isPdf(file)) return finish(file, 'application/pdf');
  const own = (ALLOWED as readonly string[]).includes(file.type)
    ? (file.type as AllowedType)
    : null;
  // A type the site does not keep (HEIC, for one) has to become a JPEG.
  const force = own === null;
  let shrunk = workerSupported() ? await shrinkInWorker(file, force) : { kind: 'error' as const };
  if (shrunk.kind === 'error') shrunk = await shrinkOnPage(file, force);
  if (shrunk.kind === 'shrunk' && (force || shrunk.blob.size < file.size))
    return finish(shrunk.blob, 'image/jpeg');
  if (own) return finish(file, own);
  return { error: file.size > DOCUMENT_MAX_BYTES ? 'tooLarge' : 'unreadable' };
}

/** A PUT that answered with something other than 2xx (or never answered: 0, or -1 cancelled). */
class PutError extends Error {
  override name = 'PutError';
  readonly status: number;
  constructor(status: number) {
    super(`PUT failed (${String(status)})`);
    this.status = status;
  }
}

/**
 * One PUT of the file to its signed link. Given up once it stops moving, by
 * the stall rule that allows for the device's network buffer (bounded.ts,
 * decision 0125), never for taking long. The link's 10 minutes do not cut
 * it off: the bucket checks the link when the PUT starts. A single signed
 * PUT cannot be resumed, so a retry sends the file from its start.
 */
async function putOnce(
  ticket: UploadTicket,
  blob: Blob,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  // Its own controller: cancelling the upload gives it up, and none of the
  // queue's state is touched.
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await stallBounded(
      (watch) =>
        sendWatched(ticket.method, ticket.url, undefined, watch, {
          body: blob,
          headers: ticket.headers,
          onProgress: (loaded, total) => {
            onProgress(loaded / total);
          },
        }),
      { controller },
    );
  } catch (err) {
    if (signal.aborted) throw new PutError(-1);
    throw new PutError(err instanceof ApiError ? err.status : 0);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Sends the file, retrying twice (1 s, then 2 s) on no answer or a server error. */
async function put(
  ticket: UploadTicket,
  blob: Blob,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await putOnce(ticket, blob, onProgress, signal);
      return;
    } catch (err) {
      const status = err instanceof PutError ? err.status : 0;
      const retryable = status === 0 || status >= 500;
      // A link past its end is refused (403, not retried): Retry asks for a new one.
      if (signal.aborted || !retryable || attempt >= PUT_RETRIES) throw err;
      await sleep(1000 * 2 ** attempt);
    }
  }
}

export class DirectUploadEngine implements DirectUpload {
  private current: UploadState = {
    phase: 'preparing',
    progress: 0,
    uploadId: null,
    error: null,
    canContinue: true,
    size: null,
  };
  private listeners = new Set<() => void>();
  private prepared: Promise<PreparedFile | { error: PrepareError }>;
  private file: PreparedFile | null = null;
  private source: UploadSource | null = null;
  private issueKey: string | null = null;
  private abort = new AbortController();
  private run = 0;

  constructor(file: File) {
    this.prepared = prepareForUpload(file).then((p) => {
      if ('error' in p) this.set({ phase: 'failed', error: p.error });
      else {
        this.file = p;
        if (this.current.phase === 'preparing') this.set({ phase: 'ready', size: p.size });
        else this.set({ size: p.size });
      }
      return p;
    });
  }

  get state(): UploadState {
    return this.current;
  }

  /** The exact bytes sent (after shrinking), for the phone to keep (decision 0096). */
  sentFile = async (): Promise<Blob | null> => {
    const p = await this.prepared;
    return 'error' in p ? null : p.blob;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<UploadState>): void {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }

  /**
   * Issues (or issues again, when `key` changed: a new expiry date) and sends.
   * Safe to call repeatedly with the same key.
   */
  ensure(key: string, source: UploadSource): void {
    if (this.issueKey === key && this.current.phase !== 'failed') return;
    this.issueKey = key;
    this.source = source;
    void this.start(false);
  }

  /** After a failure: the same slot again (a new signed address), or a new issue if none. */
  retry(): void {
    if (!this.source) return;
    void this.start(this.current.uploadId !== null);
  }

  /** From sign-in on, a retry asks the visitor's pass for a new address. */
  useReissue(reissue: UploadSource['reissue']): void {
    if (this.source) this.source = { ...this.source, reissue };
  }

  /** Stops sending (the visitor cancelled, or chose another file). */
  cancel(): void {
    this.run++;
    this.abort.abort();
  }

  private async start(again: boolean): Promise<void> {
    const run = ++this.run;
    this.abort.abort();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const prepared = await this.prepared;
    if ('error' in prepared || run !== this.run || !this.source) return;
    const source = this.source;
    this.set({ phase: 'issuing', progress: 0, error: null });
    let ticket: UploadTicket;
    try {
      ticket =
        again && this.current.uploadId
          ? await source.reissue(this.current.uploadId)
          : await source.issue({
              contentType: prepared.contentType,
              size: prepared.size,
              sha256: prepared.sha256,
            });
    } catch (err) {
      if (run !== this.run) return;
      // The site already has the file (409): done, nothing to send.
      if ((err as { code?: string } | null)?.code === 'upload_received') {
        this.set({ phase: 'saved', progress: 1, error: null, received: true });
        return;
      }
      const cap = (err as Partial<CapError> | null)?.code === 'too_many_uploads';
      this.set({
        phase: 'failed',
        error: cap ? 'cap' : 'network',
        canContinue: cap ? (err as CapError).canContinue !== false : true,
      });
      return;
    }
    if (run !== this.run) return;
    this.set({ phase: 'uploading', uploadId: ticket.uploadId, progress: 0 });
    try {
      await put(
        ticket,
        prepared.blob,
        (progress) => {
          if (run === this.run) this.set({ progress });
        },
        signal,
      );
      if (run === this.run) this.set({ phase: 'saved', progress: 1 });
    } catch {
      if (run === this.run) this.set({ phase: 'failed', error: 'network' });
    }
  }

  /** Once the file is ready to send, or refused (too large, unreadable). */
  async ready(): Promise<UploadState> {
    return this.until(
      (s) => s.phase !== 'preparing',
      () => this.current,
    );
  }

  /** The upload id once issued (null if issuing failed or the file was refused). */
  async ticketed(): Promise<string | null> {
    return this.until(
      (s) => s.uploadId !== null || s.phase === 'failed',
      () => this.current.uploadId,
    );
  }

  /** True once the file is saved; false on failure, on `timeoutMs`, or when `signal` aborts. */
  async saved(timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, timeoutMs);
      signal?.addEventListener('abort', () => {
        resolve(false);
      });
    });
    try {
      return await Promise.race([
        this.until(
          (s) => s.phase === 'saved' || s.phase === 'failed',
          () => this.current.phase === 'saved',
        ),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private until<T>(done: (s: UploadState) => boolean, value: () => T): Promise<T> {
    if (done(this.current)) return Promise.resolve(value());
    return new Promise((resolve) => {
      const off = this.subscribe(() => {
        if (done(this.current)) {
          off();
          resolve(value());
        }
      });
    });
  }
}
