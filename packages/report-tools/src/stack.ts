/**
 * Stack traces: parse Chrome, Firefox and Safari frames, and map minified frames back to the
 * original file and line with source maps.
 */
import { SourceMapConsumer, type RawSourceMap } from 'source-map-js';

export interface StackFrame {
  fn?: string;
  file: string;
  line: number;
  column: number;
}

export interface MappedFrame extends StackFrame {
  /** The original position, when a source map was found. */
  original?: { file: string; line: number; column: number; fn?: string; snippet?: string };
}

const CHROME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO = /^\s*(?:(.*?)@)?(.+?):(\d+):(\d+)\s*$/;

export function parseStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split('\n')) {
    const m = CHROME.exec(line) ?? (line.includes('@') || /^\S+:\d+:\d+$/.test(line.trim()) ? GECKO.exec(line) : null);
    if (!m) continue;
    const [, fn, file, l, c] = m;
    if (!file || file === 'native' || file.startsWith('<anonymous>')) continue;
    frames.push({ ...(fn && fn.trim() ? { fn: fn.trim() } : {}), file: file.replace(/^async /, ''), line: Number(l), column: Number(c) });
  }
  return frames;
}

/** Loads the source map for a script URL; return undefined when there is none. */
export type SourceMapLoader = (fileUrl: string) => Promise<{ map: RawSourceMap; sources?: Record<string, string> } | undefined>;

export async function mapFrames(frames: StackFrame[], load: SourceMapLoader): Promise<MappedFrame[]> {
  const cache = new Map<string, Promise<{ consumer: SourceMapConsumer; sources?: Record<string, string> } | undefined>>();
  const out: MappedFrame[] = [];
  for (const frame of frames) {
    if (!cache.has(frame.file)) {
      cache.set(
        frame.file,
        load(frame.file)
          .then((r) => (r ? { consumer: new SourceMapConsumer(r.map), ...(r.sources ? { sources: r.sources } : {}) } : undefined))
          .catch(() => undefined),
      );
    }
    const entry = await cache.get(frame.file);
    if (!entry) {
      out.push(frame);
      continue;
    }
    // Stack columns are 1 based; source-map-js wants 0 based columns.
    const pos = entry.consumer.originalPositionFor({ line: frame.line, column: Math.max(0, frame.column - 1) });
    if (pos.source && pos.line) {
      const content = entry.consumer.sourceContentFor(pos.source, true) ?? entry.sources?.[pos.source] ?? undefined;
      const snippet = content ? content.split('\n')[pos.line - 1]?.trim() : undefined;
      out.push({
        ...frame,
        original: {
          file: pos.source,
          line: pos.line,
          column: (pos.column ?? 0) + 1,
          ...(pos.name ? { fn: pos.name } : {}),
          ...(snippet ? { snippet } : {}),
        },
      });
    } else {
      out.push(frame);
    }
  }
  return out;
}

export function formatFrame(f: MappedFrame): string {
  if (f.original) return `${f.original.file}:${f.original.line}:${f.original.column}${f.original.fn ? ` (${f.original.fn})` : f.fn ? ` (${f.fn})` : ''}`;
  return `${f.file}:${f.line}:${f.column}${f.fn ? ` (${f.fn})` : ''}`;
}
