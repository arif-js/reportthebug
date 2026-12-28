/**
 * Console capture: console.* calls, uncaught errors and unhandled promise rejections.
 * Runs in the page's own world, so it sees the page's real console.
 */
import type { ConsoleEntry, ConsoleLevel } from 'reportthebug-bundle-schema';
import type { EventSink } from './events.js';
import { maskSecretsInText } from './mask.js';
import { makeId, now, truncate } from './util.js';

export interface ConsoleCaptureOptions {
  /** Longest message kept, in characters. Default 10,000. */
  maxMessageLength?: number;
  /** Identical lines within this many ms are folded into one entry with a count. Default 5,000. */
  repeatWindowMs?: number;
  /** Levels to capture. Default all. */
  levels?: ConsoleLevel[];
  /** Capture a synthetic stack trace for console.error and console.assert when no Error was passed. Default true. */
  captureErrorStacks?: boolean;
  clock?: () => number;
}

const LEVELS: ConsoleLevel[] = ['log', 'info', 'warn', 'error', 'debug'];

/** Turns any console argument into readable text without throwing. */
export function formatArg(arg: unknown, depth = 0): string {
  if (typeof arg === 'string') return arg;
  if (arg === null) return 'null';
  if (arg === undefined) return 'undefined';
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') return String(arg);
  if (typeof arg === 'symbol') return arg.toString();
  if (typeof arg === 'function') return `[Function ${arg.name || 'anonymous'}]`;
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  if (isElementLike(arg)) {
    const el = arg as { tagName: string; id?: string; className?: unknown };
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
    return `<${el.tagName.toLowerCase()}${id}${cls}>`;
  }
  if (depth > 3) return Array.isArray(arg) ? '[Array]' : '[Object]';
  try {
    const seen = new WeakSet<object>();
    return JSON.stringify(arg, (_key, value: unknown) => {
      if (typeof value === 'bigint') return `${value.toString()}n`;
      if (value instanceof Error) return `${value.name}: ${value.message}`;
      if (isElementLike(value)) return formatArg(value, depth + 1);
      if (value && typeof value === 'object') {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
      }
      if (typeof value === 'function') return `[Function ${(value as { name?: string }).name || 'anonymous'}]`;
      return value;
    }) ?? String(arg);
  } catch {
    return Object.prototype.toString.call(arg);
  }
}

function isElementLike(v: unknown): boolean {
  return !!v && typeof v === 'object' && typeof (v as { tagName?: unknown }).tagName === 'string' && typeof (v as { nodeType?: unknown }).nodeType === 'number';
}

/** Formats console arguments the way browsers do, including %s, %d, %i, %f, %o, %O and %c. */
export function formatConsoleArgs(args: unknown[]): string {
  if (args.length === 0) return '';
  const [first, ...rest] = args;
  if (typeof first === 'string' && /%[sdifoOc]/.test(first)) {
    let i = 0;
    const out = first.replace(/%([sdifoOc%])/g, (m, spec: string) => {
      if (spec === '%') return '%';
      if (i >= rest.length) return m;
      const value = rest[i++];
      switch (spec) {
        case 'c':
          return '';
        case 'd':
        case 'i':
          return String(Number.parseInt(String(value), 10));
        case 'f':
          return String(Number(value));
        default:
          return formatArg(value);
      }
    });
    return [out, ...rest.slice(i).map((a) => formatArg(a))].join(' ');
  }
  return args.map((a) => formatArg(a)).join(' ');
}

function stackOf(value: unknown): string | undefined {
  if (value instanceof Error && typeof value.stack === 'string') return value.stack;
  if (value && typeof value === 'object' && typeof (value as { stack?: unknown }).stack === 'string') {
    return (value as { stack: string }).stack;
  }
  return undefined;
}

function entryKey(e: Pick<ConsoleEntry, 'level' | 'source' | 'message' | 'stack'>): string {
  return `${e.level}\u0000${e.source}\u0000${e.message}\u0000${e.stack ?? ''}`;
}

