/**
 * Reading and writing bundles.
 *
 * Zip form (`.reportthebug.zip`): bundle.json plus screenshots as image files, for sharing and
 * for tools like test generators. Inline form: gzip plus base64, for embedding a bundle in
 * a single HTML file.
 */
import { gunzipSync, gzipSync, strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { parseBundle, type Bundle } from 'reportthebug-bundle-schema';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 that works the same in browsers, workers and Node. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i]! << 16;
    out += `${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}==`;
  } else if (rest === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out += `${B64[(n >> 18) & 63]!}${B64[(n >> 12) & 63]!}${B64[(n >> 6) & 63]!}=`;
  }
  return out;
}

const LOOKUP = (() => {
  const table = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) table[B64.charCodeAt(i)] = i;
  table['-'.charCodeAt(0)] = 62;
  table['_'.charCodeAt(0)] = 63;
  return table;
})();

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/_-]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = LOOKUP[clean.charCodeAt(i)]!;
    if (v < 0) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buffer >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

export function dataUrlToBytes(dataUrl: string): { mimeType: string; bytes: Uint8Array } {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('Not a data URL');
  const mimeType = match[1] ?? 'application/octet-stream';
  const bytes = match[2] ? base64ToBytes(match[3]!) : strToU8(decodeURIComponent(match[3]!));
  return { mimeType, bytes };
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Writes a bundle as a zip. `files` adds more entries, for example a video. */
export function encodeBundleZip(bundle: Bundle, files: Record<string, Uint8Array> = {}): Uint8Array {
  const copy = structuredCloneJson(bundle);
  const entries: Zippable = {};
  for (const shot of copy.screenshots) {
    if (shot.dataUrl) {
      const { bytes } = dataUrlToBytes(shot.dataUrl);
      const name = `screenshots/${shot.id}.${EXT[shot.mimeType] ?? 'png'}`;
      entries[name] = [bytes, { level: 0 }];
      shot.file = name;
      delete shot.dataUrl;
    }
  }
  entries['bundle.json'] = [strToU8(JSON.stringify(copy)), { level: 6 }];
  for (const [name, bytes] of Object.entries(files)) entries[name] = [bytes, { level: 0 }];
  return zipSync(entries);
}

/** Reads a zip bundle back, upgrading older formats. Screenshots get their data URLs back. */
export function decodeBundleZip(bytes: Uint8Array): { bundle: Bundle; files: Record<string, Uint8Array> } {
  const files = unzipSync(bytes);
  const json = files['bundle.json'];
  if (!json) throw new Error('This zip has no bundle.json, so it is not a capture bundle.');
  const bundle = parseBundle(JSON.parse(strFromU8(json)));
  for (const shot of bundle.screenshots) {
    if (!shot.dataUrl && shot.file && files[shot.file]) {
      shot.dataUrl = bytesToDataUrl(files[shot.file]!, shot.mimeType);
      delete shot.file;
    }
  }
  const rest: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) if (name !== 'bundle.json' && !name.startsWith('screenshots/')) rest[name] = data;
  return { bundle, files: rest };
}

/** gzip + base64, for embedding in a page. */
export function encodeBundleInline(bundle: Bundle): string {
  return bytesToBase64(gzipSync(strToU8(JSON.stringify(bundle)), { level: 9 }));
}

export function decodeBundleInline(text: string): Bundle {
  return parseBundle(JSON.parse(strFromU8(gunzipSync(base64ToBytes(text.trim())))));
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
