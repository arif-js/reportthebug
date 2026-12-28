/**
 * Questions about a report, answered with plain rules (no AI): the summary, the errors, the
 * failed or slow requests, the timeline around a moment and a ranked list of suspects.
 */
import {
  MASKED_VALUE,
  bestLocator,
  buildTimeline,
  describeLocator,
  describeRequest,
  describeStep,
  firstLine,
  getGraphqlInfo,
  isFailedRequest,
  shortUrl,
  type Bundle,
  type ConsoleEntry,
  type Locator,
  type NetworkEntry,
  type Step,
  type TimelineItem,
} from 'reportthebug-capture-core';
import { mapFrames, parseStack, type MappedFrame, type SourceMapLoader } from './stack.js';

export interface ReportSummary {
  id: string;
  title: string;
  page: string;
  createdAt: string;
  browser: string;
  os: string;
  viewport: string;
  screen: string;
  language?: string;
  timezone?: string;
  durationSeconds: number;
  steps: string[];
  errorCount: number;
  warningCount: number;
  failedRequestCount: number;
  slowRequestCount: number;
  requestCount: number;
  hasReplay: boolean;
  screenshotCount: number;
  hasVideo: boolean;
  likelyArea: 'frontend' | 'backend' | 'layout' | 'unknown';
  maskedValues: number;
  notCaptured: string[];
  description?: string;
}

const SLOW_MS = 2000;

function errorsOf(bundle: Bundle): ConsoleEntry[] {
  return bundle.console.filter((c) => c.level === 'error');
}

export function summarize(bundle: Bundle): ReportSummary {
  const env = bundle.environment;
  const errors = errorsOf(bundle);
  const failed = bundle.network.filter(isFailedRequest);
  const slow = bundle.network.filter((n) => !isFailedRequest(n) && (n.durationMs ?? 0) >= SLOW_MS);
  const first = findSuspects(bundle)[0];
  return {
    id: bundle.meta.id,
    title: bundle.meta.title ?? (first ? first.title : `Report for ${shortUrl(env.url)}`),
    page: env.url,
    createdAt: bundle.meta.createdAt,
    browser: `${env.browser.name} ${env.browser.version}`.trim(),
    os: `${env.os.name} ${env.os.version}`.trim(),
    viewport: `${env.viewport.width}×${env.viewport.height}`,
    screen: `${env.screen.width}×${env.screen.height} at ${env.screen.pixelRatio}x`,
    ...(env.language ? { language: env.language } : {}),
    ...(env.timezone ? { timezone: env.timezone } : {}),
    durationSeconds: Math.max(0, Math.round((bundle.meta.endedAt - bundle.meta.startedAt) / 100) / 10),
    steps: bundle.steps.map(describeStep),
    errorCount: errors.reduce((n, e) => n + e.count, 0),
    warningCount: bundle.console.filter((c) => c.level === 'warn').reduce((n, e) => n + e.count, 0),
    failedRequestCount: failed.length,
    slowRequestCount: slow.length,
    requestCount: bundle.network.length,
    hasReplay: bundle.dom.length > 0,
    screenshotCount: bundle.screenshots.length,
    hasVideo: !!bundle.video,
    likelyArea: likelyArea(bundle),
    maskedValues: bundle.redaction.maskedCount,
    notCaptured: bundle.meta.notCaptured.map((n) => n.detail),
    ...(bundle.meta.description ? { description: bundle.meta.description } : {}),
  };
}

/** The step that was the latest one at time t. */
export function stepBefore(bundle: Bundle, t: number): Step | undefined {
  let latest: Step | undefined;
  for (const s of bundle.steps) {
    if (s.t <= t) latest = s;
    else break;
  }
  return latest;
}

export interface ReportError {
  id: string;
  at: number;
  /** Seconds since the report started. */
  atSeconds: number;
  kind: ConsoleEntry['source'];
  message: string;
  count: number;
  stepBefore?: string;
  frames: MappedFrame[];
  /** The first frame in the app's own code, mapped to the original source when possible. */
  location?: string;
  snippet?: string;
}

function rel(bundle: Bundle, t: number): number {
  return Math.round((t - bundle.meta.startedAt) / 100) / 10;
}

