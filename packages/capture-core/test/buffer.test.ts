import { describe, expect, it } from 'vitest';
import { RollingBuffer } from '../src/index.js';

describe('test 1: rolling buffer keeps only the configured window and size', () => {
  it('drops events older than the time window, oldest first', () => {
    let clock = 0;
    const buf = new RollingBuffer<{ t: number; n: number }>({ windowMs: 1000, now: () => clock });
    for (let i = 0; i < 30; i++) {
      clock = i * 100;
      buf.push({ t: clock, n: i });
    }
    // now = 2900, window 1000: keep t >= 1900, which is n 19..29
    const kept = buf.items(clock);
    expect(kept.map((e) => e.n)).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
    expect(buf.dropped).toBe(19);
  });

  it('drops the oldest events when over the byte cap', () => {
    const buf = new RollingBuffer<{ t: number; s: string }>({ windowMs: 1e9, maxBytes: 1000, now: () => 0, sizeOf: () => 100 });
    for (let i = 0; i < 25; i++) buf.push({ t: i, s: `e${i}` });
    expect(buf.size).toBe(10);
    expect(buf.items()[0]!.s).toBe('e15');
    expect(buf.byteSize).toBe(1000);
  });

  it('drops the oldest events when over the item cap', () => {
    const buf = new RollingBuffer<{ t: number }>({ windowMs: 1e9, maxItems: 3, now: () => 0 });
    for (let i = 0; i < 10; i++) buf.push({ t: i });
    expect(buf.items().map((e) => e.t)).toEqual([7, 8, 9]);
  });

  it('measures size as JSON by default and returns events since a time', () => {
    const buf = new RollingBuffer<{ t: number; payload: string }>({ windowMs: 1e9, now: () => 0 });
    buf.push({ t: 1, payload: 'x'.repeat(100) });
    buf.push({ t: 2, payload: 'y' });
    expect(buf.byteSize).toBeGreaterThan(100);
    expect(buf.since(2).map((e) => e.t)).toEqual([2]);
  });

  it('keeps working after compaction with many events', () => {
    let clock = 0;
    const buf = new RollingBuffer<{ t: number }>({ windowMs: 50, now: () => clock, sizeOf: () => 1 });
    for (let i = 0; i < 10_000; i++) {
      clock = i;
      buf.push({ t: i });
    }
    const items = buf.items();
    expect(items[0]!.t).toBe(9949);
    expect(items.length).toBe(51);
  });
});
