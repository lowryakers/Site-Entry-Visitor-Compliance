// Files sent straight from the browser to the site's private file store
// (decision 0058): the shapes, the page's registry of uploads, and the hooks
// that show them. The sending itself (shrinking, hashing, the PUT) is in
// upload-engine.ts, loaded only once a file is chosen.
import type { UploadTicket } from '@app/shared';
import { useSyncExternalStore } from 'react';

export type PrepareError = 'tooLarge' | 'unreadable';
type UploadType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/** Where to get a signed address: a new upload, or again for the same slot. */
export interface UploadSource {
  issue: (file: { contentType: UploadType; size: number; sha256: string }) => Promise<UploadTicket>;
  reissue: (uploadId: string) => Promise<UploadTicket>;
}

export type UploadPhase = 'preparing' | 'ready' | 'issuing' | 'uploading' | 'saved' | 'failed';

export interface UploadState {
  phase: UploadPhase;
  /** 0..1 while uploading. */
  progress: number;
  uploadId: string | null;
  /** Why it failed: the file itself, the site's daily cap, or the network. */
  error: PrepareError | 'cap' | 'network' | null;
  /** The site already has this file (a retry answered 409): nothing to send. */
  received?: boolean;
  /** cap only: whether the visitor may go on without the file. */
  canContinue: boolean;
  /** The bytes being sent (after shrinking), for tests and the size message. */
  size: number | null;
}

/** Thrown by an UploadSource when the site has taken all it can today. */
export interface CapError {
  code: 'too_many_uploads';
  canContinue?: boolean;
}

/** One file slot's upload: started when the file is chosen. */
export interface DirectUpload {
  readonly state: UploadState;
  subscribe: (listener: () => void) => () => void;
  /** Issues (again, when `key` changed) and sends. Safe to repeat. */
  ensure: (key: string, source: UploadSource) => void;
  /** After a failure: a new signed address for the same slot, and send again. */
  retry: () => void;
  /**
   * After sign-in, retries come from the visitor's pass (decision 0058): a
   * new signed address for a new key, asked for this way from then on.
   */
  useReissue: (reissue: UploadSource['reissue']) => void;
  cancel: () => void;
  /** Once the file is ready to send, or refused. */
  ready: () => Promise<UploadState>;
  /** The upload id once issued; null if issuing failed. */
  ticketed: () => Promise<string | null>;
  /** The exact bytes sent (after shrinking); null if the file was refused. */
  sentFile: () => Promise<Blob | null>;
  /** True once saved; false on failure, timeout or abort. */
  saved: (timeoutMs: number, signal?: AbortSignal) => Promise<boolean>;
}

const loadEngine = () => import('./upload-engine.ts');

/**
 * Fetches the sending code ahead of a file being chosen (decision 0058,
 * addendum): when a document step opens, not in the first page load.
 */
export function prefetchUploadEngine(): void {
  loadEngine().catch(() => undefined);
}

/** Starts preparing a chosen file (loads the sending code the first time). */
export async function startUpload(file: File): Promise<DirectUpload> {
  const { DirectUploadEngine } = await loadEngine();
  return new DirectUploadEngine(file);
}

/** Uploads in progress on this page, by slot (e.g. `${entryToken}:insurance`). */
const registry = new Map<string, DirectUpload>();
const registryListeners = new Set<() => void>();

export const uploadSlots = {
  get: (slot: string): DirectUpload | undefined => registry.get(slot),
  set: (slot: string, upload: DirectUpload): void => {
    registry.get(slot)?.cancel();
    registry.set(slot, upload);
    for (const l of registryListeners) l();
  },
  /** Forgets the slot without stopping its upload (a kiosk's next visitor). */
  release: (slot: string): void => {
    registry.delete(slot);
    for (const l of registryListeners) l();
  },
  clear: (slot: string): void => {
    registry.get(slot)?.cancel();
    registry.delete(slot);
    for (const l of registryListeners) l();
  },
};

const subscribeRegistry = (l: () => void) => {
  registryListeners.add(l);
  return () => {
    registryListeners.delete(l);
  };
};

/** The upload in a slot, re-rendering when the slot is filled or cleared. */
export function useUploadSlot(slot: string): DirectUpload | undefined {
  return useSyncExternalStore(subscribeRegistry, () => registry.get(slot));
}

const NONE = () => () => undefined;

/** An upload's state, re-rendering on every change (progress included). */
export function useUploadState(upload: DirectUpload | null | undefined): UploadState | null {
  return useSyncExternalStore(upload ? upload.subscribe : NONE, () => upload?.state ?? null);
}
