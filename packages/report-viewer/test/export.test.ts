import { describe, expect, it } from 'vitest';
import { assembleBundle, type CapturedEvent } from 'reportthebug-capture-core';
import { matchesSearch, shellQuote, toCurl, toFetch, toHar } from '../src/runtime/export.js';

const T = 1_766_534_400_000;

function sampleBundle() {
  const events: CapturedEvent[] = [
    {
      kind: 'network',
      t: T,
      data: {
        id: 'n1',
        t: T,
        type: 'fetch',
        method: 'GET',
        url: 'https://api.example.com/items?page=2',
        status: 200,
        statusText: 'OK',
        durationMs: 42,
        requestHeaders: { authorization: '[masked]' },
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: { kind: 'json', text: '{"items":[]}', mimeType: 'application/json', size: 12 },
      },
    },
    {
      kind: 'network',
      t: T + 100,
      data: {
        id: 'n2',
        t: T + 100,
        type: 'fetch',
        method: 'POST',
        url: "https://api.example.com/o'connor",
        status: 500,
        statusText: 'Internal Server Error',
        durationMs: 120,
        requestHeaders: { authorization: '[masked]', 'content-type': 'application/json' },
        requestBody: { kind: 'json', text: '{"note":"can\'t save"}', mimeType: 'application/json', size: 21 },
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: { kind: 'json', text: '{"error":"boom"}', mimeType: 'application/json', size: 16 },
      },
    },
  ];
  return assembleBundle({
    kind: 'report',
    events,
    environment: {
      url: 'https://shop.example.com/orders',
      userAgent: 'UA',
      browser: { name: 'Chrome', version: '141' },
      os: { name: 'macOS', version: '15' },
      screen: { width: 1440, height: 900, pixelRatio: 2 },
      viewport: { width: 1280, height: 720 },
    },
    generator: { name: 'reportthebug', version: '0.1.3' },
    createdAt: '2026-12-28T06:00:00.000Z',
  });
}

describe('viewer export and search helpers', () => {
  it('escapes single quotes safely for POSIX shells', () => {
    expect(shellQuote("a'b")).toBe("'a'\\''b'");
  });

  it('builds safe curl commands for GET and POST requests', () => {
    const b = sampleBundle();
    const getCmd = toCurl(b.network[0]!);
    expect(getCmd).toContain("curl -X GET 'https://api.example.com/items?page=2'");
    expect(getCmd).toContain("-H 'authorization: [masked]'");
    expect(getCmd).not.toContain('--data-raw');

    const postCmd = toCurl(b.network[1]!);
    expect(postCmd).toContain("curl -X POST 'https://api.example.com/o'\\''connor'");
    expect(postCmd).toContain("--data-raw '{\"note\":\"can'\\''t save\"}'");
  });

  it('builds fetch snippets keeping masked headers intact', () => {
    const b = sampleBundle();
    const snippet = toFetch(b.network[1]!);
    expect(snippet).toContain('fetch("https://api.example.com/o\'connor"');
    expect(snippet).toContain('"authorization": "[masked]"');
    expect(snippet).toContain('"body": "{\\"note\\":\\"can\'t save\\"}"');
  });

  it('exports valid HAR 1.2 JSON preserving masked values', () => {
    const b = sampleBundle();
    const parsed = JSON.parse(toHar(b)) as { log: { version: string; entries: Array<{ request: { url: string; headers: Array<{ name: string; value: string }> } }> } };
    expect(parsed.log.version).toBe('1.2');
    expect(parsed.log.entries).toHaveLength(2);
    expect(parsed.log.entries[0]!.request.headers).toEqual([{ name: 'authorization', value: '[masked]' }]);
  });

  it('matches search terms case-insensitively across fields', () => {
    expect(matchesSearch(['GET', 'https://api.example.com/items', 200], '')).toBe(true);
    expect(matchesSearch(['GET', 'https://api.example.com/items', 200], 'ITEMS')).toBe(true);
    expect(matchesSearch(['GET', 'https://api.example.com/items', 200], '200')).toBe(true);
    expect(matchesSearch(['GET', 'https://api.example.com/items', undefined], 'missing')).toBe(false);
  });
});