export async function getErrors(bundle: Bundle, opts: { loadSourceMap?: SourceMapLoader; limit?: number } = {}): Promise<ReportError[]> {
  const out: ReportError[] = [];
  for (const e of errorsOf(bundle).slice(0, opts.limit ?? 50)) {
    let frames: MappedFrame[] = parseStack(e.stack);
    if (frames.length === 0 && e.file && e.line) frames = [{ file: e.file, line: e.line, column: e.column ?? 1 }];
    if (opts.loadSourceMap && frames.length) frames = await mapFrames(frames, opts.loadSourceMap);
    const top = frames.find((f) => !/node_modules|chrome-extension:|moz-extension:/.test(f.original?.file ?? f.file)) ?? frames[0];
    const step = stepBefore(bundle, e.t);
    out.push({
      id: e.id,
      at: e.t,
      atSeconds: rel(bundle, e.t),
      kind: e.source,
      message: e.message,
      count: e.count,
      ...(step ? { stepBefore: describeStep(step) } : {}),
      frames,
      ...(top
        ? {
            location: top.original ? `${top.original.file}:${top.original.line}:${top.original.column}` : `${top.file}:${top.line}:${top.column}`,
            ...(top.original?.snippet ? { snippet: top.original.snippet } : {}),
          }
        : {}),
    });
  }
  return out;
}

export interface ReportRequest {
  id: string;
  at: number;
  atSeconds: number;
  method: string;
  url: string;
  status?: number;
  error?: string;
  durationMs?: number;
  why: 'failed' | 'slow';
  stepBefore?: string;
  requestBody?: string;
  responseBody?: string;
  graphqlOperation?: string;
  graphqlErrors?: string[];
  summary: string;
}

export function getFailedRequests(bundle: Bundle, opts: { slowMs?: number; includeSlow?: boolean } = {}): ReportRequest[] {
  const slowMs = opts.slowMs ?? SLOW_MS;
  const out: ReportRequest[] = [];
  for (const n of bundle.network) {
    const failed = isFailedRequest(n);
    const slow = !failed && (opts.includeSlow ?? true) && (n.durationMs ?? 0) >= slowMs;
    if (!failed && !slow) continue;
    const step = n.stepId ? bundle.steps.find((s) => s.id === n.stepId) : stepBefore(bundle, n.t);
    const gql = getGraphqlInfo(n);
    out.push({
      id: n.id,
      at: n.t,
      atSeconds: rel(bundle, n.t),
      method: n.method,
      url: n.url,
      ...(n.status !== undefined ? { status: n.status } : {}),
      ...(n.error ? { error: n.error } : {}),
      ...(n.durationMs !== undefined ? { durationMs: Math.round(n.durationMs) } : {}),
      why: failed ? 'failed' : 'slow',
      ...(step ? { stepBefore: describeStep(step) } : {}),
      ...(n.requestBody?.text ? { requestBody: n.requestBody.text.slice(0, 2000) } : {}),
      ...(n.responseBody?.text ? { responseBody: n.responseBody.text.slice(0, 2000) } : {}),
      ...(gql?.operationName ? { graphqlOperation: gql.operationName } : {}),
      ...(gql?.errors.length ? { graphqlErrors: gql.errors } : {}),
      summary: describeRequest(n),
    });
  }
  return out;
}

export interface TimelineRow extends TimelineItem {
  atSeconds: number;
}

/**
 * The timeline, optionally only around a moment: `around` is a time in ms, a bundle item id,
 * or 'first-error'. `windowMs` is how far to look on each side (default 10 seconds).
 */
export function getTimeline(bundle: Bundle, opts: { around?: number | string; windowMs?: number; limit?: number } = {}): TimelineRow[] {
  let rows: TimelineRow[] = buildTimeline(bundle).map((r) => ({ ...r, atSeconds: rel(bundle, r.t) }));
  if (opts.around !== undefined) {
    let center: number | undefined;
    if (typeof opts.around === 'number') center = opts.around;
    else if (opts.around === 'first-error') center = errorsOf(bundle)[0]?.t ?? bundle.network.find(isFailedRequest)?.t;
    else center = rows.find((r) => r.id === opts.around)?.t;
    if (center !== undefined) {
      const w = opts.windowMs ?? 10_000;
      rows = rows.filter((r) => r.t >= center! - w && r.t <= center! + w);
    }
  }
  return rows.slice(0, opts.limit ?? 500);
}

export interface Suspect {
  rank: number;
  kind: 'uncaught-error' | 'failed-request' | 'console-error' | 'layout-shift' | 'layout-overflow' | 'slow-request' | 'warning';
  title: string;
  reason: string;
  score: number;
  at: number;
  atSeconds: number;
  stepBefore?: string;
  /** ids of the bundle items behind this suspect. */
  evidence: string[];
}

function shortError(message: string): string {
  return firstLine(message.replace(/^Uncaught (?:\(in promise\) )?/, '').replace(/^Unhandled rejection: /, ''), 120);
}

