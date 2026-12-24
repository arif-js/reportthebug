/**
 * Finding and opening report files: `*.html` reports, `*.reportthebug.zip` bundles and bundle
 * `*.json` files. Reports are cached by path, size and modified time.
 */
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Bundle } from 'reportthebug-capture-core';
import { EMBED_ID, loadReport, summarize, type ReportFormat } from '@reportthebug/report-tools';

export interface LoadedReport {
  /** Absolute path of the file. */
  path: string;
  /** Path as shown to the agent: relative to the working directory when inside it. */
  displayPath: string;
  bundle: Bundle;
  format: ReportFormat;
  files: Record<string, Uint8Array>;
}

export interface ReportListEntry {
  path: string;
  id?: string;
  title?: string;
  page?: string;
  createdAt?: string;
  errorCount?: number;
  failedRequestCount?: number;
  format?: ReportFormat;
  sizeKB: number;
  modifiedAt: string;
  /** Set when the file looks like a report but could not be read. */
  error?: string;
}

/** Folder names never searched. */
const SKIP_DIRS = new Set(['node_modules', '.git']);
/** Default folder for saved reports, searched next to the working directory. */
export const REPORTS_FOLDER = 'reportthebug-reports';
const MAX_DEPTH = 2;
const MAX_FILES = 2000;
/** Larger files are listed with an error instead of being read. */
export const MAX_REPORT_BYTES = 200 * 1024 * 1024;

export class ReportError extends Error {
  override name = 'ReportError';
}

function toPosix(p: string): string {
  return sep === '\\' ? p.split('\\').join('/') : p;
}

function shortMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const oneLine = raw.replace(/\s+/g, ' ').trim();
  return oneLine.length > 300 ? `${oneLine.slice(0, 299)}…` : oneLine;
}

/** True for names that may be reports. JSON and HTML files are checked again by content. */
function isCandidateName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.reportthebug.zip') || lower.endsWith('.json') || lower.endsWith('.html') || lower.endsWith('.htm');
}

async function readHead(path: string, bytes: number): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

/** Quick content check, so package.json or an ordinary web page is not listed as a broken report. */
async function looksLikeReport(path: string, size: number): Promise<boolean> {
  const lower = path.toLowerCase();
  if (lower.endsWith('.reportthebug.zip') || lower.endsWith('.reportthebug.json') || lower.endsWith('.reportthebug.html')) return true;
  if (lower.endsWith('.json')) return /"schemaVersion"\s*:/.test(await readHead(path, 4096));
  if (size > MAX_REPORT_BYTES) return false;
  // The bundle is embedded near the end of a report page, after the viewer, so read it all.
  return (await readFile(path, 'utf8')).includes(`id="${EMBED_ID}"`);
}

export class ReportStore {
  private cache = new Map<string, { size: number; mtimeMs: number; report: LoadedReport }>();

  constructor(readonly cwd: string) {}

  display(path: string): string {
    const rel = relative(this.cwd, path);
    if (rel === '') return '.';
    if (!rel.startsWith('..') && !isAbsolute(rel)) return toPosix(rel);
    return toPosix(path);
  }

