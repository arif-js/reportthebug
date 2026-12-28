/**
 * Opens a report from any of its forms: the single HTML file, a zip bundle or bundle JSON.
 * Kept in capture-core so tools built on top (such as test generators) can read reports directly.
 */
import { parseBundle, type Bundle } from 'reportthebug-bundle-schema';
import { decodeBundleInline, decodeBundleZip } from './bundle-io.js';

/** id of the script element that carries the compressed bundle inside a report file. */
export const EMBED_ID = 'reportthebug-data';
/** Its type: not JavaScript, so browsers never run it. */
export const EMBED_TYPE = 'application/x-reportthebug+gzip';

export type ReportFormat = 'html' | 'zip' | 'json';

export interface LoadedReportFile {
  bundle: Bundle;
  format: ReportFormat;
  files: Record<string, Uint8Array>;
}

export function detectFormat(data: Uint8Array | string): ReportFormat {
  if (typeof data !== 'string') {
    if (data[0] === 0x50 && data[1] === 0x4b) return 'zip';
    data = new TextDecoder().decode(data.subarray(0, 4096));
  }
  const head = data.trimStart().slice(0, 200).toLowerCase();
  if (head.startsWith('<!doctype') || head.startsWith('<html') || head.includes(`id="${EMBED_ID}"`)) return 'html';
  return 'json';
}

/** Pulls the embedded bundle out of a report HTML file. */
export function extractEmbedded(html: string): string {
  const re = new RegExp(`<script[^>]*id="${EMBED_ID}"[^>]*>([^<]*)</script>`, 'i');
  const match = re.exec(html);
  if (!match) throw new Error('This HTML file has no embedded bug report.');
  return match[1]!;
}

/** Opens a report from HTML bytes/string, zip bytes, JSON bytes/string, or a parsed object. */
export function readReportFile(data: Uint8Array | string | object): LoadedReportFile {
  if (typeof data === 'object' && !(data instanceof Uint8Array)) return { bundle: parseBundle(data), format: 'json', files: {} };
  const format = detectFormat(data);
  if (format === 'zip') {
    const { bundle, files } = decodeBundleZip(data as Uint8Array);
    return { bundle, format, files };
  }
  const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
  if (format === 'html') return { bundle: decodeBundleInline(extractEmbedded(text)), format, files: {} };
  return { bundle: parseBundle(JSON.parse(text)), format, files: {} };
}
