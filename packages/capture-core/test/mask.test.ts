// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  MASKED_VALUE,
  assembleBundle,
  encodeBundleInline,
  installNetworkCapture,
  isSensitiveName,
  maskBodyText,
  maskHeaders,
  maskInputValue,
  maskSecretsInText,
  maskUrl,
  type CapturedEvent,
} from '../src/index.js';
import { ENV, GENERATOR, request } from './helpers.js';

const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

describe('test 3: masking keeps inputs, Authorization, Cookie and token like query values out', () => {
  it('masks credential headers but keeps the rest', () => {
    const out = maskHeaders({ Authorization: 'Bearer abc.def.ghi', Cookie: 'sid=123', 'X-Api-Key': 'k', 'Content-Type': 'application/json', 'X-CSRF-Token': 't' });
    expect(out).toEqual({ Authorization: MASKED_VALUE, Cookie: MASKED_VALUE, 'X-Api-Key': MASKED_VALUE, 'Content-Type': 'application/json', 'X-CSRF-Token': MASKED_VALUE });
  });

  it('masks token like query values and user info, and keeps normal params', () => {
    const url = maskUrl('https://user:pw@api.example.com/v1/items?access_token=abc123&page=2&apiKey=zzz&q=shoes&sig=999#id_token=xyz&state=ok');
    expect(url).not.toContain('abc123');
    expect(url).not.toContain('zzz');
    expect(url).not.toContain('999');
    expect(url).not.toContain('xyz');
    expect(url).not.toContain(':pw@');
    expect(url).toContain('page=2');
    expect(url).toContain('q=shoes');
    expect(url).toContain('state=ok');
  });

  it('masks a JWT value even when its name looks harmless', () => {
    expect(maskUrl(`https://x.dev/cb?v=${JWT}`)).not.toContain(JWT);
  });

  it('keeps relative URLs relative', () => {
    expect(maskUrl('/api/orders?token=1&x=2')).toBe(`/api/orders?token=${MASKED_VALUE}&x=2`);
    expect(maskUrl('/api/orders?x=2')).toBe('/api/orders?x=2');
  });

  it('masks secret fields in JSON and form bodies', () => {
    const json = JSON.parse(maskBodyText(JSON.stringify({ user: 'ann', password: 'hunter2', nested: { refreshToken: 'r', ok: true }, list: [{ api_key: 'k' }] }), 'application/json'));
    expect(json).toEqual({ user: 'ann', password: MASKED_VALUE, nested: { refreshToken: MASKED_VALUE, ok: true }, list: [{ api_key: MASKED_VALUE }] });
    expect(maskBodyText('user=ann&password=hunter2', 'application/x-www-form-urlencoded')).toBe(`user=ann&password=${MASKED_VALUE}`);
  });

  it('masks secrets in free text', () => {
    // Made up, and joined here so secret scanners do not report it.
    const token = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
    const text = maskSecretsInText(`Authorization: Bearer ${JWT} and token=abcdef and key ${token}`);
    expect(text).not.toContain(JWT);
    expect(text).not.toContain('abcdef ');
    expect(text).not.toContain(token);
  });

  it('masks typed values by default and passwords always', () => {
    expect(maskInputValue('alice', { type: 'text' }, { maskInputs: true })).toEqual({ value: MASKED_VALUE, masked: true });
    expect(maskInputValue('alice', { type: 'text' }, { maskInputs: false })).toEqual({ value: 'alice', masked: false });
    expect(maskInputValue('hunter2', { type: 'password' }, { maskInputs: false })).toEqual({ value: MASKED_VALUE, masked: true });
    expect(maskInputValue('4242', { type: 'text', autocomplete: 'cc-number' }, { maskInputs: false }).masked).toBe(true);
  });

  it('knows which names are sensitive', () => {
    for (const n of ['access_token', 'accessToken', 'X-Auth-Token', 'apikey', 'client_secret', 'sessionId', 'password', 'otp']) expect(isSensitiveName(n), n).toBe(true);
    for (const n of ['page', 'q', 'sort', 'author', 'keyword', 'monkey']) expect(isSensitiveName(n), n).toBe(false);
  });

  it('never lets secrets reach an assembled bundle, even from events captured without masking', () => {
    const events: CapturedEvent[] = [
      request(1000, 'n1', 'https://api.example.com/me?token=supersecret1&x=1', 200, {
        requestHeaders: { authorization: 'Bearer supersecret2', cookie: 'sid=supersecret3' },
        responseHeaders: { 'set-cookie': 'sid=supersecret4' },
        responseBody: { kind: 'json', text: JSON.stringify({ token: 'supersecret5', name: 'ok' }), mimeType: 'application/json' },
      }),
      { kind: 'step', t: 1001, data: { id: 's1', t: 1001, type: 'input', url: 'https://app.example.com/login?code=supersecret6', value: MASKED_VALUE, masked: true } },
      { kind: 'console', t: 1002, data: { id: 'c1', t: 1002, level: 'log', source: 'console', message: `jwt ${JWT}`, count: 1 } },
    ];
    const bundle = assembleBundle({ kind: 'report', events, environment: ENV, generator: GENERATOR });
    const serialized = JSON.stringify(bundle);
    for (let i = 1; i <= 6; i++) expect(serialized).not.toContain(`supersecret${i}`);
    expect(serialized).not.toContain(JWT);
    expect(bundle.network[0]!.responseBody!.text).toContain('"name":"ok"');
    expect(encodeBundleInline(bundle).length).toBeGreaterThan(10);
  });

  it('masks headers at capture time for real fetch calls', async () => {
    const events: CapturedEvent[] = [];
    const win = window as unknown as Window & typeof globalThis;
    const realFetch = win.fetch;
    win.fetch = (async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'a=b' } })) as typeof fetch;
    const stop = installNetworkCapture(win, (e) => events.push(e), { resources: false });
    await win.fetch('https://api.example.com/x?api_key=SECRET', { headers: { Authorization: 'Bearer SECRET' } });
    await new Promise((r) => setTimeout(r, 20));
    stop();
    win.fetch = realFetch;
    const serialized = JSON.stringify(events);
    expect(events.length).toBe(1);
    expect(serialized).not.toContain('SECRET');
  });
});
