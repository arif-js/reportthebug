import { describe, expect, it } from 'vitest';
import {
  BundleVersionError,
  CURRENT_SCHEMA_VERSION,
  DOM_EVENT,
  applyRedaction,
  assembleBundle,
  decodeBundleInline,
  decodeBundleZip,
  defaultRedactionRules,
  encodeBundleInline,
  encodeBundleZip,
  parseBundle,
  parseUserAgent,
  safeParseBundle,
  scanBundle,
  trimDomEvents,
  upgradeBundle,
  type CapturedEvent,
  type DomEvent,
} from '../src/index.js';
import { ENV, GENERATOR, log, request, step } from './helpers.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function sampleEvents(): CapturedEvent[] {
  return [
    { kind: 'dom', t: 1000, data: { type: DOM_EVENT.Meta, timestamp: 1000, data: { href: 'http://localhost/', width: 800, height: 600 } } },
    { kind: 'dom', t: 1001, data: { type: DOM_EVENT.FullSnapshot, timestamp: 1001, data: { node: { type: 0, childNodes: [], id: 1 }, initialOffset: { top: 0, left: 0 } } } },
    step(1100, 's1'),
    request(1200, 'n1', 'http://localhost/api/orders', 500, { responseBody: { kind: 'json', text: '{"error":"boom"}', mimeType: 'application/json' } }),
    log(1300, 'Uncaught TypeError: x is undefined', 'error'),
  ];
}

