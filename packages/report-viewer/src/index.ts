/**
 * @reportthebug/report-viewer
 *
 * Builds the single file HTML report. The file holds the viewer and the compressed bundle,
 * needs no internet to open, and its content security policy allows only its own script:
 * no network requests, no remote images or fonts, and no captured script can run.
 */
import { encodeBundleInline, firstLine, type Bundle } from 'reportthebug-capture-core';
import { EMBED_ID, EMBED_TYPE, summarize } from '@reportthebug/report-tools';
import { RUNTIME_CSS, RUNTIME_JS, RUNTIME_SHA256 } from './generated/runtime.js';

export { RUNTIME_SHA256 };

/** The policy written into every report file. */
export function reportCsp(scriptHash = RUNTIME_SHA256): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}'`,
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    "frame-src 'self' about: blob: data:",
    "child-src 'self' about: blob: data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ');
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export interface ReportHtmlOptions {
  /** Shown in the browser tab before the viewer starts. Default: from the report. */
  title?: string;
}

export function buildReportHtml(bundle: Bundle, opts: ReportHtmlOptions = {}): string {
  const title = opts.title ?? `Bug report: ${firstLine(summarize(bundle).title, 80)}`;
  const data = encodeBundleInline(bundle);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${reportCsp()}">`,
    '<meta name="referrer" content="no-referrer">',
    '<meta name="robots" content="noindex">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="generator" content="${escapeHtml(`${bundle.meta.generator.name} ${bundle.meta.generator.version}`)}">`,
    `<title>${escapeHtml(title)}</title>`,
    `<style>${RUNTIME_CSS}</style>`,
    '</head>',
    '<body data-state="loading">',
    '<div id="app"><noscript>This bug report needs JavaScript to show its replay and logs. The data is inside this file.</noscript></div>',
    `<script type="${EMBED_TYPE}" id="${EMBED_ID}">${data}</script>`,
    `<script>${RUNTIME_JS}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** A file name like reportthebug-localhost-cart-2026-12-24-1015.html */
export function reportFileName(bundle: Bundle, ext = 'html'): string {
  let page = 'page';
  try {
    const u = new URL(bundle.environment.url);
    page = `${u.hostname}${u.pathname}`;
  } catch {
    page = bundle.environment.url;
  }
  const slug = page.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase() || 'page';
  const d = new Date(bundle.meta.createdAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = Number.isNaN(d.getTime()) ? 'report' : `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  return `reportthebug-${slug}-${stamp}.${ext}`;
}
