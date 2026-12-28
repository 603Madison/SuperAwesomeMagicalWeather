// A minimal in-memory IndexedDB: just the surface lib/workerstore.ts and public/sw.js use
// (open + upgrade, one object store, get/put/delete in a transaction, async callbacks).
// Values are structured-cloned on the way in and out, like the real thing.

export function fakeIndexedDB() {
  const dbs = new Map(); // db name → Map(store name → Map(key → value))
  const later = (fn) => setTimeout(fn, 0);
  const factory = {
    open(name) {
      const req = {};
      later(() => {
        let stores = dbs.get(name);
        const fresh = !stores;
        if (fresh) { stores = new Map(); dbs.set(name, stores); }
        req.result = {
          objectStoreNames: { contains: (n) => stores.has(n) },
          createObjectStore: (n) => { stores.set(n, new Map()); },
          close() {},
          transaction(storeName) {
            if (!stores.has(storeName)) throw new Error("NotFoundError");
            const data = stores.get(storeName);
            const tx = {};
            let pending = 0;
            const request = (fn) => {
              const r = {};
              pending++;
              later(() => {
                r.result = fn();
                r.onsuccess?.();
                if (--pending === 0) later(() => tx.oncomplete?.());
              });
              return r;
            };
            tx.objectStore = () => ({
              get: (k) => request(() => (data.has(k) ? structuredClone(data.get(k)) : undefined)),
              put: (v, k) => request(() => { data.set(k, structuredClone(v)); return k; }),
              delete: (k) => request(() => { data.delete(k); }),
            });
            return tx;
          },
        };
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    /** Test helper: write straight into a store, creating it as needed. */
    seed(name, storeName, entries) {
      if (!dbs.has(name)) dbs.set(name, new Map());
      const stores = dbs.get(name);
      if (!stores.has(storeName)) stores.set(storeName, new Map());
      for (const [k, v] of Object.entries(entries)) stores.get(storeName).set(k, v);
    },
    peek(name, storeName, key) {
      return dbs.get(name)?.get(storeName)?.get(key);
    },
  };
  return factory;
}
