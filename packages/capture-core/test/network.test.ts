import { describe, expect, it } from 'vitest';
import { captureBody, installNetworkCapture, type CapturedEvent, type NetworkEntry } from '../src/index.js';
import { target, useTestServer } from './server.js';

useTestServer();

/** Node's own fetch is spec compliant, including Response.clone, so it stands in for a browser here. */
async function captureFetch(run: (fetchFn: typeof fetch) => Promise<unknown>): Promise<NetworkEntry[]> {
  const events: CapturedEvent[] = [];
  const win = { fetch: globalThis.fetch.bind(globalThis), location: { href: `${target.base}/` }, performance: globalThis.performance } as unknown as Window & typeof globalThis;
  const stop = installNetworkCapture(win, (e) => events.push(e), { maxBodyBytes: 64 * 1024, resources: false });
  try {
    await run(win.fetch);
    await new Promise((r) => setTimeout(r, 100));
  } finally {
    stop();
  }
  return events.flatMap((e) => (e.kind === 'network' ? [e.data] : []));
}

describe('test 5: network capture keeps bodies only for text and JSON under the size cap', () => {
  it('keeps a JSON body, masked, without disturbing the page', async () => {
    let pageSaw: unknown;
    const [entry] = await captureFetch(async (f) => {
      pageSaw = await f(`${target.base}/json`).then((r) => r.json());
    });
    expect(pageSaw).toEqual({ items: [1, 2, 3], token: 'tok-should-mask' });
    expect(entry).toMatchObject({ method: 'GET', status: 200, type: 'fetch' });
    expect(entry!.responseBody).toMatchObject({ kind: 'json' });
    expect(entry!.responseBody!.text).toContain('"items":[1,2,3]');
    expect(entry!.responseBody!.text).not.toContain('tok-should-mask');
  });

  it('keeps a small text body', async () => {
    const [entry] = await captureFetch((f) => f(`${target.base}/text`).then((r) => r.text()));
    expect(entry!.responseBody).toMatchObject({ kind: 'text', text: 'hello world' });
  });

  it('keeps only metadata for a body over the cap', async () => {
    let length = 0;
    const [entry] = await captureFetch(async (f) => {
      length = (await f(`${target.base}/big`).then((r) => r.text())).length;
    });
    expect(length).toBe(200_000);
    expect(entry!.responseBody).toMatchObject({ kind: 'omitted', reason: 'too_large' });
    expect(entry!.responseBody!.text).toBeUndefined();
  });

  it('keeps only metadata for binary bodies', async () => {
    const [entry] = await captureFetch((f) => f(`${target.base}/image`).then((r) => r.arrayBuffer()));
    expect(entry!.responseBody).toMatchObject({ kind: 'omitted', reason: 'binary', mimeType: 'image/png', size: 8 });
  });

  it('records failed requests and the request body', async () => {
    const [entry] = await captureFetch((f) =>
      f(`${target.base}/fail`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: 7, password: 'p' }) }),
    );
    expect(entry).toMatchObject({ method: 'POST', status: 500 });
    expect(entry!.requestBody!.text).toBe('{"orderId":7,"password":"[masked]"}');
    expect(entry!.responseBody!.text).toContain('database unavailable');
  });

  it('records network errors without a response', async () => {
    const events: CapturedEvent[] = [];
    const win = { fetch: () => Promise.reject(new TypeError('Failed to fetch')), location: { href: 'http://x/' }, performance } as unknown as Window & typeof globalThis;
    const stop = installNetworkCapture(win, (e) => events.push(e), { resources: false });
    await win.fetch('https://offline.invalid/x').catch(() => undefined);
    stop();
    const entry = events[0]!.data as NetworkEntry;
    expect(entry).toMatchObject({ error: 'TypeError: Failed to fetch', url: 'https://offline.invalid/x' });
    expect(entry.status).toBeUndefined();
  });

  it('applies the same body rule everywhere', () => {
    expect(captureBody('abc', 'text/html', 3, 2, {})).toMatchObject({ kind: 'omitted', reason: 'too_large' });
    expect(captureBody('abc', 'application/octet-stream', 3, 100, {})).toMatchObject({ kind: 'omitted', reason: 'binary' });
    expect(captureBody(undefined, 'text/event-stream', undefined, 100, {})).toMatchObject({ kind: 'omitted', reason: 'binary' });
    expect(captureBody('{"a":1}', undefined, 7, 100, {})).toMatchObject({ kind: 'json' });
    expect(captureBody('', 'text/plain', 0, 100, {})).toMatchObject({ kind: 'omitted', reason: 'empty' });
  });
});