describe('Phase 0: a captured bundle loads back intact', () => {
  it('round trips through the zip format, screenshots included', () => {
    const bundle = assembleBundle({
      kind: 'report',
      events: sampleEvents(),
      environment: ENV,
      generator: GENERATOR,
      screenshots: [{ id: 'shot1', t: 1400, mimeType: 'image/png', dataUrl: PNG, width: 1, height: 1 }],
      createdAt: '2026-12-24T00:00:00.000Z',
    });
    const zip = encodeBundleZip(bundle, { 'video.webm': new Uint8Array([1, 2, 3]) });
    const { bundle: back, files } = decodeBundleZip(zip);
    expect(back).toEqual(bundle);
    expect(files['video.webm']).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('round trips through the inline format', () => {
    const bundle = assembleBundle({ kind: 'recording', events: sampleEvents(), environment: ENV, generator: GENERATOR });
    expect(decodeBundleInline(encodeBundleInline(bundle))).toEqual(bundle);
  });

  it('carries its schema version and rejects newer ones with a clear message', () => {
    const bundle = assembleBundle({ kind: 'report', events: sampleEvents(), environment: ENV, generator: GENERATOR });
    expect(bundle.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(() => parseBundle({ ...bundle, schemaVersion: 99 })).toThrow(BundleVersionError);
    expect(() => parseBundle({ ...bundle, schemaVersion: 99 })).toThrow(/newer than this tool understands/);
    expect(safeParseBundle({ nope: true })).toMatchObject({ ok: false });
  });

  it('upgrades older bundles through migrations', () => {
    expect(() => upgradeBundle({ schemaVersion: 0.5 })).toThrow(BundleVersionError);
    expect(() => upgradeBundle({})).toThrow(BundleVersionError);
    expect(() => upgradeBundle('nope')).toThrow(BundleVersionError);
    expect(upgradeBundle({ schemaVersion: 1, a: 1 })).toEqual({ schemaVersion: 1, a: 1 });
  });

  it('keeps unknown fields so newer minor versions still load', () => {
    const bundle = assembleBundle({ kind: 'report', events: sampleEvents(), environment: ENV, generator: GENERATOR });
    const withExtra = { ...bundle, futureField: { a: 1 } };
    expect((parseBundle(withExtra) as Record<string, unknown>).futureField).toEqual({ a: 1 });
  });
});

describe('bundle assembly', () => {
  it('cuts the window but keeps the replay snapshot before it', () => {
    const events: CapturedEvent[] = [
      { kind: 'dom', t: 0, data: { type: DOM_EVENT.Meta, timestamp: 0, data: {} } },
      { kind: 'dom', t: 1, data: { type: DOM_EVENT.FullSnapshot, timestamp: 1, data: {} } },
      { kind: 'dom', t: 500, data: { type: DOM_EVENT.IncrementalSnapshot, timestamp: 500, data: {} } },
      log(100, 'too old'),
      log(9000, 'kept'),
      { kind: 'dom', t: 9500, data: { type: DOM_EVENT.IncrementalSnapshot, timestamp: 9500, data: {} } },
    ];
    const bundle = assembleBundle({ kind: 'report', events, environment: ENV, generator: GENERATOR, windowMs: 2000, endAt: 10_000 });
    expect(bundle.console.map((c) => c.message)).toEqual(['kept']);
    expect(bundle.dom.map((d) => d.type)).toEqual([DOM_EVENT.Meta, DOM_EVENT.FullSnapshot, DOM_EVENT.IncrementalSnapshot, DOM_EVENT.IncrementalSnapshot]);
  });

  it('starts the replay at the latest snapshot inside the window', () => {
    const dom: DomEvent[] = [
      { type: DOM_EVENT.Meta, timestamp: 0, data: {} },
      { type: DOM_EVENT.FullSnapshot, timestamp: 1, data: {} },
      { type: DOM_EVENT.IncrementalSnapshot, timestamp: 10, data: {} },
      { type: DOM_EVENT.Meta, timestamp: 30_000, data: {} },
      { type: DOM_EVENT.FullSnapshot, timestamp: 30_001, data: {} },
      { type: DOM_EVENT.IncrementalSnapshot, timestamp: 40_000, data: {} },
    ];
    expect(trimDomEvents(dom, 35_000).map((d) => d.timestamp)).toEqual([30_000, 30_001, 40_000]);
    expect(trimDomEvents(dom, 5).map((d) => d.timestamp)).toEqual([0, 1, 10, 30_000, 30_001, 40_000]);
    expect(trimDomEvents([{ type: DOM_EVENT.IncrementalSnapshot, timestamp: 1, data: {} }], 0)).toEqual([]);
  });

  it('says when there is no replay', () => {
    const bundle = assembleBundle({ kind: 'report', events: [log(1, 'x')], environment: ENV, generator: GENERATOR });
    expect(bundle.meta.notCaptured.map((n) => n.what)).toContain('replay');
  });

  it('keeps the newest copy of a request that was emitted twice', () => {
    const bundle = assembleBundle({
      kind: 'report',
      events: [request(1, 'n1', 'http://x/a', 200), request(1, 'n1', 'http://x/a', 200, { responseBody: { kind: 'text', text: 'done' } })],
      environment: ENV,
      generator: GENERATOR,
    });
    expect(bundle.network).toHaveLength(1);
    expect(bundle.network[0]!.responseBody!.text).toBe('done');
  });
});

describe('redaction scan', () => {
  it('lists risky values, then masks the chosen rules', () => {
    const events: CapturedEvent[] = [
      log(1, 'Order placed by ann@example.com with card 4242 4242 4242 4242'),
      log(2, 'Not a card: 1234 5678 9012 3456'),
    ];
    const bundle = assembleBundle({ kind: 'report', events, environment: ENV, generator: GENERATOR });
    const findings = scanBundle(bundle);
    expect(findings.map((f) => f.rule).sort()).toEqual(['card-number', 'email']);
    expect(findings.find((f) => f.rule === 'email')!.path).toBe('console[0].message');
    expect(findings.find((f) => f.rule === 'email')!.preview).not.toContain('ann@example.com');
    applyRedaction(bundle, defaultRedactionRules());
    expect(bundle.console[0]!.message).toBe('Order placed by ann@example.com with card [masked]');
    expect(bundle.redaction.findings.find((f) => f.rule === 'card-number')!.masked).toBe(true);
    applyRedaction(bundle, ['email']);
    expect(bundle.console[0]!.message).toBe('Order placed by [masked] with card [masked]');
  });

  it('finds personal data in page text inside the replay', () => {
    const events: CapturedEvent[] = [
      { kind: 'dom', t: 1, data: { type: DOM_EVENT.FullSnapshot, timestamp: 1, data: { node: { childNodes: [{ type: 3, textContent: 'Signed in as bob@example.org' }] } } } },
    ];
    const bundle = assembleBundle({ kind: 'report', events, environment: ENV, generator: GENERATOR });
    expect(scanBundle(bundle)[0]).toMatchObject({ rule: 'email' });
  });
});

describe('environment', () => {
  it('reads browser and OS from user agents', () => {
    expect(parseUserAgent(ENV.userAgent)).toEqual({ browser: { name: 'Chrome', version: '141.0.0.0' }, os: { name: 'Linux', version: '' } });
    expect(parseUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15')).toEqual({
      browser: { name: 'Safari', version: '17.5' },
      os: { name: 'macOS', version: '14.5' },
    });
    expect(parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0')).toEqual({
      browser: { name: 'Firefox', version: '133.0' },
      os: { name: 'Windows', version: '10 or 11' },
    });
  });
});
