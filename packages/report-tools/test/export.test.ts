import { describe, expect, it } from 'vitest';
import { toCurl, toFetchSnippet, toHar } from '../src/index.js';
import { knownReport } from './fixture.js';

describe('network and HAR export helpers', () => {
  it('formats a request as a single-quote-safe curl command and keeps masked values masked', () => {
    const bundle = knownReport();
    const entry = {
      ...bundle.network[0]!,
      method: 'post',
      url: "https://api.example.com/it's?a=1",
      requestHeaders: {
        authorization: '[masked]',
        'content-type': 'application/json',
        'x-note': "can't break",
      },
      requestBody: { kind: 'json' as const, text: '{"code":"SAVE\'10"}' },
    };
    const cmd = toCurl(entry);
    expect(cmd).toContain("curl -X POST 'https://api.example.com/it'\\''s?a=1'");
    expect(cmd).toContain("-H 'authorization: [masked]'");
    expect(cmd).toContain("-H 'content-type: application/json'");
    expect(cmd).toContain("-H 'x-note: can'\\''t break'");
    expect(cmd).toContain("--data-raw '{\"code\":\"SAVE'\\''10\"}'");
    expect(cmd.indexOf('authorization:')).toBeLessThan(cmd.indexOf('content-type:'));
    expect(cmd).not.toContain('secret-token');
  });

  it('formats a request as a fetch snippet and omits empty headers or body', () => {
    const bundle = knownReport();
    const entry = bundle.network[0]!;
    const snippet = toFetchSnippet(entry);
    expect(snippet).toContain(`fetch(${JSON.stringify(entry.url)},`);
    expect(snippet).toContain(`"method": "${entry.method.toUpperCase()}"`);
    expect(snippet).not.toContain('secret-token');

    const bare = toFetchSnippet({
      id: 'n-bare',
      t: entry.t,
      type: 'fetch',
      method: 'get',
      url: 'https://example.com/ping',
      requestHeaders: {},
      responseHeaders: {},
    });
    expect(bare).toBe('fetch("https://example.com/ping", {\n  "method": "GET"\n});');
  });

  it('exports a valid HAR 1.2 log with query params, bodies, and masked secrets', () => {
    const bundle = knownReport();
    bundle.network[0] = {
      ...bundle.network[0]!,
      url: 'https://api.example.com/coupon?code=TEST&session=[masked]',
      requestHeaders: { authorization: '[masked]', 'content-type': 'application/json' },
      requestBody: { kind: 'json', text: '{"coupon":"TEST"}', mimeType: 'application/json', size: 17 },
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: { kind: 'json', text: '{"error":"boom"}', mimeType: 'application/json', size: 16 },
    };
    const har = toHar(bundle);
    expect(har.log.version).toBe('1.2');
    expect(har.log.pages).toHaveLength(1);
    expect(har.log.entries).toHaveLength(bundle.network.length);
    const first = har.log.entries[0]!;
    expect(first.pageref).toBe('page_1');
    expect(first.request.queryString).toEqual([
      { name: 'code', value: 'TEST' },
      { name: 'session', value: '[masked]' },
    ]);
    expect(first.request.postData).toEqual({ mimeType: 'application/json', text: '{"coupon":"TEST"}' });
    expect(first.response.content).toEqual({ mimeType: 'application/json', size: 16, text: '{"error":"boom"}' });
    const serialized = JSON.stringify(har);
    expect(serialized).not.toContain('secret-token');
    expect(serialized).not.toContain('abcdefghijkl');
    expect(serialized).not.toContain('session=abc');
  });
});
