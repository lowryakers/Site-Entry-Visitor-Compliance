// A document's file, kept on a kiosk tablet until its sign-in is sent
// (decision 0090). Too large for localStorage, so in IndexedDB, named by the
// sign-in's id and the document's kind; removed as soon as the sign-in is sent
// or expires, and at the 7-day cleanup when no kept sign-in names it
// (decision 0124). Nothing else is kept here.
const DB = 'entrisa-kiosk';
const STORE = 'files';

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

const key = (clientId: string, kind: string) => `${clientId}:${kind}`;

export const keepFile = (clientId: string, kind: string, data: string) =>
  run('readwrite', (s) => s.put(data, key(clientId, kind))).then(() => undefined);

export const keptFile = (clientId: string, kind: string) =>
  run<string | undefined>(
    'readonly',
    (s) => s.get(key(clientId, kind)) as IDBRequest<string | undefined>,
  );

/** Every file of a sign-in goes. */
export const dropFiles = (clientId: string) =>
  run('readwrite', (s) => s.delete(IDBKeyRange.bound(`${clientId}:`, `${clientId}:￿`))).then(
    () => undefined,
  );

/**
 * Every file whose sign-in is not in `named` goes (decision 0124): a file
 * left behind when its sign-in could not be kept, or was removed without it.
 */
export async function dropFilesExcept(named: ReadonlySet<string>): Promise<void> {
  const keys = await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
  const orphans = keys.map(String).filter((k) => !named.has(k.slice(0, k.indexOf(':'))));
  if (orphans.length === 0) return;
  await run('readwrite', (s) => {
    let last: IDBRequest<undefined> | undefined;
    for (const k of orphans) last = s.delete(k);
    return last as IDBRequest<undefined>;
  });
}
