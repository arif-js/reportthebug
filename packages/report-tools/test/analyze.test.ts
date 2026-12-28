import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeBundleInline, encodeBundleZip } from 'reportthebug-capture-core';
import { EMBED_ID, findSuspects, getErrors, getFailedRequests, getReproSteps, getTimeline, likelyArea, loadReport, mapFrames, parseStack, summarize, toMarkdown } from '../src/index.js';
import { knownReport } from './fixture.js';

describe('report analysis', () => {
  it('summarizes the whole picture in one call', () => {
    const s = summarize(knownReport());
    expect(s).toMatchObject({
      page: 'http://localhost:4173/cart?session=[masked]',
      browser: 'Chrome 141.0.0.0',
      errorCount: 1,
      warningCount: 3,
      failedRequestCount: 1,
      requestCount: 2,
      hasReplay: true,
      likelyArea: 'backend',
    });
    expect(s.steps).toEqual(['Typed a value into textbox “Coupon code”', 'Clicked [data-testid=apply-coupon]']);
  });

  it('ranks the failed request right before the error, then the error', () => {
    const suspects = findSuspects(knownReport());
    expect(suspects[0]).toMatchObject({ kind: 'uncaught-error', rank: 1 });
    expect(suspects[1]).toMatchObject({ kind: 'failed-request', rank: 2 });
    expect(suspects[1]!.reason).toContain('10 ms before the first error');
    expect(suspects[1]!.reason).toContain('coupon service unavailable');
    expect(suspects[0]!.stepBefore).toBe('Clicked [data-testid=apply-coupon]');
  });

  it('lists failed requests with the step before them', () => {
    const [r] = getFailedRequests(knownReport());
    expect(r).toMatchObject({ method: 'POST', status: 500, why: 'failed', stepBefore: 'Clicked [data-testid=apply-coupon]' });
    expect(r!.responseBody).toContain('coupon service unavailable');
  });

  it('returns the timeline around the first error', () => {
    const rows = getTimeline(knownReport(), { around: 'first-error', windowMs: 200 });
    expect(rows.map((r) => r.kind)).toEqual(['step', 'network', 'console', 'console']);
  });

  it('builds structured reproduction steps with locators, envVar names, and firstErrorAfter', () => {
    const repro = getReproSteps(knownReport());
    expect(repro.hasMaskedInputs).toBe(true);
    expect(repro.firstErrorStepIndex).toBe(2);
    expect(repro.firstErrorSummary).toContain("reading 'discount'");
    expect(repro.steps).toHaveLength(2);
    expect(repro.steps[0]).toMatchObject({
      index: 1,
      type: 'input',
      value: '[masked]',
      masked: true,
      envVar: 'TEST_COUPON_CODE',
      locatorText: 'textbox “Coupon code”',
    });
    expect(repro.steps[1]).toMatchObject({
      index: 2,
      type: 'click',
      locator: { kind: 'testid', value: 'apply-coupon' },
      locatorText: '[data-testid=apply-coupon]',
      firstErrorAfter: true,
    });
  });

  it('opens a report from HTML, zip and JSON', () => {
    const bundle = knownReport();
    const html = `<!doctype html><html><body><script type="application/x-reportthebug+gzip" id="${EMBED_ID}">${encodeBundleInline(bundle)}</script></body></html>`;
    expect(loadReport(html).bundle).toEqual(bundle);
    expect(loadReport(encodeBundleZip(bundle)).bundle).toEqual(bundle);
    expect(loadReport(JSON.stringify(bundle)).format).toBe('json');
  });
});

