import { assembleBundle, DOM_EVENT, type Bundle, type CapturedEvent } from 'reportthebug-capture-core';

const T = 1_766_534_400_000;

/** A known report: the user adds a coupon, the API fails, then the page throws. */
export function knownReport(): Bundle {
  const events: CapturedEvent[] = [
    { kind: 'dom', t: T, data: { type: DOM_EVENT.Meta, timestamp: T, data: { href: 'http://localhost:4173/cart?session=abc', width: 1280, height: 720 } } },
    { kind: 'dom', t: T + 1, data: { type: DOM_EVENT.FullSnapshot, timestamp: T + 1, data: { node: { type: 0, childNodes: [], id: 1 }, initialOffset: { top: 0, left: 0 } } } },
    {
      kind: 'step',
      t: T + 1000,
      data: { id: 's1', t: T + 1000, type: 'input', url: 'http://localhost:4173/cart', masked: true, value: '[masked]', target: { tag: 'input', locators: [{ kind: 'role', value: 'textbox', name: 'Coupon code', matches: 1 }] } },
    },
    {
      kind: 'step',
      t: T + 2000,
      data: { id: 's2', t: T + 2000, type: 'click', url: 'http://localhost:4173/cart', target: { tag: 'button', locators: [{ kind: 'testid', value: 'apply-coupon', matches: 1 }, { kind: 'role', value: 'button', name: 'Apply', matches: 1 }] } },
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
        url: 'http://localhost:4173/api/coupons?token=secret-token',
        status: 500,
        statusText: 'Internal Server Error',
        requestHeaders: { 'content-type': 'application/json', authorization: 'Bearer abcdefghijkl' },
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: { kind: 'json', mimeType: 'application/json', text: '{"error":"coupon service unavailable"}' },
      },
    },
    { kind: 'network', t: T + 500, data: { id: 'n0', t: T + 500, endT: T + 540, durationMs: 40, type: 'fetch', method: 'GET', url: 'http://localhost:4173/api/cart', status: 200, requestHeaders: {}, responseHeaders: {} } },
    {
      kind: 'console',
      t: T + 2140,
      data: {
        id: 'c1',
        t: T + 2140,
        level: 'error',
        source: 'error',
        message: "Uncaught TypeError: Cannot read properties of undefined (reading 'discount')",
        stack: "TypeError: Cannot read properties of undefined (reading 'discount')\n    at applyCoupon (http://localhost:4173/assets/app.min.js:1:2345)\n    at HTMLButtonElement.<anonymous> (http://localhost:4173/assets/app.min.js:1:999)",
        file: 'http://localhost:4173/assets/app.min.js',
        line: 1,
        column: 2345,
        count: 1,
      },
    },
    { kind: 'console', t: T + 2200, data: { id: 'c2', t: T + 2200, level: 'warn', source: 'console', message: 'Retrying in 5s', count: 3 } },
  ];
  return assembleBundle({
    kind: 'report',
    events,
    environment: {
      url: 'http://localhost:4173/cart?session=abc',
      title: 'Cart',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
      browser: { name: 'Chrome', version: '141.0.0.0' },
      os: { name: 'Linux', version: '' },
      screen: { width: 1920, height: 1080, pixelRatio: 1 },
      viewport: { width: 1280, height: 720 },
      language: 'en-US',
      timezone: 'UTC',
    },
    generator: { name: 'reportthebug', version: '0.1.0' },
    createdAt: '2026-12-24T00:00:00.000Z',
  });
}
