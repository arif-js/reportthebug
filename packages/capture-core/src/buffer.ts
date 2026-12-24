/**
 * Rolling buffer: keeps only the last few minutes of events, capped by time and by size,
 * dropping the oldest first. Nothing is written anywhere until someone asks for the events.
 */
import { approxSize } from './util.js';

export interface RollingBufferOptions<T> {
  /** Keep events newer than now minus this many milliseconds. Default 5 minutes. */
  windowMs?: number;
  /** Keep at most this many bytes (approximate, measured as JSON). Default 25 MB. */
  maxBytes?: number;
  /** Keep at most this many events. Default 200,000. */
  maxItems?: number;
  /** Event time in ms. Default `item.t`. */
  timeOf?: (item: T) => number;
  /** Event size in bytes. Default JSON length. */
  sizeOf?: (item: T) => number;
  /** Clock, for tests. */
  now?: () => number;
}

interface Slot<T> {
  item: T;
  t: number;
  size: number;
}

export class RollingBuffer<T> {
  readonly windowMs: number;
  readonly maxBytes: number;
  readonly maxItems: number;
  private readonly timeOf: (item: T) => number;
  private readonly sizeOf: (item: T) => number;
  private readonly clock: () => number;
  private slots: Slot<T>[] = [];
  private head = 0;
  private bytes = 0;
  /** How many events were dropped because of the caps, since the buffer was made. */
  dropped = 0;

  constructor(opts: RollingBufferOptions<T> = {}) {
    this.windowMs = opts.windowMs ?? 5 * 60_000;
    this.maxBytes = opts.maxBytes ?? 25 * 1024 * 1024;
    this.maxItems = opts.maxItems ?? 200_000;
    this.timeOf = opts.timeOf ?? ((item: T) => (item as { t: number }).t);
    this.sizeOf = opts.sizeOf ?? approxSize;
    this.clock = opts.now ?? Date.now;
  }

  get size(): number {
    return this.slots.length - this.head;
  }

  get byteSize(): number {
    return this.bytes;
  }

  push(item: T): void {
    const slot: Slot<T> = { item, t: this.timeOf(item), size: this.sizeOf(item) };
    this.slots.push(slot);
    this.bytes += slot.size;
    this.prune();
  }

  /** Drops events that are too old or over the size caps, oldest first. */
  prune(at: number = this.clock()): void {
    const cutoff = at - this.windowMs;
    while (this.size > 0) {
      const first = this.slots[this.head]!;
      const tooOld = first.t < cutoff;
      const tooBig = this.bytes > this.maxBytes && this.size > 1;
      const tooMany = this.size > this.maxItems;
      if (!tooOld && !tooBig && !tooMany) break;
      this.bytes -= first.size;
      this.head += 1;
      this.dropped += 1;
    }
    // Compact the backing array now and then so memory is given back.
    if (this.head > 1024 && this.head > this.slots.length / 2) {
      this.slots = this.slots.slice(this.head);
      this.head = 0;
    }
  }

  /** Events currently kept, oldest first. */
  items(at?: number): T[] {
    if (at !== undefined) this.prune(at);
    return this.slots.slice(this.head).map((s) => s.item);
  }

  /** Events with time >= since, oldest first. */
  since(since: number): T[] {
    const out: T[] = [];
    for (let i = this.head; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (s.t >= since) out.push(s.item);
    }
    return out;
  }

  clear(): void {
    this.slots = [];
    this.head = 0;
    this.bytes = 0;
  }
}
