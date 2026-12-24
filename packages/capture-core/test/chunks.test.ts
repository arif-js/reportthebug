import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ChunkedBuffer, IdbChunkStore, MemoryChunkStore, collectEvents, type CapturedEvent } from '../src/index.js';

function consoleEvent(t: number, message: string): CapturedEvent {
  return { kind: 'console', t, data: { id: `c${t}`, t, level: 'log', source: 'console', message, count: 1 } };
}

describe('test 2: buffer survives a simulated page reload through IndexedDB chunks', () => {
  it('reads back events written before a reload', async () => {
    let clock = 10_000;
    const store = new IdbChunkStore(`test-${Math.random()}`);
    const before = new ChunkedBuffer({ sessionKey: 'tab-1', store, windowMs: 60_000, now: () => clock, flushEveryMs: 10_000 });
    before.push(consoleEvent(10_000, 'before reload 1'));
    clock = 11_000;
    before.push(consoleEvent(11_000, 'before reload 2'));
    await before.flush();
    before.dispose();
    // The page reloads: in page memory is gone, a new buffer starts with the same session key.
    clock = 12_000;
    const after = new ChunkedBuffer({ sessionKey: 'tab-1', store, windowMs: 60_000, now: () => clock, flushEveryMs: 10_000 });
    expect(after.memory.size).toBe(0);
    after.push(consoleEvent(12_000, 'after reload'));
    await after.flush();
    const events = await collectEvents(store, 'tab-1', clock - 60_000);
    expect(events.map((e) => (e.kind === 'console' ? e.data.message : ''))).toEqual(['before reload 1', 'before reload 2', 'after reload']);
    store.close();
  });

  it('prunes chunks that fall out of the window and keeps sessions apart', async () => {
    let clock = 0;
    const store = new IdbChunkStore(`test-${Math.random()}`);
    const a = new ChunkedBuffer({ sessionKey: 'a', store, windowMs: 1000, now: () => clock });
    const b = new ChunkedBuffer({ sessionKey: 'b', store, windowMs: 1000, now: () => clock });
    a.push(consoleEvent(0, 'old'));
    await a.flush();
    b.push(consoleEvent(0, 'other tab'));
    await b.flush();
    clock = 5000;
    a.push(consoleEvent(5000, 'new'));
    await a.flush();
    const events = await collectEvents(store, 'a');
    expect(events.map((e) => (e.kind === 'console' ? e.data.message : ''))).toEqual(['new']);
    expect((await store.sessions()).sort()).toEqual(['a', 'b']);
    await store.clear('b');
    expect(await store.sessions()).toEqual(['a']);
    store.close();
  });

  it('flushes on its own after the flush interval or event count', async () => {
    const store = new MemoryChunkStore();
    const buf = new ChunkedBuffer({ sessionKey: 's', store, windowMs: 1e9, flushEveryMs: 20, flushEveryEvents: 3 });
    buf.push(consoleEvent(Date.now(), 'a'));
    buf.push(consoleEvent(Date.now(), 'b'));
    buf.push(consoleEvent(Date.now(), 'c'));
    await new Promise((r) => setTimeout(r, 5));
    expect((await collectEvents(store, 's')).length).toBe(3);
    buf.push(consoleEvent(Date.now(), 'd'));
    await new Promise((r) => setTimeout(r, 60));
    expect((await collectEvents(store, 's')).length).toBe(4);
    buf.dispose();
  });
});