export function findSuspects(bundle: Bundle): Suspect[] {
  const list: Omit<Suspect, 'rank'>[] = [];
  const errors = errorsOf(bundle);
  const uncaught = errors.filter((e) => e.source !== 'console');
  const firstError = uncaught[0] ?? errors[0];
  const failed = bundle.network.filter(isFailedRequest);

  const push = (s: Omit<Suspect, 'rank' | 'atSeconds' | 'stepBefore'>) => {
    const step = stepBefore(bundle, s.at);
    list.push({ ...s, atSeconds: rel(bundle, s.at), ...(step ? { stepBefore: describeStep(step) } : {}) });
  };

  uncaught.forEach((e, i) => {
    const step = stepBefore(bundle, e.t);
    push({
      kind: 'uncaught-error',
      title: shortError(e.message),
      reason: `${i === 0 ? 'The first uncaught error' : 'An uncaught error'}${step ? `, ${Math.round(e.t - step.t)} ms after: ${describeStep(step)}` : ''}${e.count > 1 ? `. It happened ${e.count} times` : ''}.`,
      score: i === 0 ? 100 : 80 - Math.min(i, 10),
      at: e.t,
      evidence: [e.id],
    });
  });

  for (const n of failed) {
    const gql = getGraphqlInfo(n);
    const gqlFail = !n.error && (n.status === undefined || n.status < 400) && !!gql && gql.errors.length > 0;
    const op = gql?.operationName ? ` [${gql.operationName}]` : '';
    const gap = firstError ? firstError.t - (n.endT ?? n.t) : undefined;
    // Calls made by the app's own code (fetch, XHR) explain errors far more often than a missing
    // image or script, so only they get the "right before the first error" bonus.
    const fromCode = n.type === 'fetch' || n.type === 'xhr' || n.type === 'document';
    const before = fromCode && gap !== undefined && gap >= -50 && gap <= 5000;
    const server = (n.status !== undefined && n.status >= 500) || gqlFail;
    const base = (n.error ? 72 : server ? 75 : n.status === 404 ? 62 : 58) - (fromCode ? 0 : 15);
    const what = n.error
      ? `never got a response (${n.error})`
      : gqlFail
        ? `answered ${n.status ?? 200} with GraphQL error "${firstLine(gql.errors[0]!, 100)}"`
        : `answered ${n.status}${n.statusText ? ` ${n.statusText}` : ''}`;
    const body = !gqlFail && n.responseBody?.text ? ` The response said: ${firstLine(n.responseBody.text, 100)}` : '';
    const title = gqlFail
      ? `${n.method} ${shortUrl(n.url)}${op} returned GraphQL error`
      : `${n.method} ${shortUrl(n.url)}${op} ${n.error ? 'failed' : `returned ${n.status}`}`;
    push({
      kind: 'failed-request',
      title,
      reason: `The request ${what}${before ? `, ${Math.max(0, Math.round(gap!))} ms before the first error, so the error likely comes from this response` : ''}. ${server || n.error ? 'This points to the backend or the network.' : 'This points to how the frontend calls the API.'}${body}`,
      score: before ? 90 : base,
      at: n.t,
      evidence: [n.id, ...(before && firstError ? [firstError.id] : [])],
    });
  }

  for (const e of errors.filter((x) => x.source === 'console')) {
    push({ kind: 'console-error', title: shortError(e.message), reason: `Logged with console.error${e.count > 1 ? ` ${e.count} times` : ''}.`, score: 55, at: e.t, evidence: [e.id] });
  }

  for (const l of bundle.layoutShifts.filter((x) => x.value >= 0.1)) {
    const step = stepBefore(bundle, l.t);
    const soon = step && l.t - step.t <= 1000;
    push({
      kind: 'layout-shift',
      title: `Layout shift of ${l.value}${l.sources[0] ? ` moved ${l.sources[0].selector}` : ''}`,
      reason: `Parts of the page jumped (score ${l.value}; 0.1 or more is poor)${soon ? `, ${Math.round(l.t - step.t)} ms after: ${describeStep(step)}` : ''}.`,
      score: soon ? 68 : 50,
      at: l.t,
      evidence: [l.id],
    });
  }

  for (const li of bundle.layoutIssues) {
    push({ kind: 'layout-overflow', title: `${li.selector} is wider than the screen`, reason: `${li.detail}.`, score: 66, at: li.t, evidence: [li.id] });
  }

  for (const n of bundle.network.filter((x) => !isFailedRequest(x) && (x.durationMs ?? 0) >= SLOW_MS)) {
    push({ kind: 'slow-request', title: `${n.method} ${shortUrl(n.url)} took ${Math.round((n.durationMs ?? 0) / 100) / 10} s`, reason: 'A slow request can look like a frozen page.', score: 40, at: n.t, evidence: [n.id] });
  }

  for (const w of bundle.console.filter((c) => c.level === 'warn').slice(0, 5)) {
    push({ kind: 'warning', title: shortError(w.message), reason: 'A console warning.', score: 15, at: w.t, evidence: [w.id] });
  }

  return list
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, 20)
    .map((s, i) => ({ ...s, rank: i + 1 }));
}

