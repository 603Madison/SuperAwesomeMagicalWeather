// The page → push-worker hand-off. Service workers have no localStorage, so everything the worker
// needs when a poke arrives with the tab closed (the push read token, the unit choice, the
// watched place) is written here, to IndexedDB, which both scopes share. public/sw.js reads the
// same database with its own copy of these names (WORKER_DB / WORKER_STORE / the keys) — keep the
// two in sync; test/push-store.test.mjs writes through this module and reads through the worker.

export const WORKER_DB = "samw-web-worker";
export const WORKER_STORE = "kv";
export const WORKER_KEYS = {
  token: "push.token",
  units: "units",
  place: "push.place",
} as const;

export interface WorkerPlace { lat: number; lon: number; name: string }

function idb(): IDBFactory | null {
  try {
    return (globalThis as { indexedDB?: IDBFactory }).indexedDB ?? null;
  } catch {
    return null; // some privacy modes throw on access
  }
}

function open(): Promise<IDBDatabase | null> {
  const factory = idb();
  if (!factory) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = factory.open(WORKER_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(WORKER_STORE)) req.result.createObjectStore(WORKER_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** One request in its own transaction; resolves when the transaction commits (false on failure). */
async function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<{ ok: boolean; value: T | null }> {
  const db = await open();
  if (!db) return { ok: false, value: null };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(WORKER_STORE, mode);
      const req = op(tx.objectStore(WORKER_STORE));
      tx.oncomplete = () => { db.close(); resolve({ ok: true, value: (req.result as T | undefined) ?? null }); };
      tx.onerror = () => { db.close(); resolve({ ok: false, value: null }); };
      tx.onabort = () => { db.close(); resolve({ ok: false, value: null }); };
    } catch {
      db.close();
      resolve({ ok: false, value: null });
    }
  });
}

export async function workerPut(key: string, value: unknown): Promise<boolean> {
  return (await run("readwrite", (s) => s.put(value, key))).ok;
}

export async function workerDelete(key: string): Promise<boolean> {
  return (await run("readwrite", (s) => s.delete(key))).ok;
}

export async function workerGet<T = unknown>(key: string): Promise<T | null> {
  return (await run<T>("readonly", (s) => s.get(key) as IDBRequest<T>)).value;
}