describe('stack traces and source maps', () => {
  it('parses Chrome, Firefox and Safari frames', () => {
    expect(parseStack('TypeError: x\n    at foo (http://a/b.js:1:2)\n    at http://a/c.js:3:4')).toEqual([
      { fn: 'foo', file: 'http://a/b.js', line: 1, column: 2 },
      { file: 'http://a/c.js', line: 3, column: 4 },
    ]);
    expect(parseStack('foo@http://a/b.js:1:2\n@http://a/c.js:3:4')).toEqual([
      { fn: 'foo', file: 'http://a/b.js', line: 1, column: 2 },
      { file: 'http://a/c.js', line: 3, column: 4 },
    ]);
  });

  it('maps a minified frame to the original file and line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bc-map-'));
    writeFileSync(
      join(dir, 'cart.ts'),
      ['export function total(items: { price: number }[]) {', '  let sum = 0;', '  for (const item of items) sum += item.price;', '  return sum;', '}', '', 'export function applyCoupon(cart: { coupon?: { discount: number } }) {', '  return cart.coupon!.discount * 2;', '}', ''].join('\n'),
    );
    writeFileSync(join(dir, 'main.ts'), "import { applyCoupon, total } from './cart';\n(globalThis as any).run = () => total([]) + applyCoupon({});\n");
    const result = await build({ entryPoints: [join(dir, 'main.ts')], bundle: true, minify: true, sourcemap: 'external', write: false, outfile: join(dir, 'app.min.js'), format: 'iife' });
    const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text;
    const map = JSON.parse(result.outputFiles.find((f) => f.path.endsWith('.map'))!.text);
    // Find where the minified code reads ".discount" and pretend the browser threw there.
    const column = js.indexOf('.discount') + 1;
    const frames = await mapFrames([{ file: 'http://localhost/app.min.js', line: 1, column }], async (file) => (file.endsWith('app.min.js') ? { map } : undefined));
    expect(frames[0]!.original).toMatchObject({ line: 8 });
    expect(frames[0]!.original!.file).toMatch(/cart\.ts$/);
    expect(frames[0]!.original!.snippet).toBe('return cart.coupon!.discount * 2;');
  });

  it('getErrors maps the stack when a loader is given and points at the app frame', async () => {
    const errors = await getErrors(knownReport());
    expect(errors[0]).toMatchObject({ kind: 'error', location: 'http://localhost:4173/assets/app.min.js:1:2345', stepBefore: 'Clicked [data-testid=apply-coupon]' });
  });
});

describe('suspect ranking with page resources', () => {
  it('ranks a failed API call above a missing image near the same error', async () => {
    const { assembleBundle } = await import('reportthebug-capture-core');
    const T = 1_766_534_400_000;
    const bundle = assembleBundle({
      kind: 'report',
      events: [
        { kind: 'network', t: T + 1, data: { id: 'img', t: T + 1, endT: T + 5, type: 'resource', method: 'GET', url: 'http://x/logo.png', status: 404, requestHeaders: {}, responseHeaders: {} } },
        { kind: 'network', t: T + 10, data: { id: 'api', t: T + 10, endT: T + 50, type: 'fetch', method: 'GET', url: 'http://x/api/orders', status: 500, requestHeaders: {}, responseHeaders: {} } },
        { kind: 'console', t: T + 60, data: { id: 'c', t: T + 60, level: 'error', source: 'console', message: 'Could not load orders', count: 1 } },
      ],
      environment: knownReport().environment,
      generator: { name: 't', version: '0' },
    });
    expect(findSuspects(bundle)[0]).toMatchObject({ kind: 'failed-request', title: 'GET /api/orders returned 500' });
  });

  it('reports HTTP 200 GraphQL errors in getFailedRequests, findSuspects, likelyArea, and Markdown', async () => {
    const { assembleBundle } = await import('reportthebug-capture-core');
    const T = 1_766_534_400_000;
    const bundle = assembleBundle({
      kind: 'report',
      events: [
        {
          kind: 'network',
          t: T + 10,
          data: {
            id: 'gql1',
            t: T + 10,
            endT: T + 45,
            durationMs: 35,
            type: 'fetch',
            method: 'POST',
            url: 'https://shop.example.com/graphql',
            status: 200,
            requestHeaders: { 'content-type': 'application/json' },
            responseHeaders: { 'content-type': 'application/json' },
            requestBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ operationName: 'CreateOrder', query: 'mutation CreateOrder { createOrder { id } }' }) },
            responseBody: { kind: 'json', mimeType: 'application/json', text: JSON.stringify({ data: null, errors: [{ message: 'Out of stock' }] }) },
          },
        },
      ],
      environment: knownReport().environment,
      generator: { name: 't', version: '0' },
    });
    const failed = getFailedRequests(bundle);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ graphqlOperation: 'CreateOrder', graphqlErrors: ['Out of stock'], why: 'failed' });
    const suspects = findSuspects(bundle);
    expect(suspects[0]).toMatchObject({ kind: 'failed-request', title: 'POST /graphql [CreateOrder] returned GraphQL error' });
    expect(suspects[0]!.reason).toContain('Out of stock');
    expect(likelyArea(bundle)).toBe('backend');
    const md = toMarkdown(bundle);
    expect(md).toContain('POST /graphql [CreateOrder]');
    expect(md).toContain('200 (GraphQL error)');
  });
});
