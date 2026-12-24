/**
 * Finds source maps for minified stack frames in the user's repo, on disk only. Nothing is ever
 * fetched over the network, and no file outside the repo root is read.
 */
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RawSourceMap } from 'source-map-js';
import { z } from 'zod';
import type { SourceMapLoader } from '@reportthebug/report-tools';

const SKIP_ALWAYS = new Set(['.git', '.hg', '.svn']);
const MAX_INDEX_FILES = 100_000;
const MAX_DEPTH = 20;
const MAX_MAP_BYTES = 50 * 1024 * 1024;
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;

const RawMapSchema = z.looseObject({
  version: z.union([z.number(), z.string()]),
  sources: z.array(z.string().nullable()),
  mappings: z.string(),
  names: z.array(z.string()).optional(),
  sourceRoot: z.string().optional(),
  sourcesContent: z.array(z.string().nullable()).optional(),
  file: z.string().optional(),
});

interface FileIndex {
  /** Files by name, outside node_modules. */
  main: Map<string, string[]>;
  /** Files by name, inside node_modules. Used only when main has no match. */
  vendor: Map<string, string[]>;
}

export interface RepoSourceMapLoader extends SourceMapLoader {
  /** Map files used so far, relative to the repo root. */
  readonly mapsUsed: string[];
}

function toPosix(p: string): string {
  return sep === '\\' ? p.split('\\').join('/') : p;
}

function inside(root: string, p: string): boolean {
  const rel = relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

function isIndexed(name: string): boolean {
  return /\.(?:map|js|mjs|cjs|jsx)$/i.test(name);
}

async function buildIndex(root: string): Promise<FileIndex> {
  const index: FileIndex = { main: new Map(), vendor: new Map() };
  let count = 0;
  const visit = async (dir: string, depth: number, vendor: boolean): Promise<void> => {
    if (count >= MAX_INDEX_FILES || depth > MAX_DEPTH) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (count >= MAX_INDEX_FILES) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_ALWAYS.has(entry.name)) continue;
        await visit(full, depth + 1, vendor || entry.name === 'node_modules');
      } else if (entry.isFile() && isIndexed(entry.name)) {
        count++;
        const map = vendor ? index.vendor : index.main;
        const list = map.get(entry.name);
        if (list) list.push(full);
        else map.set(entry.name, [full]);
      }
    }
  };
  await visit(root, 0, false);
  return index;
}

