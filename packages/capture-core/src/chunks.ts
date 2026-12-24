/**
 * Chunked persistence for the rolling buffer.
 *
 * In page memory dies on reload, and a browser can stop an idle extension worker at any time,
 * so the buffer writes small chunks to IndexedDB as it goes. A report made after a reload
 * still holds what happened before it.
 */
import { RollingBuffer, type RollingBufferOptions } from './buffer.js';
import type { CapturedEvent } from './events.js';

export interface Chunk {
  /** Groups chunks that belong to one capture session, for example one browser tab. */
  sessionKey: string;
  /** First and last event time in the chunk. */
  t0: number;
  t1: number;
  events: CapturedEvent[];
}

export interface ChunkStore {
  put(chunk: Chunk): Promise<void>;
  /** Chunks of a session whose last event is at or after `since`, oldest first. */
  list(sessionKey: string, since?: number): Promise<Chunk[]>;
  /** Deletes chunks of a session whose last event is before `before`. */
  prune(sessionKey: string, before: number): Promise<void>;
  clear(sessionKey: string): Promise<void>;
  /** Session keys that have chunks. */
  sessions(): Promise<string[]>;
}

export class MemoryChunkStore implements ChunkStore {
  private chunks: Chunk[] = [];
  async put(chunk: Chunk): Promise<void> {
    this.chunks.push(structuredCloneSafe(chunk));
  }
  async list(sessionKey: string, since = -Infinity): Promise<Chunk[]> {
    return this.chunks.filter((c) => c.sessionKey === sessionKey && c.t1 >= since).sort((a, b) => a.t0 - b.t0);
  }
  async prune(sessionKey: string, before: number): Promise<void> {
    this.chunks = this.chunks.filter((c) => c.sessionKey !== sessionKey || c.t1 >= before);
  }
  async clear(sessionKey: string): Promise<void> {
    this.chunks = this.chunks.filter((c) => c.sessionKey !== sessionKey);
  }
  async sessions(): Promise<string[]> {
    return Array.from(new Set(this.chunks.map((c) => c.sessionKey)));
  }
}

function structuredCloneSafe<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

const STORE = 'chunks';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/** IndexedDB backed store. Pass `indexedDB` from the extension's own origin, never the page's. */
export class IdbChunkStore implements ChunkStore {
  private dbPromise: Promise<IDBDatabase> | undefined;

  constructor(
    private readonly dbName = 'reportthebug-buffer',
    private readonly factory: IDBFactory = globalThis.indexedDB,
  ) {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const open = this.factory.open(this.dbName, 1);
        open.onupgradeneeded = () => {
          const db = open.result;
          const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          store.createIndex('session', 'sessionKey', { unique: false });
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('Could not open IndexedDB'));
      });
    }
    return this.dbPromise;
  }

  async put(chunk: Chunk): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).add({ ...chunk });
    await txDone(tx);
  }

  async list(sessionKey: string, since = -Infinity): Promise<Chunk[]> {
    const db = await this.db();
    const tx = db.transaction(STORE, 'readonly');
    const rows = (await req(tx.objectStore(STORE).index('session').getAll(IDBKeyRange.only(sessionKey)))) as Array<Chunk & { id: number }>;
    return rows
      .filter((c) => c.t1 >= since)
      .sort((a, b) => a.t0 - b.t0 || a.id - b.id)
      .map(({ sessionKey: s, t0, t1, events }) => ({ sessionKey: s, t0, t1, events }));
  }

  async prune(sessionKey: string, before: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE, 'readwrite');
    const index = tx.objectStore(STORE).index('session');
    await new Promise<void>((resolve, reject) => {
      const cursorReq = index.openCursor(IDBKeyRange.only(sessionKey));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return resolve();
        const value = cursor.value as Chunk;
        if (value.t1 < before) cursor.delete();
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error ?? new Error('IndexedDB cursor failed'));
    });
    await txDone(tx);
  }

  async clear(sessionKey: string): Promise<void> {
    await this.prune(sessionKey, Infinity);
  }

  async sessions(): Promise<string[]> {
    const db = await this.db();
    const tx = db.transaction(STORE, 'readonly');
    const all = (await req(tx.objectStore(STORE).getAll())) as Chunk[];
    return Array.from(new Set(all.map((c) => c.sessionKey)));
  }

  close(): void {
    void this.dbPromise?.then((db) => db.close());
    this.dbPromise = undefined;
  }
}

export interface ChunkedBufferOptions extends RollingBufferOptions<CapturedEvent> {
  sessionKey: string;
  store: ChunkStore;
  /** Write a chunk at least this often while events arrive. Default 2 seconds. */
  flushEveryMs?: number;
  /** Or as soon as this many events are waiting. Default 500. */
  flushEveryEvents?: number;
}

/**
 * A rolling buffer that also writes chunks to a store, so its events survive a reload or a
 * stopped worker. Use `collectEvents` on the store to read everything back.
 */
export class ChunkedBuffer {
  readonly memory: RollingBuffer<CapturedEvent>;
  private pending: CapturedEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> = Promise.resolve();
  private readonly flushEveryMs: number;
  private readonly flushEveryEvents: number;
  private readonly clock: () => number;

  constructor(private readonly opts: ChunkedBufferOptions) {
    this.memory = new RollingBuffer<CapturedEvent>(opts);
    this.flushEveryMs = opts.flushEveryMs ?? 2000;
    this.flushEveryEvents = opts.flushEveryEvents ?? 500;
    this.clock = opts.now ?? Date.now;
  }

  get sessionKey(): string {
    return this.opts.sessionKey;
  }

  push(event: CapturedEvent): void {
    this.memory.push(event);
    this.pending.push(event);
    if (this.pending.length >= this.flushEveryEvents) {
      void this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush();
      }, this.flushEveryMs);
    }
  }

  /** Writes waiting events as one chunk and drops chunks older than the window. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const events = this.pending;
    this.pending = [];
    this.flushing = this.flushing.then(async () => {
      if (events.length > 0) {
        const times = events.map((e) => e.t);
        await this.opts.store.put({
          sessionKey: this.opts.sessionKey,
          t0: Math.min(...times),
          t1: Math.max(...times),
          events,
        });
      }
      await this.opts.store.prune(this.opts.sessionKey, this.clock() - this.memory.windowMs);
    });
    return this.flushing;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** Reads every event of a session newer than `since`, oldest first, across reloads. */
export async function collectEvents(store: ChunkStore, sessionKey: string, since = -Infinity): Promise<CapturedEvent[]> {
  const chunks = await store.list(sessionKey, since);
  const events: CapturedEvent[] = [];
  for (const chunk of chunks) for (const e of chunk.events) if (e.t >= since) events.push(e);
  return events.sort((a, b) => a.t - b.t);
}