/**
 * Folds repeated lines. Used at capture time (so a loop that logs a million times does not
 * flood the buffer) and again when a bundle is built (to merge folds across chunks).
 */
export function groupConsole(
  entries: ConsoleEntry[],
  opts: { maxEntries?: number } = {},
): { entries: ConsoleEntry[]; dropped: number } {
  const out: ConsoleEntry[] = [];
  let lastKey = '';
  for (const e of [...entries].sort((a, b) => a.t - b.t)) {
    const key = entryKey(e);
    const prev = out[out.length - 1];
    if (prev && key === lastKey) {
      prev.count += e.count;
      prev.lastT = Math.max(prev.lastT ?? prev.t, e.lastT ?? e.t);
      continue;
    }
    out.push({ ...e });
    lastKey = key;
  }
  const max = opts.maxEntries ?? 2000;
  if (out.length <= max) return { entries: out, dropped: 0 };
  // Over the cap: keep every error, then the newest of the rest.
  const errors = out.filter((e) => e.level === 'error');
  const others = out.filter((e) => e.level !== 'error');
  const room = Math.max(0, max - errors.length);
  const keep = new Set<ConsoleEntry>([...errors.slice(-max), ...others.slice(others.length - room)]);
  const kept = out.filter((e) => keep.has(e));
  return { entries: kept, dropped: out.length - kept.length };
}

type ConsoleMethod = (...args: unknown[]) => void;

/** Captures a caller stack trace with internal wrapper frames removed. */
export function captureSyntheticStack(label: string): string | undefined {
  const raw = new Error(label).stack;
  if (!raw) return undefined;
  const lines = raw.split('\n');
  const first = lines[0] ?? '';
  const hasHeader = first.length > 0 && !/^\s*at\s/.test(first) && !first.includes('@');
  const header = hasHeader ? first : undefined;
  const frames = hasHeader ? lines.slice(1) : lines;
  let start = 0;
  while (start < frames.length && /captureSyntheticStack|patchedConsole/.test(frames[start]!)) start++;
  const kept = frames.slice(start).filter((l) => l.trim().length > 0);
  if (!kept.length) return undefined;
  return header ? [header, ...kept].join('\n') : kept.join('\n');
}

/**
 * Patches console methods and listens for uncaught errors. Returns a function that undoes it.
 * Original console methods still run, so the page's DevTools output is unchanged.
 */