/** Where the bug most likely lives, from the strongest clue. */
export function likelyArea(bundle: Bundle): ReportSummary['likelyArea'] {
  const suspects = findSuspectsLite(bundle);
  if (suspects === 'backend' || suspects === 'frontend' || suspects === 'layout') return suspects;
  return 'unknown';
}

function findSuspectsLite(bundle: Bundle): ReportSummary['likelyArea'] {
  const errors = errorsOf(bundle);
  const firstError = errors.find((e) => e.source !== 'console') ?? errors[0];
  const failed = bundle.network.filter(isFailedRequest);
  const serverFailure = failed.find((n) => n.error || (n.status ?? 0) >= 500 || (getGraphqlInfo(n)?.errors.length ?? 0) > 0);
  if (serverFailure && (!firstError || Math.abs(firstError.t - (serverFailure.endT ?? serverFailure.t)) <= 5000)) return 'backend';
  if (firstError) return 'frontend';
  if (failed.length) return 'frontend';
  if (bundle.layoutIssues.length || bundle.layoutShifts.some((l) => l.value >= 0.1)) return 'layout';
  return 'unknown';
}

export interface ReproStep {
  index: number;
  id: string;
  atSeconds: number;
  type: Step['type'];
  action: string;
  url: string;
  locator?: Locator;
  locatorText?: string;
  value?: string;
  masked?: boolean;
  envVar?: string;
  key?: string;
  scroll?: { x: number; y: number };
  firstErrorAfter?: boolean;
}

export interface ReproStepsResult {
  startUrl: string;
  steps: ReproStep[];
  firstErrorStepIndex?: number;
  firstErrorSummary?: string;
  hasMaskedInputs: boolean;
}

function envVarForStep(step: Step, maskedIndex: number): string {
  const loc = step.target?.locators.length ? bestLocator(step.target.locators) : undefined;
  const raw = loc ? (loc.kind === 'role' ? loc.name ?? '' : loc.value) : '';
  const hint = raw
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
    .slice(0, 27);
  return hint ? `TEST_${hint}` : `TEST_INPUT_${maskedIndex}`;
}

/**
 * Returns numbered reproduction steps with each element's best locator, masked input placeholders
 * paired with suggested environment variable names, and marks the step before the first error.
 */
export function getReproSteps(bundle: Bundle): ReproStepsResult {
  const errors = errorsOf(bundle);
  const uncaught = errors.find((e) => e.source !== 'console');
  const firstErr = uncaught ?? errors[0];
  const firstFailed = bundle.network.find(isFailedRequest);
  const firstProblemT = firstErr ? firstErr.t : firstFailed?.t;
  const errStep = firstProblemT !== undefined ? stepBefore(bundle, firstProblemT) : undefined;

  let maskedCount = 0;
  let firstErrorStepIndex: number | undefined;

  const steps: ReproStep[] = bundle.steps.map((step, i) => {
    const index = i + 1;
    const locator = step.target?.locators.length ? bestLocator(step.target.locators) : undefined;
    const locatorText = locator ? describeLocator(locator) : undefined;
    const isErrorStep = !!errStep && step.id === errStep.id;
    if (isErrorStep) firstErrorStepIndex = index;

    let value: string | undefined;
    let masked: boolean | undefined;
    let envVar: string | undefined;
    if (step.masked) {
      maskedCount++;
      value = MASKED_VALUE;
      masked = true;
      envVar = envVarForStep(step, maskedCount);
    } else if (step.value !== undefined) {
      value = step.value;
    }

    return {
      index,
      id: step.id,
      atSeconds: rel(bundle, step.t),
      type: step.type,
      action: describeStep(step),
      url: step.url,
      ...(locator ? { locator } : {}),
      ...(locatorText ? { locatorText } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(masked ? { masked: true } : {}),
      ...(envVar ? { envVar } : {}),
      ...(step.key ? { key: step.key } : {}),
      ...(step.scroll ? { scroll: step.scroll } : {}),
      ...(isErrorStep ? { firstErrorAfter: true } : {}),
    };
  });

  const firstErrorSummary = firstErr ? shortError(firstErr.message) : firstFailed ? describeRequest(firstFailed) : undefined;
  return {
    startUrl: bundle.steps[0]?.url ?? bundle.environment.url,
    steps,
    ...(firstErrorStepIndex !== undefined ? { firstErrorStepIndex } : {}),
    ...(firstErrorSummary ? { firstErrorSummary } : {}),
    hasMaskedInputs: maskedCount > 0,
  };
}

export type { ConsoleEntry, NetworkEntry };