/** The URL's path split into segments, without query or hash. */
function urlSegments(fileUrl: string): string[] {
  let path = fileUrl;
  try {
    path = new URL(fileUrl).pathname;
  } catch {
    path = fileUrl.replace(/[?#].*$/, '');
  }
  return path
    .split(/[\\/]/)
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}

/** How many trailing path segments match, so dist/assets/app.js beats other/app.js for /assets/app.js. */
function suffixScore(candidate: string, segments: string[]): number {
  const parts = candidate.split(/[\\/]/).filter(Boolean);
  let score = 0;
  for (let i = 1; i <= Math.min(parts.length, segments.length); i++) {
    if (parts[parts.length - i] === segments[segments.length - i]) score++;
    else break;
  }
  return score;
}

function best(candidates: string[] | undefined, segments: string[], stripExt = ''): string | undefined {
  if (!candidates?.length) return undefined;
  return [...candidates].sort((a, b) => {
    const sa = suffixScore(stripExt ? a.slice(0, -stripExt.length) : a, segments);
    const sb = suffixScore(stripExt ? b.slice(0, -stripExt.length) : b, segments);
    return sb - sa || a.length - b.length || a.localeCompare(b);
  })[0];
}

const MAPPING_URL = /[#@]\s*sourceMappingURL=([^\s'"*]+)/g;

/** Reads the map a script points to with a sourceMappingURL comment. Only data URLs and local files. */
async function mapFromComment(root: string, jsPath: string): Promise<{ text: string; path: string } | undefined> {
  const js = await readFile(jsPath, 'utf8');
  const all = Array.from(js.matchAll(MAPPING_URL));
  const ref = all[all.length - 1]?.[1];
  if (!ref) return undefined;
  if (ref.startsWith('data:')) {
    const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(ref);
    if (!m) return undefined;
    const text = m[1] ? Buffer.from(m[2]!, 'base64').toString('utf8') : decodeURIComponent(m[2]!);
    return { text, path: jsPath };
  }
  // Remote maps are never fetched.
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//')) return undefined;
  let decoded = ref;
  try {
    decoded = decodeURIComponent(ref);
  } catch {}
  const mapPath = resolve(dirname(jsPath), decoded.replace(/[?#].*$/, ''));
  if (!inside(root, mapPath) || !(await isFile(mapPath))) return undefined;
  return { text: await readFile(mapPath, 'utf8'), path: mapPath };
}

/** Where a source named in a map lives on disk, when it is inside the repo. */
async function sourceOnDisk(root: string, mapDir: string, source: string, sourceRoot: string | undefined): Promise<{ display: string; disk?: string }> {
  let src = source;
  if (sourceRoot && !/^[a-z][a-z0-9+.-]*:/i.test(sourceRoot) && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !isAbsolute(src)) src = join(sourceRoot, src);
  const tries: string[] = [];
  let fallback: string;
  if (/^file:\/\//i.test(src)) {
    try {
      const p = fileURLToPath(src);
      tries.push(p);
      fallback = p;
    } catch {
      fallback = src;
    }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(src)) {
    // Bundler URLs like webpack://app/./src/cart.ts: keep the path after the host.
    const rest = src.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*\//i, '').replace(/^(?:\.\/)+/, '');
    tries.push(resolve(root, rest), resolve(mapDir, rest));
    fallback = rest;
  } else {
    const p = resolve(mapDir, src);
    tries.push(p, resolve(root, src.replace(/^(?:\.\.?\/)+/, '')));
    fallback = inside(root, p) ? toPosix(relative(root, p)) : src;
  }
  for (const p of tries) {
    if (inside(root, p) && (await isFile(p))) return { display: toPosix(relative(root, p)), disk: p };
  }
  // When the repo was opened through a link, a bundler may have written the real path into the map.
  const realRoot = await realpath(root).catch(() => root);
  for (const p of tries) {
    const real = await realpath(p).catch(() => undefined);
    if (real && inside(realRoot, real) && (await isFile(real))) return { display: toPosix(relative(realRoot, real)), disk: real };
  }
  return { display: toPosix(fallback) };
}

/**
 * A loader that looks for a frame's source map under `repoRoot`: first a `<name>.map` file whose
 * name matches the last path segment of the frame's URL (outside node_modules first), then the
 * `sourceMappingURL` comment of a matching script. Map sources are rewritten to paths relative to
 * the repo root, and source files on disk fill in snippets when the map has no sourcesContent.
 */
export function createRepoSourceMapLoader(repoRoot: string): RepoSourceMapLoader {
  const root = resolve(repoRoot);
  let indexPromise: Promise<FileIndex> | undefined;
  const mapsUsed: string[] = [];

  const loader = async (fileUrl: string) => {
    const segments = urlSegments(fileUrl);
    const name = segments[segments.length - 1];
    if (!name) return undefined;
    indexPromise ??= buildIndex(root);
    const index = await indexPromise;

    let found: { text: string; path: string } | undefined;
    const mapPath = best(index.main.get(`${name}.map`), segments, '.map') ?? best(index.vendor.get(`${name}.map`), segments, '.map');
    if (mapPath) {
      const info = await stat(mapPath);
      if (info.size <= MAX_MAP_BYTES) found = { text: await readFile(mapPath, 'utf8'), path: mapPath };
    }
    if (!found) {
      const jsPath = best(index.main.get(name), segments) ?? best(index.vendor.get(name), segments);
      if (jsPath) found = await mapFromComment(root, jsPath);
    }
    if (!found) return undefined;

    let parsed: z.infer<typeof RawMapSchema>;
    try {
      parsed = RawMapSchema.parse(JSON.parse(found.text));
    } catch {
      return undefined;
    }
    const mapDir = dirname(found.path);
    const sources: Record<string, string> = {};
    const names: string[] = [];
    for (let i = 0; i < parsed.sources.length; i++) {
      const original = parsed.sources[i] ?? '';
      const where = await sourceOnDisk(root, mapDir, original, parsed.sourceRoot);
      names.push(where.display);
      if (where.disk && typeof parsed.sourcesContent?.[i] !== 'string') {
        try {
          if ((await stat(where.disk)).size <= MAX_SOURCE_BYTES) sources[where.display] = await readFile(where.disk, 'utf8');
        } catch {}
      }
    }
    const rel = toPosix(relative(root, found.path));
    if (!mapsUsed.includes(rel)) mapsUsed.push(rel);
    const { sourceRoot: _drop, ...rest } = parsed;
    const map = { ...rest, version: String(parsed.version), sources: names } as unknown as RawSourceMap;
    return { map, sources };
  };
  return Object.assign(loader, { mapsUsed });
}