export function installConsoleCapture(win: Window & typeof globalThis, emit: EventSink, opts: ConsoleCaptureOptions = {}): () => void {
  const maxLen = opts.maxMessageLength ?? 10_000;
  const repeatWindow = opts.repeatWindowMs ?? 5000;
  const levels = new Set(opts.levels ?? LEVELS);
  const captureErrorStacks = opts.captureErrorStacks ?? true;
  const clock = opts.clock ?? (() => now(win.performance));
  const consoleObj = win.console as unknown as Record<string, ConsoleMethod>;
  const originals = new Map<string, ConsoleMethod>();

  let last: { key: string; entry: ConsoleEntry; repeats: number; firstRepeatT: number; lastT: number } | undefined;
  let repeatTimer: ReturnType<typeof setTimeout> | undefined;

  const flushRepeats = () => {
    if (repeatTimer) {
      clearTimeout(repeatTimer);
      repeatTimer = undefined;
    }
    if (last && last.repeats > 0) {
      const entry: ConsoleEntry = { ...last.entry, id: makeId('c'), t: last.firstRepeatT, count: last.repeats, lastT: last.lastT };
      emit({ kind: 'console', t: entry.t, data: entry });
      last.repeats = 0;
    }
  };

  const record = (partial: Omit<ConsoleEntry, 'id' | 't' | 'count'>) => {
    if (!levels.has(partial.level)) return;
    const t = clock();
    const message = maskSecretsInText(truncate(partial.message, maxLen).text);
    const stack = partial.stack ? maskSecretsInText(truncate(partial.stack, maxLen).text) : undefined;
    const entry: ConsoleEntry = { ...partial, message, ...(stack ? { stack } : {}), id: makeId('c'), t, count: 1 };
    const key = entryKey(entry);
    if (last && last.key === key && t - last.lastT <= repeatWindow) {
      if (last.repeats === 0) last.firstRepeatT = t;
      last.repeats += 1;
      last.lastT = t;
      if (!repeatTimer) repeatTimer = setTimeout(flushRepeats, 1000);
      return;
    }
    flushRepeats();
    last = { key, entry, repeats: 0, firstRepeatT: t, lastT: t };
    emit({ kind: 'console', t, data: entry });
  };

  let inAssert = false;
  for (const level of [...LEVELS, 'trace', 'assert'] as const) {
    const original = consoleObj[level];
    if (typeof original !== 'function') continue;
    originals.set(level, original);
    const patched: ConsoleMethod = function patchedConsole(this: unknown, ...args: unknown[]) {
      if (inAssert) return original.apply(this, args);
      try {
        if (level === 'assert') {
          if (!args[0]) {
            const message = `Assertion failed: ${formatConsoleArgs(args.slice(1))}`;
            const stack = captureErrorStacks ? captureSyntheticStack(message) : undefined;
            record({ level: 'error', source: 'console', message, ...(stack ? { stack } : {}) });
            inAssert = true;
            try {
              return original.apply(this, args);
            } finally {
              inAssert = false;
            }
          }
        } else if (level === 'trace') {
          record({ level: 'debug', source: 'console', message: formatConsoleArgs(args), stack: new Error('trace').stack });
        } else {
          const errorArg = args.find((a) => a instanceof Error);
          const message = formatConsoleArgs(args);
          const existingStack = errorArg ? stackOf(errorArg) : undefined;
          const stack = existingStack ?? (level === 'error' && captureErrorStacks ? captureSyntheticStack(message) : undefined);
          record({ level, source: 'console', message, ...(stack ? { stack } : {}) });
        }
      } catch {
        // Capture must never break the page.
      }
      return original.apply(this, args);
    };
    consoleObj[level] = patched;
  }

  const onError = (event: Event) => {
    try {
      if (typeof (event as ErrorEvent).message === 'string' && 'error' in event) {
        const e = event as ErrorEvent;
        const err: unknown = e.error;
        const message = err instanceof Error ? `Uncaught ${err.name}: ${err.message}` : `Uncaught ${e.message}`;
        record({
          level: 'error',
          source: 'error',
          message,
          ...(stackOf(err) ? { stack: stackOf(err) } : {}),
          ...(e.filename ? { file: e.filename } : {}),
          ...(e.lineno ? { line: e.lineno } : {}),
          ...(e.colno ? { column: e.colno } : {}),
        });
        return;
      }
      // A resource (script, image, stylesheet) failed to load.
      const target = event.target as { tagName?: string; src?: string; href?: string } | null;
      if (target && typeof target.tagName === 'string') {
        const url = target.src || target.href || '';
        record({ level: 'error', source: 'error', message: `Failed to load ${target.tagName.toLowerCase()} ${url}`.trim(), ...(url ? { file: url } : {}) });
      }
    } catch {
      // ignore
    }
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    try {
      const reason: unknown = event.reason;
      const message = reason instanceof Error ? `Unhandled rejection: ${reason.name}: ${reason.message}` : `Unhandled rejection: ${formatArg(reason)}`;
      record({ level: 'error', source: 'unhandledrejection', message, ...(stackOf(reason) ? { stack: stackOf(reason) } : {}) });
    } catch {
      // ignore
    }
  };

  win.addEventListener('error', onError, true);
  win.addEventListener('unhandledrejection', onRejection);

  return () => {
    flushRepeats();
    for (const [level, original] of originals) consoleObj[level] = original;
    win.removeEventListener('error', onError, true);
    win.removeEventListener('unhandledrejection', onRejection);
  };
}
