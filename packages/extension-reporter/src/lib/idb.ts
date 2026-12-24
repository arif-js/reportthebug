/** Drafts and videos waiting for the user to choose where a report goes. Extension origin only. */
import type { Bundle } from 'reportthebug-capture-core';

export interface Draft {
  id: string;
  createdAt: number;
  tabId?: number;
  bundle: Bundle;
  /** id in the videos store, when a video was recorded. */
  videoId?: string;
}

export interface VideoRecord {
  id: string;
  mimeType: string;
  bytes: Uint8Array;
  startedAt: number;
  endedAt: number;
}

const DB = 'reportthebug-drafts';
let dbPromise: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('drafts', { keyPath: 'id' });
        open.result.createObjectStore('videos', { keyPath: 'id' });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error('Could not open storage'));
    });
  }
  return dbPromise;
}

async function run<T>(store: 'drafts' | 'videos', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error ?? new Error('Storage failed'));
  });
}

export const drafts = {
  put: (d: Draft) => run('drafts', 'readwrite', (s) => s.put(d)).then(() => undefined),
  get: (id: string) => run<Draft | undefined>('drafts', 'readonly', (s) => s.get(id) as IDBRequest<Draft | undefined>),
  delete: (id: string) => run('drafts', 'readwrite', (s) => s.delete(id)).then(() => undefined),
  all: () => run<Draft[]>('drafts', 'readonly', (s) => s.getAll() as IDBRequest<Draft[]>),
};

export const videos = {
  put: (v: VideoRecord) => run('videos', 'readwrite', (s) => s.put(v)).then(() => undefined),
  get: (id: string) => run<VideoRecord | undefined>('videos', 'readonly', (s) => s.get(id) as IDBRequest<VideoRecord | undefined>),
  delete: (id: string) => run('videos', 'readwrite', (s) => s.delete(id)).then(() => undefined),
  /** Ids only: videos are large, so they are not read just to list them. */
  ids: () => run('videos', 'readonly', (s) => s.getAllKeys()).then((keys) => keys.map(String)),
};

/** Drops drafts older than a day, and videos older than a day that belong to no draft. */
export async function pruneDrafts(maxAgeMs = 24 * 60 * 60 * 1000): Promise<void> {
  const cutoff = Date.now() - maxAgeMs;
  const used = new Set<string>();
  for (const d of await drafts.all()) {
    if (d.createdAt < cutoff) {
      await drafts.delete(d.id);
      if (d.videoId) await videos.delete(d.videoId);
    } else if (d.videoId) used.add(d.videoId);
  }
  for (const id of await videos.ids()) {
    if (used.has(id)) continue;
    const video = await videos.get(id);
    if (video && video.endedAt < cutoff) await videos.delete(id);
  }
}
