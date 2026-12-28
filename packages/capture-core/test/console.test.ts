// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { formatConsoleArgs, groupConsole, installConsoleCapture, type CapturedEvent, type ConsoleEntry } from '../src/index.js';

function entry(i: number, message = 'tick'): ConsoleEntry {
  return { id: `c${i}`, t: 1000 + i, level: 'log', source: 'console', message, count: 1 };
}

describe('test 4: console grouping', () => {
  it('turns 1,000 repeated lines into one entry with a count', () => {
    const entries = Array.from({ length: 1000 }, (_, i) => entry(i));
    const { entries: grouped } = groupConsole(entries);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.count).toBe(1000);
    expect(grouped[0]!.t).toBe(1000);
    expect(grouped[0]!.lastT).toBe(1999);
  });

  it('only groups consecutive identical lines', () => {
    const { entries } = groupConsole([entry(0, 'a'), entry(1, 'a'), entry(2, 'b'), entry(3, 'a')]);
    expect(entries.map((e) => `${e.message}x${e.count}`)).toEqual(['ax2', 'bx1', 'ax1']);
  });

  it('caps the log but keeps every error', () => {
    const entries: ConsoleEntry[] = Array.from({ length: 50 }, (_, i) => ({ ...entry(i, `line ${i}`), level: i === 3 ? 'error' : 'log' }));
    const { entries: kept, dropped } = groupConsole(entries, { maxEntries: 10 });
    expect(kept).toHaveLength(10);
    expect(dropped).toBe(40);
    expect(kept.some((e) => e.message === 'line 3')).toBe(true);
    expect(kept[kept.length - 1]!.message).toBe('line 49');
  });

  it('folds a logging loop at capture time and keeps the total count', async () => {
    const events: CapturedEvent[] = [];
    const win = window as unknown as Window & typeof globalThis;
    const quiet = console.log;
    const stop = installConsoleCapture(win, (e) => events.push(e));
    for (let i = 0; i < 1000; i++) console.log('render loop');
    console.warn('different');
    stop();
    expect(console.log).toBe(quiet);
    const entries = events.flatMap((e) => (e.kind === 'console' ? [e.data] : []));
    expect(entries.length).toBeLessThanOrEqual(3);
    const { entries: grouped } = groupConsole(entries);
    expect(grouped[0]).toMatchObject({ message: 'render loop', count: 1000 });
    expect(grouped[1]).toMatchObject({ message: 'different', level: 'warn' });
  });

  it('captures uncaught errors and unhandled rejections with stacks', () => {
    const events: CapturedEvent[] = [];
    const win = window as unknown as Window & typeof globalThis;
    const stop = installConsoleCapture(win, (e) => events.push(e));
    const err = new TypeError("Cannot read properties of undefined (reading 'price')");
    win.dispatchEvent(new ErrorEvent('error', { error: err, message: err.message, filename: 'http://localhost/app.js', lineno: 10, colno: 5 }));
    const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
    Object.defineProperty(rejection, 'reason', { value: new Error('boom') });
    win.dispatchEvent(rejection);
    stop();
    const entries = events.flatMap((e) => (e.kind === 'console' ? [e.data] : []));
    expect(entries[0]).toMatchObject({ level: 'error', source: 'error', message: "Uncaught TypeError: Cannot read properties of undefined (reading 'price')", file: 'http://localhost/app.js', line: 10, column: 5 });
    expect(entries[0]!.stack).toContain('TypeError');
    expect(entries[1]).toMatchObject({ source: 'unhandledrejection', message: 'Unhandled rejection: Error: boom' });
  });

  it('formats console arguments like browsers do', () => {
    expect(formatConsoleArgs(['%s has %d items', 'cart', 3])).toBe('cart has 3 items');
    expect(formatConsoleArgs(['obj', { a: 1 }])).toBe('obj {"a":1}');
    const circular: Record<string, unknown> = { name: 'x' };
    circular.self = circular;
    expect(formatConsoleArgs([circular])).toBe('{"name":"x","self":"[Circular]"}');
    expect(formatConsoleArgs(['%cstyled', 'color: red'])).toBe('styled');
  });

  it('captures synthetic stacks for console.error and console.assert without wrapper frames', () => {
    const events: CapturedEvent[] = [];
    const win = window as unknown as Window & typeof globalThis;
    const stop = installConsoleCapture(win, (e) => events.push(e));
    console.error('string error');
    console.assert(false, 'bad state');
    console.error('wrapped', new Error('real boom'));
    stop();

    const entries = events.flatMap((e) => (e.kind === 'console' ? [e.data] : []));
    expect(entries).toHaveLength(3);
    expect(entries[0]!.stack).toBeTruthy();
    expect(entries[0]!.stack).toContain('console.test.ts');
    expect(entries[0]!.stack).not.toContain('captureSyntheticStack');
    expect(entries[0]!.stack).not.toContain('patchedConsole');

    expect(entries[1]!.message).toBe('Assertion failed: bad state');
    expect(entries[1]!.stack).toBeTruthy();
    expect(entries[1]!.stack).not.toContain('captureSyntheticStack');
    expect(entries[1]!.stack).not.toContain('patchedConsole');

    expect(entries[2]!.stack).toContain('real boom');
  });

  it('still folds repeated console.error calls in a loop', () => {
    const events: CapturedEvent[] = [];
    const win = window as unknown as Window & typeof globalThis;
    const stop = installConsoleCapture(win, (e) => events.push(e));
    const trigger = () => console.error('loop error');
    for (let i = 0; i < 10; i++) trigger();
    stop();

    const entries = events.flatMap((e) => (e.kind === 'console' ? [e.data] : []));
    const { entries: grouped } = groupConsole(entries);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({ level: 'error', message: 'loop error', count: 10 });
  });
});
