// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { installNetworkCapture, type CapturedEvent, type NetworkEntry } from '../src/index.js';
import { target, useTestServer } from './server.js';

useTestServer();

describe('test 5: XMLHttpRequest capture', () => {
  it('captures XMLHttpRequest calls with masked headers and the response body', async () => {
    const events: CapturedEvent[] = [];
    const win = window as unknown as Window & typeof globalThis;
    const stop = installNetworkCapture(win, (e) => events.push(e), { resources: false });
    await new Promise<void>((resolve) => {
      const xhr = new window.XMLHttpRequest();
      xhr.open('GET', `${target.base}/fail`);
      xhr.setRequestHeader('Authorization', 'Bearer abc');
      xhr.addEventListener('loadend', () => resolve());
      xhr.send();
    });
    stop();
    const entries = events.flatMap((e) => (e.kind === 'network' ? [e.data as NetworkEntry] : []));
    expect(entries[0]).toMatchObject({ type: 'xhr', method: 'GET', status: 500 });
    expect(entries[0]!.requestHeaders.authorization).toBe('[masked]');
    expect(entries[0]!.responseBody!.text).toContain('database unavailable');
  });
});
