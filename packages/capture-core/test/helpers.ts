import type { CapturedEvent, Environment } from '../src/index.js';

export const ENV: Environment = {
  url: 'http://localhost:4173/shop',
  title: 'Shop',
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  browser: { name: 'Chrome', version: '141.0.0.0' },
  os: { name: 'Linux', version: '' },
  screen: { width: 1920, height: 1080, pixelRatio: 1 },
  viewport: { width: 1280, height: 720 },
  language: 'en-US',
  timezone: 'UTC',
};

export const GENERATOR = { name: 'test', version: '0.0.0' };

export function step(t: number, id: string, text = 'Save'): CapturedEvent {
  return {
    kind: 'step',
    t,
    data: { id, t, type: 'click', url: 'http://localhost:4173/shop', target: { tag: 'button', locators: [{ kind: 'role', value: 'button', name: text, matches: 1 }], text } },
  };
}

export function log(t: number, message: string, level: 'log' | 'error' | 'warn' = 'log'): CapturedEvent {
  return { kind: 'console', t, data: { id: `c${t}${message.length}`, t, level, source: 'console', message, count: 1 } };
}

export function request(t: number, id: string, url: string, status = 200, extra: Record<string, unknown> = {}): CapturedEvent {
  return {
    kind: 'network',
    t,
    data: { id, t, endT: t + 20, durationMs: 20, type: 'fetch', method: 'GET', url, status, requestHeaders: {}, responseHeaders: {}, ...extra },
  };
}
