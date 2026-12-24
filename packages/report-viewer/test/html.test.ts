import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { assembleBundle, DOM_EVENT, type CapturedEvent } from 'reportthebug-capture-core';
import { loadReport } from '@reportthebug/report-tools';
import { buildReportHtml, reportCsp, reportFileName } from '../src/index.js';

const T = 1_766_534_400_000;

function bundleWithHostileContent() {
  const events: CapturedEvent[] = [
    { kind: 'dom', t: T, data: { type: DOM_EVENT.Meta, timestamp: T, data: { href: 'https://shop.example.com/cart', width: 1280, height: 720 } } },
    {
      kind: 'dom',
      t: T + 1,
      data: {
        type: DOM_EVENT.FullSnapshot,
        timestamp: T + 1,
        data: {
          node: {
            type: 0,
            id: 1,
            childNodes: [
              { type: 2, tagName: 'img', id: 2, attributes: { src: 'https://tracker.example.com/pixel.gif', onerror: 'alert(1)' }, childNodes: [] },
              { type: 2, tagName: 'link', id: 3, attributes: { rel: 'stylesheet', href: 'https://cdn.example.com/app.css' }, childNodes: [] },
            ],
          },
          initialOffset: { top: 0, left: 0 },
        },
      },
    },
    { kind: 'console', t: T + 10, data: { id: 'c1', t: T + 10, level: 'error', source: 'console', message: '</script><script>alert("x")</script><img src=x onerror=alert(2)>', count: 1 } },
    { kind: 'network', t: T + 20, data: { id: 'n1', t: T + 20, type: 'fetch', method: 'GET', url: 'https://api.example.com/x', status: 500, requestHeaders: {}, responseHeaders: {}, responseBody: { kind: 'text', text: '</script><!-- <script src="https://evil.example.com/x.js"></script>' } } },
  ];
  return assembleBundle({ kind: 'report', events, environment: { url: 'https://shop.example.com/cart', userAgent: 'UA', browser: { name: 'Chrome', version: '141' }, os: { name: 'Linux', version: '' }, screen: { width: 1, height: 1, pixelRatio: 1 }, viewport: { width: 1280, height: 720 } }, generator: { name: 'reportthebug', version: '0.1.0' }, createdAt: '2026-12-24T10:15:00.000Z' });
}

describe('test 7: the report file inlines all data and loads nothing from outside', () => {
  const bundle = bundleWithHostileContent();
  const html = buildReportHtml(bundle);

  it('has no external scripts, styles, frames, images or fonts', () => {
    expect(html).not.toMatch(/<script[^>]+\ssrc=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/<(img|iframe|embed|object|video|audio|source)[^>]+(src|data)=["']?https?:/i);
    expect(html).not.toMatch(/@import\s+(url\()?["']?https?:/i);
    expect(html).not.toMatch(/url\(\s*["']?https?:/i);
    // Captured URLs live only inside the compressed data, never as markup.
    expect(html).not.toContain('tracker.example.com');
    expect(html).not.toContain('evil.example.com');
  });

  it('has exactly two script elements: the data (not JavaScript) and the viewer', () => {
    const scripts = Array.from(html.matchAll(/<script([^>]*)>/gi));
    expect(scripts).toHaveLength(2);
    expect(scripts[0]![1]).toContain('type="application/x-reportthebug+gzip"');
    expect(scripts[1]![1]).toBe('');
    expect((html.match(/<\/script>/gi) ?? []).length).toBe(2);
  });

  it('blocks network calls and allows only its own script through the content security policy', () => {
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)![1]!;
    expect(csp).toBe(reportCsp());
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    const viewer = /<script>([\s\S]*)<\/script>\s*<\/body>/.exec(html)![1]!;
    const hash = createHash('sha256').update(viewer, 'utf8').digest('base64');
    expect(csp).toContain(`'sha256-${hash}'`);
  });

  it('carries the whole bundle, which loads back intact', () => {
    expect(loadReport(html).bundle).toEqual(bundle);
  });

  it('names files by page and time', () => {
    expect(reportFileName(bundle)).toBe('reportthebug-shop-example-com-cart-2026-12-24-1015.html');
  });
});
