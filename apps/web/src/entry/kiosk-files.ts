// A document's file, kept on a kiosk tablet until its sign-in is sent
// (decision 0090). Too large for localStorage, so in IndexedDB, named by the
// sign-in's id and the document's kind; removed as soon as the sign-in is sent
// or expires. Nothing else is kept here.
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
