/**
 * Pure helper functions for the report viewer runtime: search matching and
 * safe copy/export formats (cURL, fetch, HAR 1.2). Masked values stay masked.
 */
import type { Bundle, NetworkEntry } from 'reportthebug-capture-core';
import { toCurl, toFetchSnippet, toHar as buildHarLog } from '@reportthebug/report-tools';

export { toCurl };

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function toFetch(entry: NetworkEntry): string {
  return toFetchSnippet(entry);
}

export function toHar(bundle: Bundle): string {
  return JSON.stringify(buildHarLog(bundle), null, 2);
}

export function matchesSearch(parts: Array<string | number | undefined>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return parts.some((p) => p !== undefined && String(p).toLowerCase().includes(q));
}
