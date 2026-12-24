import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { assembleBundle, DOM_EVENT, encodeBundleInline, encodeBundleZip, type Bundle, type CapturedEvent } from 'reportthebug-capture-core';
import { EMBED_ID, EMBED_TYPE } from '@reportthebug/report-tools';

export const T = 1_766_534_400_000;

/** A 1x1 PNG. */
export const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** A different 1x1 PNG, so tests can tell the screenshots apart. */
export const PNG2_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const ENV = {
  url: 'http://localhost:4173/cart?session=abc',
  title: 'Cart',
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  browser: { name: 'Chrome', version: '141.0.0.0' },
  os: { name: 'Linux', version: '' },
  screen: { width: 1920, height: 1080, pixelRatio: 1 },
  viewport: { width: 1280, height: 720 },
  language: 'en-US',
  timezone: 'UTC',
};

export interface ReportOptions {
  /** Column of the throwing expression inside app.min.js, line 1. */
  column?: number;
  screenshots?: boolean;
  createdAt?: string;
  title?: string;
  /** Adds this many extra console errors, to test caps. */
  extraErrors?: number;
}

/** The user types a coupon, clicks Apply, the API answers 500 and the page throws. */
export function couponReport(opts: ReportOptions = {}): Bundle {
  const column = opts.column ?? 2345;
  const events: CapturedEvent[] = [
    { kind: 'dom', t: T, data: { type: DOM_EVENT.Meta, timestamp: T, data: { href: 'http://localhost:4173/cart', width: 1280, height: 720 } } },
    { kind: 'dom', t: T + 1, data: { type: DOM_EVENT.FullSnapshot, timestamp: T + 1, data: { node: { type: 0, childNodes: [], id: 1 }, initialOffset: { top: 0, left: 0 } } } },
    { kind: 'network', t: T + 500, data: { id: 'n0', t: T + 500, endT: T + 540, durationMs: 40, type: 'fetch', method: 'GET', url: 'http://localhost:4173/api/cart', status: 200, requestHeaders: {}, responseHeaders: {} } },
    {
      kind: 'step',
      t: T + 1000,
      data: { id: 's1', t: T + 1000, type: 'input', url: 'http://localhost:4173/cart', masked: true, value: '[masked]', target: { tag: 'input', locators: [{ kind: 'role', value: 'textbox', name: 'Coupon code', matches: 1 }] } },
    },
    {
      kind: 'step',
      t: T + 2000,
      data: { id: 's2', t: T + 2000, type: 'click', url: 'http://localhost:4173/cart', target: { tag: 'button', locators: [{ kind: 'testid', value: 'apply-coupon', matches: 1 }] } },
    },
    {
      kind: 'network',
      t: T + 2010,
      data: {
        id: 'n1',
        t: T + 2010,
        endT: T + 2130,
        durationMs: 120,
        type: 'fetch',
        method: 'POST',
        url: 'http://localhost:4173/api/coupons',
        status: 500,
        statusText: 'Internal Server Error',
        requestHeaders: { 'content-type': 'application/json' },
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: { kind: 'json', mimeType: 'application/json', text: '{"error":"coupon service unavailable"}' },
      },
    },
    {
      kind: 'network',
      t: T + 2300,
      data: { id: 'n2', t: T + 2300, endT: T + 5400, durationMs: 3100, type: 'fetch', method: 'GET', url: 'http://localhost:4173/api/recommendations', status: 200, requestHeaders: {}, responseHeaders: {} },
    },
    {
      kind: 'console',
      t: T + 2140,
      data: {
        id: 'c1',
        t: T + 2140,
        level: 'error',
        source: 'error',
        message: "Uncaught TypeError: Cannot read properties of undefined (reading 'discount')",
        stack: `TypeError: Cannot read properties of undefined (reading 'discount')\n    at applyCoupon (http://localhost:4173/assets/app.min.js:1:${column})\n    at HTMLButtonElement.<anonymous> (http://localhost:4173/assets/app.min.js:1:${column})`,
        file: 'http://localhost:4173/assets/app.min.js',
        line: 1,
        column,
        count: 1,
      },
    },
    { kind: 'console', t: T + 2200, data: { id: 'c2', t: T + 2200, level: 'warn', source: 'console', message: 'Retrying in 5s', count: 3 } },
  ];
  for (let i = 0; i < (opts.extraErrors ?? 0); i++) {
    events.push({ kind: 'console', t: T + 3000 + i, data: { id: `x${i}`, t: T + 3000 + i, level: 'error', source: 'console', message: `Extra error number ${i}`, count: 1 } });
  }
  return assembleBundle({
    kind: 'report',
    events,
    environment: ENV,
    generator: { name: 'reportthebug', version: '0.1.0' },
    createdAt: opts.createdAt ?? '2026-12-24T00:00:00.000Z',
    ...(opts.title ? { title: opts.title } : {}),
    ...(opts.screenshots
      ? {
          screenshots: [
            { id: 'shot1', t: T + 1500, mimeType: 'image/png' as const, dataUrl: `data:image/png;base64,${PNG_BASE64}`, width: 1, height: 1, label: 'Before Apply' },
            { id: 'shot2', t: T + 2500, mimeType: 'image/png' as const, dataUrl: `data:image/png;base64,${PNG2_BASE64}`, width: 1, height: 1, label: 'After the error' },
          ],
        }
      : {}),
  });
}

export function reportHtml(bundle: Bundle): string {
  return `<!doctype html><html><head><title>Bug report</title></head><body><div id="app"></div><script type="${EMBED_TYPE}" id="${EMBED_ID}">${encodeBundleInline(bundle)}</script></body></html>`;
}

export function tempDir(prefix = 'bc-mcp-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function writeFile(path: string, data: string | Uint8Array): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  return path;
}

/** Writes one bundle in all three forms. */
export function writeAllForms(dir: string, bundle: Bundle, base: string): { json: string; zip: string; html: string } {
  return {
    json: writeFile(join(dir, `${base}.json`), JSON.stringify(bundle)),
    zip: writeFile(join(dir, `${base}.reportthebug.zip`), encodeBundleZip(bundle)),
    html: writeFile(join(dir, `${base}.html`), reportHtml(bundle)),
  };
}
