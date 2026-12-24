/** Small helpers shared by every capturer. */

let counter = 0;

/** Short unique id: time based prefix plus a counter, so ids sort roughly by creation. */
export function makeId(prefix = ''): string {
  counter = (counter + 1) % 1_000_000;
  const rand = Math.floor(Math.random() * 0xffffff).toString(36);
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

/**
 * Wall clock time in milliseconds, built from performance.timeOrigin + performance.now(),
 * so every event on one page shares one monotonic clock (video, replay, logs, requests).
 */
export function now(perf: Pick<Performance, 'now' | 'timeOrigin'> | undefined = globalThis.performance): number {
  if (perf && typeof perf.timeOrigin === 'number' && typeof perf.now === 'function') {
    return Math.round((perf.timeOrigin + perf.now()) * 10) / 10;
  }
  return Date.now();
}

/** Rough size of a value in bytes when written as JSON. Used for buffer and body caps. */
export function approxSize(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : json.length;
  } catch {
    return 0;
  }
}

/** Truncates a string to max characters and says so. */
export function truncate(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}

/** Byte length of a UTF-8 string. */
export function byteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
  return text.length;
}
