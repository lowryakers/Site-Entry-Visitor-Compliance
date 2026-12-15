// A document's file kept on a visitor's own phone, to use at another Entrisa
// site (decision 0092). Never in the first download, never on a kiosk.
//
// What is kept, in IndexedDB ("entrisa-phone-files", one record per kind):
// the file as it was sent (after shrinking) and the expiry the visitor gave.
// Nothing else: no site, no pass, no upload id, no document token, no name,
// no signature, no screening answer. So nothing can say where it was sent,
// and nothing of one site can go to another but the file and its date.
//
// At another site the file is offered while it is current by that site's own
// date, and if the visitor taps it, it is sent as a new upload through that
// site's normal route: the server hashes and stores its own copy under its
// own key. "Forget my files" deletes every kept file and expiry, and the
// per-site document tokens (localStorage "document:...").
import type { DocumentKind } from '@app/shared';
import type { GivenDocument } from './DocumentStep.tsx';
import { rememberedDocument } from './pass-store.ts';
import { entrySlot } from './upload-notes.ts';
import { uploadSlots } from '../ui/direct-upload.ts';

const DB = 'entrisa-phone-files';
const STORE = 'files';

/** Exactly what is kept for one kind. */
export interface KeptFile {
  kind: DocumentKind;
  /** YYYY-MM-DD, as the visitor gave it. */
  expiresOn: string;
  file: Blob;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('IndexedDB unavailable'));
    };
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = act(tx.objectStore(STORE));
      tx.oncomplete = () => {
        resolve(request.result);
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('IndexedDB failed'));
      };
    });
  } finally {
    db.close();
  }
}

/** A day (YYYY-MM-DD) in a time zone; the phone's own where the zone is unknown. */
export function dayIn(timezone: string | undefined, at = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-CA').format(at);
  }
}

/**
 * The kept file for a kind, if it is still current by the site's own date.
 * One that has expired there is never offered, and is deleted.
 */
export async function offerable(kind: DocumentKind, timezone: string): Promise<KeptFile | null> {
  try {
    const kept = await run<KeptFile | undefined>(
      'readonly',
      (s) => s.get(kind) as IDBRequest<KeptFile | undefined>,
    );
    if (!kept || !(kept.file instanceof Blob)) return null;
    if (kept.expiresOn < dayIn(timezone)) {
      await run('readwrite', (s) => s.delete(kind));
      return null;
    }
    return kept;
  } catch {
    return null;
  }
}

/**
 * Every kept file whose expiry has passed by this site's date is deleted, each
 * time a site's page opens on the phone. A file whose last day is today is
 * still current today.
 */
export async function dropExpired(timezone: string): Promise<void> {
  try {
    const today = dayIn(timezone);
    const all = await run<KeptFile[]>('readonly', (s) => s.getAll() as IDBRequest<KeptFile[]>);
    const expired = all.filter((k) => !(k.file instanceof Blob) || k.expiresOn < today);
    for (const k of expired) await run('readwrite', (s) => s.delete(k.kind));
  } catch {
    // No IndexedDB here: nothing was kept.
  }
}

/** Every kept file and expiry goes, and the per-site document tokens with them. */
export async function forgetFiles(): Promise<void> {
  rememberedDocument.clearAll();
  try {
    await run('readwrite', (s) => s.clear());
  } catch {
    // No IndexedDB here: nothing was kept.
  }
}

function sniff(bytes: Uint8Array): string {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46)
    return 'application/pdf';
  if (at(0) === 0xff && at(1) === 0xd8) return 'image/jpeg';
  if (at(0) === 0x89 && at(1) === 0x50) return 'image/png';
  if (at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  return 'application/octet-stream';
}

function fromBase64(data: string): Blob {
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type: sniff(bytes) });
}

/** Kinds kept by the last sign-in on this page, by its pass: its pass says so. */
const keptFor = new Map<string, Promise<DocumentKind[]>>();
export const keptAt = (passToken: string): Promise<DocumentKind[]> =>
  keptFor.get(passToken) ?? Promise.resolve([]);

/**
 * After a sign-in the site accepted on a visitor's own phone: each new file
 * given, current by the site's date, is kept for next time at another site,
 * replacing the one kept before. A file offered by token was not sent from
 * here, and is not kept.
 */
export function keepGiven(
  entryToken: string,
  passToken: string,
  given: Partial<Record<DocumentKind, GivenDocument>>,
  timezone: string,
): void {
  const today = dayIn(timezone);
  const kept = Promise.all(
    Object.values(given).map(async (d): Promise<DocumentKind | null> => {
      if (!d || 'token' in d || d.expiresOn < today) return null;
      const file =
        'data' in d
          ? fromBase64(d.data)
          : await uploadSlots.get(entrySlot(entryToken, d.kind))?.sentFile();
      if (!file) return null;
      const record: KeptFile = { kind: d.kind, expiresOn: d.expiresOn, file };
      await run('readwrite', (s) => s.put(record, d.kind));
      return d.kind;
    }),
  ).then(
    (kinds) => kinds.filter((k): k is DocumentKind => k !== null),
    () => [],
  );
  keptFor.set(passToken, kept);
}
