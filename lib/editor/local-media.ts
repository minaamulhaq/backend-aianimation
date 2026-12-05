const DB_NAME = "ai-vid-editor-media";
const DB_VERSION = 1;
const FILES = "files";
const ENTRIES = "entries";
const MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024;

type Entry = { key: string; size: number; usedAt: number };

let database: Promise<IDBDatabase> | null = null;
const pending = new Map<string, Promise<Blob | null>>();

function openDatabase() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB is unavailable."));
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILES);
      request.result.createObjectStore(ENTRIES, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new DOMException("The storage transaction was aborted.", "AbortError"));
  });
}

export function editorMediaKey(userId: string, projectId: string, assetId: string) {
  return `${userId}:${projectId}:${assetId}`;
}

export async function readEditorMedia(key: string): Promise<Blob | null> {
  const db = await openDatabase();
  const tx = db.transaction([FILES, ENTRIES], "readwrite");
  const done = transactionComplete(tx);
  const blob = requestResult<Blob | undefined>(tx.objectStore(FILES).get(key));
  const entries = tx.objectStore(ENTRIES);
  const metadata = entries.get(key);
  metadata.onsuccess = () => {
    const entry = metadata.result as Entry | undefined;
    if (entry) entries.put({ ...entry, usedAt: Date.now() } satisfies Entry);
  };
  const [value] = await Promise.all([blob, done]);
  return value ?? null;
}

export async function saveEditorMedia(key: string, blob: Blob, keepKey?: string) {
  if (blob.size > MAX_CACHE_BYTES) return;
  const db = await openDatabase();
  const read = db.transaction(ENTRIES, "readonly");
  const readDone = transactionComplete(read);
  const entries = await requestResult<Entry[]>(read.objectStore(ENTRIES).getAll());
  await readDone;

  let totalBytes = entries.reduce((total, entry) => total + entry.size, 0);
  const toEvict: string[] = [];
  for (const entry of [...entries].sort((a, b) => a.usedAt - b.usedAt)) {
    if (totalBytes - (entry.key === key ? entry.size : 0) + blob.size <= MAX_CACHE_BYTES) break;
    if (entry.key === key || entry.key === keepKey) continue;
    toEvict.push(entry.key);
    totalBytes -= entry.size;
  }
  if (totalBytes - (entries.find((entry) => entry.key === key)?.size ?? 0) + blob.size > MAX_CACHE_BYTES) return;

  const write = db.transaction([FILES, ENTRIES], "readwrite");
  const done = transactionComplete(write);
  for (const evictedKey of toEvict) {
    write.objectStore(FILES).delete(evictedKey);
    write.objectStore(ENTRIES).delete(evictedKey);
  }
  write.objectStore(FILES).put(blob, key);
  write.objectStore(ENTRIES).put({ key, size: blob.size, usedAt: Date.now() } satisfies Entry);
  await done;
}

export async function deleteEditorMedia(key: string) {
  const db = await openDatabase();
  const tx = db.transaction([FILES, ENTRIES], "readwrite");
  const done = transactionComplete(tx);
  tx.objectStore(FILES).delete(key);
  tx.objectStore(ENTRIES).delete(key);
  await done;
}

export async function deleteEditorProjectMedia(userId: string, projectId: string) {
  const prefix = `${userId}:${projectId}:`;
  for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key);
  const db = await openDatabase();
  const read = db.transaction(ENTRIES, "readonly");
  const readDone = transactionComplete(read);
  const entries = await requestResult<Entry[]>(read.objectStore(ENTRIES).getAll());
  await readDone;
  const keys = entries.filter((entry) => entry.key.startsWith(prefix)).map((entry) => entry.key);
  if (!keys.length) return;
  const tx = db.transaction([FILES, ENTRIES], "readwrite");
  const done = transactionComplete(tx);
  for (const key of keys) {
    tx.objectStore(FILES).delete(key);
    tx.objectStore(ENTRIES).delete(key);
  }
  await done;
}

/** Returns a cached copy or fetches it once, leaving playback able to fall back to the signed URL. */
export function getOrCacheEditorMedia(key: string, signedUrl: string, keepKey?: string) {
  const running = pending.get(key);
  if (running) return running;

  const request = (async () => {
    try {
      const cached = await readEditorMedia(key);
      if (cached) return cached;
      const response = await fetch(signedUrl);
      if (!response.ok) throw new Error(`Media download failed (${response.status}).`);
      const blob = await response.blob();
      await saveEditorMedia(key, blob, keepKey).catch(() => undefined);
      return blob;
    } catch {
      return null;
    }
  })().finally(() => pending.delete(key));

  pending.set(key, request);
  return request;
}