  /** Opens a report file. Throws a ReportError with a clear message when it cannot be read. */
  async load(path: string): Promise<LoadedReport> {
    const abs = resolve(this.cwd, path);
    let info;
    try {
      info = await stat(abs);
    } catch {
      throw new ReportError(`No report found at ${this.display(abs)}.`);
    }
    if (!info.isFile()) throw new ReportError(`${this.display(abs)} is a folder, not a report file. Use list_reports to see the reports in it.`);
    const cached = this.cache.get(abs);
    if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) return cached.report;
    if (info.size > MAX_REPORT_BYTES) throw new ReportError(`Could not read the report at ${this.display(abs)}: the file is larger than ${MAX_REPORT_BYTES / 1024 / 1024} MB.`);
    let report: LoadedReport;
    try {
      const data = new Uint8Array(await readFile(abs));
      const { bundle, format, files } = loadReport(data);
      report = { path: abs, displayPath: this.display(abs), bundle, format, files };
    } catch (err) {
      throw new ReportError(`Could not read the report at ${this.display(abs)}: ${shortMessage(err)}`);
    }
    this.cache.set(abs, { size: info.size, mtimeMs: info.mtimeMs, report });
    return report;
  }

  /** The folders searched when list_reports gets no folder. */
  async defaultFolders(): Promise<string[]> {
    const folders = [this.cwd];
    const extra = join(this.cwd, REPORTS_FOLDER);
    try {
      if ((await stat(extra)).isDirectory()) folders.push(extra);
    } catch {}
    return folders;
  }

  /** Report files under the folders, up to two levels deep, skipping node_modules and .git. */
  async findFiles(folders: string[]): Promise<{ files: { path: string; size: number; mtimeMs: number }[]; truncated: boolean }> {
    const seen = new Set<string>();
    const files: { path: string; size: number; mtimeMs: number }[] = [];
    let truncated = false;
    const visit = async (dir: string, depth: number): Promise<void> => {
      if (truncated) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth < MAX_DEPTH && !SKIP_DIRS.has(entry.name)) await visit(full, depth + 1);
          continue;
        }
        if (!entry.isFile() || !isCandidateName(entry.name) || seen.has(full)) continue;
        if (files.length >= MAX_FILES) {
          truncated = true;
          return;
        }
        try {
          const info = await stat(full);
          if (await looksLikeReport(full, info.size)) {
            seen.add(full);
            files.push({ path: full, size: info.size, mtimeMs: info.mtimeMs });
          }
        } catch {}
      }
    };
    for (const folder of folders) await visit(folder, 0);
    return { files, truncated };
  }

  async list(opts: { folder?: string; limit?: number } = {}): Promise<{ searched: string[]; reports: ReportListEntry[]; total: number; truncated: boolean }> {
    let folders: string[];
    if (opts.folder) {
      const abs = resolve(this.cwd, opts.folder);
      let ok = false;
      try {
        ok = (await stat(abs)).isDirectory();
      } catch {}
      if (!ok) throw new ReportError(`The folder ${this.display(abs)} does not exist.`);
      folders = [abs];
    } else {
      folders = await this.defaultFolders();
    }
    const found = await this.findFiles(folders);
    const entries: { entry: ReportListEntry; sortKey: number }[] = [];
    for (const file of found.files) {
      const base: ReportListEntry = { path: this.display(file.path), sizeKB: Math.ceil(file.size / 1024), modifiedAt: new Date(file.mtimeMs).toISOString() };
      try {
        const report = await this.load(file.path);
        const s = summarize(report.bundle);
        entries.push({
          entry: { ...base, id: s.id, title: s.title, page: s.page, createdAt: s.createdAt, errorCount: s.errorCount, failedRequestCount: s.failedRequestCount, format: report.format },
          sortKey: Date.parse(s.createdAt) || file.mtimeMs,
        });
      } catch (err) {
        const message = shortMessage(err).replace(/^Could not read the report at .+?: /, '');
        entries.push({ entry: { ...base, error: message }, sortKey: file.mtimeMs });
      }
    }
    entries.sort((a, b) => b.sortKey - a.sortKey || a.entry.path.localeCompare(b.entry.path));
    const limit = opts.limit ?? 50;
    return {
      searched: folders.map((f) => this.display(f)),
      reports: entries.slice(0, limit).map((e) => e.entry),
      total: entries.length,
      truncated: found.truncated || entries.length > limit,
    };
  }

  /** Opens a report by path (relative to the working directory), file name or report id. */
  async resolve(ref: string): Promise<LoadedReport> {
    const trimmed = ref.trim();
    if (!trimmed) throw new ReportError('Pass a report: a file path or an id from list_reports.');
    const abs = resolve(this.cwd, trimmed);
    let exists = false;
    try {
      exists = (await stat(abs)).isFile();
    } catch {}
    if (exists) return this.load(abs);
    const { files } = await this.findFiles(await this.defaultFolders());
    const byName = files.filter((f) => basename(f.path) === trimmed);
    if (byName.length === 1) return this.load(byName[0]!.path);
    for (const file of files) {
      try {
        const report = await this.load(file.path);
        if (report.bundle.meta.id === trimmed) return report;
      } catch {}
    }
    throw new ReportError(`No report found for "${trimmed}". Pass a file path (relative to ${toPosix(this.cwd)}) or an id from list_reports.`);
  }
}
