/**
 * Network capture: fetch, XMLHttpRequest and sendBeacon, plus the page's own document request
 * and any failed scripts, images or stylesheets from Resource Timing.
 *
 * Bodies are kept only for text and JSON under a size cap. Everything else keeps metadata only.
 * URLs, headers and bodies are masked before they are emitted.
 */
import type { BodyCapture, NetworkEntry } from 'reportthebug-bundle-schema';
import type { EventSink } from './events.js';
import { maskBodyText, maskHeaders, maskUrl, type MaskingOptions } from './mask.js';
import { makeId, now } from './util.js';

export interface NetworkCaptureOptions {
  /** Largest body kept, in bytes. Default 64 KB. */
  maxBodyBytes?: number;
  /** Capture request and response bodies at all. Default true. */
  captureBodies?: boolean;
  /** Give up waiting for a response body after this many ms. Default 10 seconds. */
  bodyTimeoutMs?: number;
  /** URLs that are never recorded (for example the extension's own calls). */
  ignoreUrl?: (url: string) => boolean;
  masking?: Pick<MaskingOptions, 'extraHeaders' | 'extraFields'>;
  /** Also watch Resource Timing for the document and failed resources. Default true. */
  resources?: boolean;
  clock?: () => number;
}

/** True for content types whose bodies are worth keeping as text. */
export function isTextualMime(mime: string | null | undefined): boolean {
  if (!mime) return false;
  const m = mime.toLowerCase().split(';')[0]!.trim();
  if (m === 'text/event-stream') return false;
  return (
    m.startsWith('text/') ||
    m.endsWith('+json') ||
    m.endsWith('+xml') ||
    m === 'application/json' ||
    m === 'application/xml' ||
    m === 'application/javascript' ||
    m === 'application/x-www-form-urlencoded' ||
    m === 'application/graphql' ||
    m === 'application/ld+json'
  );
}

function isJsonMime(mime: string | undefined): boolean {
  return !!mime && /json/i.test(mime);
}

/**
 * Decides what to keep of a body, given its text (if read), type and size.
 * Exported so the same rule applies to every source of bodies.
 */
export function captureBody(
  text: string | undefined,
  mimeType: string | undefined,
  size: number | undefined,
  maxBytes: number,
  masking: NetworkCaptureOptions['masking'] = {},
): BodyCapture {
  const base: Pick<BodyCapture, 'mimeType' | 'size'> = {
    ...(mimeType ? { mimeType } : {}),
    ...(size !== undefined ? { size } : {}),
  };
  if (size === 0 || text === '') return { kind: 'omitted', reason: 'empty', ...base };
  if (mimeType && !isTextualMime(mimeType)) return { kind: 'omitted', reason: 'binary', ...base };
  if (size !== undefined && size > maxBytes) return { kind: 'omitted', reason: 'too_large', ...base };
  if (text === undefined) return { kind: 'omitted', reason: 'not_captured', ...base };
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > maxBytes) return { kind: 'omitted', reason: 'too_large', ...base, size: bytes };
  const masked = maskBodyText(text, mimeType, masking);
  let kind: BodyCapture['kind'] = 'text';
  if (isJsonMime(mimeType)) kind = 'json';
  else if (!mimeType) {
    const trimmed = masked.trim();
    if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && isJsonText(trimmed)) kind = 'json';
  }
  return { kind, text: masked, ...base, size: bytes };
}

function isJsonText(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function headersToRecord(headers: Headers | Record<string, string> | [string, string][] | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof (headers as Headers).forEach === 'function' && !Array.isArray(headers)) {
    (headers as Headers).forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) out[k.toLowerCase()] = v;
    return out;
  }
  for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = String(v);
  return out;
}

function parseRawHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.trim().split(/[\r\n]+/)) {
    const idx = line.indexOf(':');
    if (idx > 0) out[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  return out;
}

/** Describes a request body without consuming it. */
function describeRequestBody(
  body: unknown,
  contentType: string | undefined,
  maxBytes: number,
  masking: NetworkCaptureOptions['masking'],
): BodyCapture | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return captureBody(body, contentType ?? guessMime(body), undefined, maxBytes, masking);
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return captureBody(body.toString(), 'application/x-www-form-urlencoded', undefined, maxBytes, masking);
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const parts: string[] = [];
    body.forEach((value, key) => {
      if (typeof value === 'string') parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
      else parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(`[file ${(value as File).name} ${(value as File).size} bytes]`)}`);
    });
    return captureBody(parts.join('&'), 'application/x-www-form-urlencoded', undefined, maxBytes, masking);
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return { kind: 'omitted', reason: isTextualMime(body.type) ? 'not_captured' : 'binary', size: body.size, ...(body.type ? { mimeType: body.type } : {}) };
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    return { kind: 'omitted', reason: 'binary', size: (body as ArrayBuffer).byteLength };
  }
  return { kind: 'omitted', reason: 'not_captured', ...(contentType ? { mimeType: contentType } : {}) };
}

function guessMime(text: string): string | undefined {
  const t = text.trim();
  if ((t.startsWith('{') || t.startsWith('[')) && isJsonText(t)) return 'application/json';
  return undefined;
}

/** Reads at most maxBytes + 1 bytes of a response body without waiting forever. */
async function readLimited(res: Response, maxBytes: number, timeoutMs: number): Promise<{ text?: string; size?: number; tooLarge: boolean }> {
  if (!res.body) {
    const text = await withTimeout(res.text(), timeoutMs);
    return { text, size: text === undefined ? undefined : new TextEncoder().encode(text).length, tooLarge: false };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;
  try {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        void reader.cancel();
        return { tooLarge: false };
      }
      const result = await withTimeout(reader.read(), remaining);
      if (!result) {
        void reader.cancel();
        return { tooLarge: false };
      }
      if (result.done) break;
      chunks.push(result.value);
      total += result.value.byteLength;
      if (total > maxBytes) {
        void reader.cancel();
        return { size: total, tooLarge: true };
      }
    }
  } catch {
    return { tooLarge: false };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { text: new TextDecoder().decode(merged), size: total, tooLarge: false };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function absoluteUrl(win: Window, url: string): string {
  try {
    return new URL(url, win.location.href).href;
  } catch {
    return url;
  }
}

/**
 * Patches fetch, XMLHttpRequest and sendBeacon in the given window. Returns a function that undoes it.
 * Install it at document start in the page's own world so first load requests are caught.
 */
export function installNetworkCapture(win: Window & typeof globalThis, emit: EventSink, opts: NetworkCaptureOptions = {}): () => void {
  const maxBytes = opts.maxBodyBytes ?? 64 * 1024;
  const captureBodies = opts.captureBodies ?? true;
  const bodyTimeout = opts.bodyTimeoutMs ?? 10_000;
  const masking = opts.masking ?? {};
  const clock = opts.clock ?? (() => now(win.performance));
  const ignore = opts.ignoreUrl ?? (() => false);
  const undo: Array<() => void> = [];

  const send = (entry: NetworkEntry) => {
    try {
      emit({ kind: 'network', t: entry.t, data: entry });
    } catch {
      // never break the page
    }
  };

  // fetch
  const originalFetch = win.fetch;
  if (typeof originalFetch === 'function') {
    const patchedFetch = async function patchedFetch(this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const t = clock();
      let rawUrl = '';
      let method = 'GET';
      let reqHeaders: Record<string, string> = {};
      let reqBody: BodyCapture | undefined;
      try {
        if (typeof input === 'string') rawUrl = input;
        else if (input instanceof URL) rawUrl = input.href;
        else if (input && typeof (input as Request).url === 'string') {
          rawUrl = (input as Request).url;
          method = (input as Request).method || method;
          reqHeaders = headersToRecord((input as Request).headers);
        }
        if (init?.method) method = init.method;
        if (init?.headers) reqHeaders = { ...reqHeaders, ...headersToRecord(init.headers as Headers) };
        if (captureBodies && init?.body !== undefined) reqBody = describeRequestBody(init.body, reqHeaders['content-type'], maxBytes, masking);
        else if (captureBodies && input && typeof input === 'object' && 'body' in input && (input as Request).body) {
          reqBody = { kind: 'omitted', reason: 'not_captured' };
        }
      } catch {
        // keep going with what we have
      }
      const url = absoluteUrl(win, rawUrl);
      if (ignore(url)) return originalFetch.call(this, input, init);
      const id = makeId('n');
      const base: NetworkEntry = {
        id,
        t,
        type: 'fetch',
        method: method.toUpperCase(),
        url: maskUrl(url, masking),
        requestHeaders: maskHeaders(reqHeaders, masking),
        responseHeaders: {},
        ...(reqBody ? { requestBody: reqBody } : {}),
      };
      let res: Response;
      try {
        res = await originalFetch.call(this, input, init);
      } catch (err) {
        const endT = clock();
        send({ ...base, endT, durationMs: Math.max(0, endT - t), error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
        throw err;
      }
      const endT = clock();
      const resHeaders = headersToRecord(res.headers);
      const mime = resHeaders['content-type'];
      const lenHeader = resHeaders['content-length'];
      const declaredSize = lenHeader !== undefined && /^\d+$/.test(lenHeader) ? Number(lenHeader) : undefined;
      const entry: NetworkEntry = {
        ...base,
        endT,
        durationMs: Math.max(0, endT - t),
        status: res.status,
        statusText: res.statusText,
        responseHeaders: maskHeaders(resHeaders, masking),
      };
      if (!captureBodies || res.type === 'opaque' || res.type === 'opaqueredirect') {
        send({ ...entry, responseBody: { kind: 'omitted', reason: 'not_captured', ...(mime ? { mimeType: mime } : {}) } });
        return res;
      }
      if (mime && !isTextualMime(mime)) {
        send({ ...entry, responseBody: captureBody(undefined, mime, declaredSize, maxBytes, masking) });
        return res;
      }
      if (declaredSize !== undefined && declaredSize > maxBytes) {
        send({ ...entry, responseBody: captureBody(undefined, mime, declaredSize, maxBytes, masking) });
        return res;
      }
      let clone: Response | undefined;
      try {
        clone = res.clone();
      } catch {
        clone = undefined;
      }
      if (!clone) {
        send({ ...entry, responseBody: { kind: 'omitted', reason: 'unreadable' } });
        return res;
      }
      void readLimited(clone, maxBytes, bodyTimeout)
        .then((read) => {
          const body = read.tooLarge
            ? captureBody(undefined, mime, read.size, maxBytes, masking)
            : captureBody(read.text, mime, read.size ?? declaredSize, maxBytes, masking);
          send({ ...entry, responseBody: body });
        })
        .catch(() => send({ ...entry, responseBody: { kind: 'omitted', reason: 'unreadable' } }));
      return res;
    };
    win.fetch = patchedFetch as typeof win.fetch;
    undo.push(() => {
      win.fetch = originalFetch;
    });
  }

  // XMLHttpRequest
  const XHR = win.XMLHttpRequest;
  if (typeof XHR === 'function') {
    const proto = XHR.prototype;
    const originalOpen = proto.open;
    const originalSend = proto.send;
    const originalSetHeader = proto.setRequestHeader;
    type Tracked = { method: string; url: string; headers: Record<string, string>; t?: number };
    const tracked = new WeakMap<XMLHttpRequest, Tracked>();

    proto.open = function patchedOpen(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
      try {
        tracked.set(this, { method: String(method).toUpperCase(), url: absoluteUrl(win, String(url)), headers: {} });
      } catch {
        // ignore
      }
      return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof proto.open;

    proto.setRequestHeader = function patchedSetHeader(this: XMLHttpRequest, name: string, value: string) {
      const info = tracked.get(this);
      if (info) info.headers[name.toLowerCase()] = value;
      return originalSetHeader.call(this, name, value);
    };

    proto.send = function patchedSend(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const info = tracked.get(this);
      if (info && !ignore(info.url)) {
        const t = clock();
        info.t = t;
        const reqBody = captureBodies && body !== undefined && body !== null && !(typeof Document !== 'undefined' && body instanceof Document)
          ? describeRequestBody(body, info.headers['content-type'], maxBytes, masking)
          : undefined;
        const xhr = this;
        const done = () => {
          xhr.removeEventListener('loadend', done);
          try {
            const endT = clock();
            const resHeaders = parseRawHeaders(xhr.getAllResponseHeaders() || '');
            const mime = resHeaders['content-type'];
            let responseBody: BodyCapture | undefined;
            if (captureBodies) {
              const rt = xhr.responseType;
              if (rt === '' || rt === 'text') {
                let text: string | undefined;
                try {
                  text = xhr.responseText;
                } catch {
                  text = undefined;
                }
                responseBody = captureBody(text, mime, text === undefined ? undefined : new TextEncoder().encode(text).length, maxBytes, masking);
              } else if (rt === 'json') {
                const text = xhr.response === null ? undefined : JSON.stringify(xhr.response);
                responseBody = captureBody(text, mime ?? 'application/json', undefined, maxBytes, masking);
              } else {
                responseBody = { kind: 'omitted', reason: 'binary', ...(mime ? { mimeType: mime } : {}) };
              }
            }
            const failed = xhr.status === 0;
            send({
              id: makeId('n'),
              t,
              endT,
              durationMs: Math.max(0, endT - t),
              type: 'xhr',
              method: info.method,
              url: maskUrl(info.url, masking),
              requestHeaders: maskHeaders(info.headers, masking),
              responseHeaders: maskHeaders(resHeaders, masking),
              ...(failed ? { error: 'Network error (no response)' } : { status: xhr.status, statusText: xhr.statusText }),
              ...(reqBody ? { requestBody: reqBody } : {}),
              ...(responseBody && !failed ? { responseBody } : {}),
            });
          } catch {
            // ignore
          }
        };
        xhr.addEventListener('loadend', done);
      }
      return originalSend.call(this, body);
    };

    undo.push(() => {
      proto.open = originalOpen;
      proto.send = originalSend;
      proto.setRequestHeader = originalSetHeader;
    });
  }

  // sendBeacon
  const nav = win.navigator as Navigator | undefined;
  if (nav && typeof nav.sendBeacon === 'function') {
    const originalBeacon = nav.sendBeacon;
    nav.sendBeacon = function patchedBeacon(this: Navigator, url: string | URL, data?: BodyInit | null) {
      const result = originalBeacon.call(this, url, data);
      try {
        const abs = absoluteUrl(win, String(url));
        if (!ignore(abs)) {
          const t = clock();
          const reqBody = captureBodies && data ? describeRequestBody(data, undefined, maxBytes, masking) : undefined;
          send({
            id: makeId('n'),
            t,
            type: 'beacon',
            method: 'POST',
            url: maskUrl(abs, masking),
            requestHeaders: {},
            responseHeaders: {},
            ...(reqBody ? { requestBody: reqBody } : {}),
            ...(result ? {} : { error: 'The browser refused to queue the beacon' }),
          });
        }
      } catch {
        // ignore
      }
      return result;
    };
    undo.push(() => {
      nav.sendBeacon = originalBeacon;
    });
  }

  // Resource Timing: the document itself and failed scripts, images and stylesheets.
  if ((opts.resources ?? true) && typeof win.PerformanceObserver === 'function') {
    const origin = win.performance?.timeOrigin ?? 0;
    const onEntry = (e: PerformanceResourceTiming & { responseStatus?: number }) => {
      if (e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest' || e.initiatorType === 'beacon') return;
      const isDocument = e.entryType === 'navigation';
      const status = typeof e.responseStatus === 'number' && e.responseStatus > 0 ? e.responseStatus : undefined;
      if (!isDocument && (status === undefined || status < 400)) return;
      if (ignore(e.name)) return;
      // The browser asks for a favicon on its own; a missing one is not the page's bug.
      if (!isDocument && /\/favicon\.ico(\?|$)/i.test(e.name)) return;
      const t = Math.round((origin + e.startTime) * 10) / 10;
      send({
        id: makeId('n'),
        t,
        endT: Math.round((origin + e.responseEnd) * 10) / 10,
        durationMs: Math.max(0, e.duration),
        type: isDocument ? 'document' : 'resource',
        method: 'GET',
        url: maskUrl(e.name, masking),
        requestHeaders: {},
        responseHeaders: {},
        ...(status !== undefined ? { status } : {}),
        ...(e.transferSize !== undefined ? {} : {}),
      });
    };
    try {
      const observer = new win.PerformanceObserver((list) => {
        for (const e of list.getEntries()) onEntry(e as PerformanceResourceTiming);
      });
      try {
        observer.observe({ type: 'resource', buffered: true });
      } catch {
        // not supported
      }
      try {
        observer.observe({ type: 'navigation', buffered: true });
      } catch {
        // not supported
      }
      undo.push(() => observer.disconnect());
    } catch {
      // PerformanceObserver not usable here
    }
  }

  return () => {
    for (const fn of undo.reverse()) fn();
  };
}
