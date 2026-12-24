/**
 * Builds a bundle from captured events: cuts the time window, keeps a replay starting point,
 * folds repeated console lines, links requests to the step before them, masks everything
 * again and validates the result against the schema.
 */
import {
  CURRENT_SCHEMA_VERSION,
  parseBundle,
  type Bundle,
  type BundleInput,
  type ConsoleEntry,
  type DomEvent,
  type Environment,
  type LayoutIssue,
  type LayoutShift,
  type NetworkEntry,
  type NotCaptured,
  type Screenshot,
  type Step,
  type Video,
} from 'reportthebug-bundle-schema';
import { groupConsole } from './console.js';
import { trimDomEvents } from './dom.js';
import type { CapturedEvent, PageMarker } from './events.js';
import { DEFAULT_MASKING, MaskCounter, type MaskingOptions } from './mask.js';
import { maskBundle } from './redact.js';
import { makeId } from './util.js';

export interface AssembleOptions {
  kind: 'report' | 'recording';
  events: CapturedEvent[];
  environment: Environment;
  generator: { name: string; version: string };
  /** Keep only this many ms before `endAt`. Default: keep everything. */
  windowMs?: number;
  /** End of the bundle. Default: the last event. */
  endAt?: number;
  masking?: MaskingOptions;
  screenshots?: Screenshot[];
  video?: Video;
  layoutIssues?: LayoutIssue[];
  notCaptured?: NotCaptured[];
  title?: string;
  description?: string;
  timeOrigin?: number;
  /** Most console entries kept after folding. Default 2,000. */
  maxConsoleEntries?: number;
  extras?: Record<string, unknown>;
  /** ISO time stamp, for tests. Default now. */
  createdAt?: string;
}

/** The newer copy of a request wins (a fetch is emitted again once its body is read). */
function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) map.set(item.id, item);
  return Array.from(map.values());
}

export function assembleBundle(opts: AssembleOptions): Bundle {
  const masking = opts.masking ?? DEFAULT_MASKING;
  const events = [...opts.events].sort((a, b) => a.t - b.t);
  const lastT = events.length ? events[events.length - 1]!.t : Date.now();
  const endAt = opts.endAt ?? lastT;
  const start = opts.windowMs !== undefined ? endAt - opts.windowMs : events.length ? events[0]!.t : endAt;

  const steps: Step[] = [];
  const consoleEntries: ConsoleEntry[] = [];
  const network: NetworkEntry[] = [];
  const dom: DomEvent[] = [];
  const shifts: LayoutShift[] = [];
  const pages: PageMarker[] = [];
  for (const e of events) {
    if (e.t > endAt) continue;
    switch (e.kind) {
      case 'dom':
        dom.push(e.data);
        break;
      case 'step':
        if (e.t >= start) steps.push(e.data);
        break;
      case 'console':
        if ((e.data.lastT ?? e.t) >= start) consoleEntries.push(e.data);
        break;
      case 'network':
        if ((e.data.endT ?? e.t) >= start) network.push(e.data);
        break;
      case 'layout-shift':
        if (e.t >= start) shifts.push(e.data);
        break;
      case 'page':
        if (e.t >= start) pages.push(e.data);
        break;
    }
  }

  const keptDom = trimDomEvents(dom, start);
  const grouped = groupConsole(consoleEntries, { maxEntries: opts.maxConsoleEntries ?? 2000 });
  const requests = dedupeById(network).sort((a, b) => a.t - b.t);
  const sortedSteps = dedupeById(steps).sort((a, b) => a.t - b.t);
  for (const r of requests) {
    let latest: Step | undefined;
    for (const s of sortedSteps) {
      if (s.t <= r.t) latest = s;
      else break;
    }
    if (latest) r.stepId = latest.id;
  }

  const notCaptured: NotCaptured[] = [...(opts.notCaptured ?? [])];
  if (keptDom.length === 0) notCaptured.push({ what: 'replay', detail: 'No page snapshot was recorded in this time window, so there is no replay.' });
  if (grouped.dropped > 0) notCaptured.push({ what: 'console', detail: `${grouped.dropped} older console lines were left out to keep the report small.` });

  const startedAt = Math.min(
    endAt,
    ...[sortedSteps[0]?.t, grouped.entries[0]?.t, requests[0]?.t, keptDom[0]?.timestamp, shifts[0]?.t].filter((t): t is number => typeof t === 'number'),
  );

  const input: BundleInput = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: {
      id: makeId(opts.kind === 'report' ? 'r' : 'rec'),
      kind: opts.kind,
      createdAt: opts.createdAt ?? new Date().toISOString(),
      startedAt,
      endedAt: endAt,
      ...(opts.timeOrigin !== undefined ? { timeOrigin: opts.timeOrigin } : {}),
      generator: opts.generator,
      ...(opts.title ? { title: opts.title } : {}),
      ...(opts.description ? { description: opts.description } : {}),
      notCaptured,
    },
    environment: opts.environment,
    steps: sortedSteps,
    console: grouped.entries,
    network: requests,
    dom: keptDom,
    layoutShifts: shifts,
    layoutIssues: opts.layoutIssues ?? [],
    screenshots: opts.screenshots ?? [],
    ...(opts.video ? { video: opts.video } : {}),
    redaction: { maskInputs: masking.maskInputs, maskAllText: masking.maskAllText, maskedCount: 0, findings: [] },
    ...(opts.extras ? { extras: { ...opts.extras, pages } } : pages.length ? { extras: { pages } } : {}),
  };
  const bundle = parseBundle(input);
  return maskBundle(bundle, masking, new MaskCounter());
}
