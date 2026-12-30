/**
 * IndexedDB for what a call leaves in the browser: its upload queue, the pieces
 * being recorded, and which call this device is on.
 *
 * What is put here is on the disk at once. What is put in localStorage is there
 * some seconds later (five in Chromium, more when a page writes a lot), and a
 * browser that is killed in between never wrote it.
 */
const STORE = "items";

export function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function run<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** A database that is opened when first used, and that is empty wherever the
 *  browser keeps nothing. */
export function quietDb(name: string) {
  let db: Promise<IDBDatabase | null> | null = null;
  const handle = () => (db ??= typeof indexedDB === "undefined"
    ? Promise.resolve(null)
    : openDb(name).catch(() => {
      /* @silent:storage — IndexedDB refused (private window): nothing is kept. */
      return null;
    }));
  return async <T,>(fn: (d: IDBDatabase) => Promise<T>, none: T): Promise<T> => {
    const d = await handle();
    if (!d) return none;
    try {
      return await fn(d);
    } catch {
      /* @silent:storage — the disk is full or was taken away: nothing is kept. */
      return none;
    }
  };
}

/** How long a call waits for the disk. */
const DISK_WAIT_MS = 1_000;

/** What the disk says, or `none`: iPhones have been known to leave IndexedDB
 *  hanging when an app has just started, and a call does not wait for that. */
export const inTime = <T,>(asked: Promise<T>, none: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(none), DISK_WAIT_MS); });
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
};

/** One thing, kept under one name. */
export function diskNote<T>(name: string): { read: () => Promise<T | null>; write: (what: T) => Promise<void> } {
  const db = quietDb(name);
  return {
    read: () => db(async (d) => ((await run(d, "readonly", (s) => s.get(name))) as { what: T } | undefined)?.what ?? null, null),
    write: (what) => db(async (d) => void (await run(d, "readwrite", (s) => s.put({ id: name, what }))), undefined),
  };
}
