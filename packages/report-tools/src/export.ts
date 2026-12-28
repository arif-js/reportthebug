/** Export helpers for captured network requests and HAR 1.2 files. */
import type { Bundle, NetworkEntry } from 'reportthebug-capture-core';

const sq = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/** Formats a captured network request as a POSIX shell curl command. Masked values stay masked. */
export function toCurl(entry: NetworkEntry): string {
  const parts = [`curl -X ${entry.method.toUpperCase()} ${sq(entry.url)}`];
  const headers = Object.entries(entry.requestHeaders).sort(([a], [b]) => a.localeCompare(b));
  for (const [k, v] of headers) {
    parts.push(`-H ${sq(`${k}: ${v}`)}`);
  }
  if (entry.requestBody?.text !== undefined) {
    parts.push(`--data-raw ${sq(entry.requestBody.text)}`);
  }
  return parts.join(' \\\n  ');
}

/** Formats a captured network request as a browser fetch call. Masked values stay masked. */
export function toFetchSnippet(entry: NetworkEntry): string {
  const options: { method: string; headers?: Record<string, string>; body?: string } = {
    method: entry.method.toUpperCase(),
  };
  if (Object.keys(entry.requestHeaders).length > 0) {
    options.headers = entry.requestHeaders;
  }
  if (entry.requestBody?.text !== undefined) {
    options.body = entry.requestBody.text;
  }
  return `fetch(${JSON.stringify(entry.url)}, ${JSON.stringify(options, null, 2)});`;
}

export interface HarNameValue {
  name: string;
  value: string;
}

export interface HarEntry {
  pageref: string;
  startedDateTime: string;
  time: number;
  request: {
    method: string;
    url: string;
    httpVersion: string;
    cookies: HarNameValue[];
    headers: HarNameValue[];
    queryString: HarNameValue[];
    headersSize: number;
    bodySize: number;
    postData?: { mimeType: string; text: string };
  };
  response: {
    status: number;
    statusText: string;
    httpVersion: string;
    cookies: HarNameValue[];
    headers: HarNameValue[];
    content: { size: number; mimeType: string; text?: string };
    redirectURL: string;
    headersSize: number;
    bodySize: number;
  };
  cache: Record<string, never>;
  timings: { send: number; wait: number; receive: number };
  _error?: string;
}

export interface HarLog {
  log: {
    version: '1.2';
    creator: { name: string; version: string };
    pages: Array<{
      startedDateTime: string;
      id: string;
      title: string;
      pageTimings: { onContentLoad: number; onLoad: number };
    }>;
    entries: HarEntry[];
  };
}

function parseQueryParams(rawUrl: string): HarNameValue[] {
  try {
    const out: HarNameValue[] = [];
    const u = new URL(rawUrl);
    u.searchParams.forEach((value, name) => {
      out.push({ name, value });
    });
    return out;
  } catch {
    return [];
  }
}

function toIsoDate(ms: number, fallback: string): string {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Converts a report bundle's network entries into a HAR 1.2 object. Masked values stay masked. */
export function toHar(bundle: Bundle): HarLog {
  const fallbackTime = bundle.meta.createdAt;
  const entries: HarEntry[] = bundle.network.map((n) => {
    const duration = Math.max(0, Math.round(n.durationMs ?? 0));
    const reqText = n.requestBody?.text;
    const resText = n.responseBody?.text;
    const reqBodySize = n.requestBody?.size ?? (reqText !== undefined ? utf8Length(reqText) : 0);
    const resContentSize = n.responseBody?.size ?? (resText !== undefined ? utf8Length(resText) : 0);
    const entry: HarEntry = {
      pageref: 'page_1',
      startedDateTime: toIsoDate(n.t, fallbackTime),
      time: duration,
      request: {
        method: n.method,
        url: n.url,
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: Object.entries(n.requestHeaders).map(([name, value]) => ({ name, value })),
        queryString: parseQueryParams(n.url),
        headersSize: -1,
        bodySize: reqBodySize,
        ...(reqText !== undefined
          ? {
              postData: {
                mimeType: n.requestBody?.mimeType ?? n.requestHeaders['content-type'] ?? 'text/plain',
                text: reqText,
              },
            }
          : {}),
      },
      response: {
        status: n.status ?? 0,
        statusText: n.statusText ?? n.error ?? '',
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: Object.entries(n.responseHeaders).map(([name, value]) => ({ name, value })),
        content: {
          size: resContentSize,
          mimeType: n.responseBody?.mimeType ?? n.responseHeaders['content-type'] ?? 'application/octet-stream',
          ...(resText !== undefined ? { text: resText } : {}),
        },
        redirectURL: '',
        headersSize: -1,
        bodySize: n.responseBody?.size ?? -1,
      },
      cache: {},
      timings: { send: -1, wait: duration, receive: -1 },
      ...(n.error ? { _error: n.error } : {}),
    };
    return entry;
  });

  return {
    log: {
      version: '1.2',
      creator: {
        name: bundle.meta.generator.name || 'reportthebug',
        version: bundle.meta.generator.version || '0.0.0',
      },
      pages: [
        {
          startedDateTime: fallbackTime,
          id: 'page_1',
          title: bundle.environment.title || bundle.environment.url,
          pageTimings: { onContentLoad: -1, onLoad: -1 },
        },
      ],
      entries,
    },
  };
}
