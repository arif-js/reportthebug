/** One timeline for everything in a bundle, ordered by the shared performance clock. */
import type { Bundle, ConsoleEntry, NetworkEntry, Step } from 'reportthebug-bundle-schema';
import { DOM_EVENT } from './dom.js';
import { bestLocator, describeLocator } from './locators.js';

export type TimelineKind = 'page' | 'step' | 'network' | 'console' | 'layout-shift' | 'layout-issue' | 'replay' | 'screenshot' | 'video';

export interface TimelineItem {
  t: number;
  kind: TimelineKind;
  /** id of the bundle item this row points to (step, console entry, request...). */
  id: string;
  label: string;
  level: 'info' | 'warn' | 'error';
}

const ORDER: Record<TimelineKind, number> = {
  page: 0,
  video: 1,
  replay: 2,
  step: 3,
  network: 4,
  console: 5,
  'layout-shift': 6,
  'layout-issue': 7,
  screenshot: 8,
};

export function describeStep(step: Step): string {
  const target = step.target ? describeLocator(bestLocator(step.target.locators)) : '';
  switch (step.type) {
    case 'click':
      return `Clicked ${target}`;
    case 'dblclick':
      return `Double clicked ${target}`;
    case 'input':
      return `Typed ${step.masked ? 'a value' : `“${step.value ?? ''}”`} into ${target}`;
    case 'change':
      return `Changed ${target}${step.value ? ` to “${step.value}”` : ''}`;
    case 'select':
      return `Selected “${step.value ?? ''}” in ${target}`;
    case 'check':
      return `${step.value === 'checked' ? 'Checked' : 'Unchecked'} ${target}`;
    case 'submit':
      return `Submitted ${target || 'a form'}`;
    case 'keydown':
      return `Pressed ${step.key ?? 'a key'} in ${target}`;
    case 'scroll':
      return `Scrolled to ${step.scroll ? `${step.scroll.x}, ${step.scroll.y}` : 'a new position'}`;
    case 'navigate':
      return `Went to ${step.url}`;
    case 'reload':
      return `Reloaded ${step.url}`;
    default:
      return step.type;
  }
}

/** Path plus query of a URL, short enough for a table. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || '/';
  } catch {
    return url;
  }
}

export interface GraphqlInfo {
  operationName?: string;
  errors: string[];
}

const GQL_OP_RE = /\b(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/;

function extractOpFromQuery(query: string): string | undefined {
  const match = GQL_OP_RE.exec(query);
  return match?.[1];
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function opNameFromPayload(obj: Record<string, unknown>): string | undefined {
  if (typeof obj.operationName === 'string' && obj.operationName.trim()) return obj.operationName.trim();
  if (typeof obj.query === 'string') return extractOpFromQuery(obj.query);
  return undefined;
}

function formatOpNames(names: string[]): string | undefined {
  const unique = Array.from(new Set(names.filter(Boolean)));
  if (!unique.length) return undefined;
  if (unique.length <= 2) return unique.join(', ');
  return `${unique.slice(0, 2).join(', ')} (+${unique.length - 2})`;
}

function readGqlErrors(obj: unknown): { errors: string[]; hasEnvelope: boolean } {
  if (!isPlainObject(obj)) return { errors: [], hasEnvelope: false };
  const hasEnvelope = 'data' in obj;
  if (!Array.isArray(obj.errors) || obj.errors.length === 0) return { errors: [], hasEnvelope };
  const errors: string[] = [];
  for (const item of obj.errors) {
    if (isPlainObject(item) && typeof item.message === 'string' && item.message.trim()) {
      errors.push(item.message.trim());
      if (errors.length >= 10) break;
    }
  }
  return { errors, hasEnvelope };
}

/**
 * Extracts GraphQL operation name and errors from a network entry when present.
 * Only treats `{"errors": [...]}` as GraphQL when the request looks like GraphQL,
 * the URL contains graphql, or the response also has a `data` envelope key.
 */
export function getGraphqlInfo(n: NetworkEntry): GraphqlInfo | undefined {
  let looksGraphql = false;
  let operationName: string | undefined;

  const reqText = n.requestBody?.text;
  const reqMime = n.requestBody?.mimeType?.toLowerCase() ?? '';
  if (reqText) {
    if (reqMime.includes('application/graphql')) {
      looksGraphql = true;
      operationName = extractOpFromQuery(reqText);
    } else {
      const trimmed = reqText.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (isPlainObject(parsed) && typeof parsed.query === 'string') {
            looksGraphql = true;
            operationName = opNameFromPayload(parsed);
          } else if (Array.isArray(parsed)) {
            const ops = parsed.filter((item): item is Record<string, unknown> => isPlainObject(item) && typeof item.query === 'string');
            if (ops.length > 0) {
              looksGraphql = true;
              const names = ops.map((op) => opNameFromPayload(op)).filter((v): v is string => !!v);
              operationName = formatOpNames(names);
            }
          }
        } catch {
          // ignore non-JSON request bodies
        }
      }
    }
  }

  const urlLooksGraphql = /\/graphql\b|graphql/i.test(shortUrl(n.url));
  let errors: string[] = [];
  let hasEnvelope = false;

  const resText = n.responseBody?.text;
  if (resText) {
    const trimmed = resText.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isPlainObject(parsed)) {
          const read = readGqlErrors(parsed);
          errors = read.errors;
          hasEnvelope = read.hasEnvelope;
        } else if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const read = readGqlErrors(item);
            if (read.hasEnvelope) hasEnvelope = true;
            for (const msg of read.errors) {
              if (errors.length < 10) errors.push(msg);
            }
          }
        }
      } catch {
        // ignore non-JSON response bodies
      }
    }
  }

  const acceptedErrors = errors.length > 0 && (looksGraphql || urlLooksGraphql || hasEnvelope) ? errors : [];
  if (!looksGraphql && acceptedErrors.length === 0) return undefined;
  return { ...(operationName ? { operationName } : {}), errors: acceptedErrors };
}

export function isFailedRequest(n: NetworkEntry): boolean {
  return !!n.error || (n.status !== undefined && n.status >= 400) || (getGraphqlInfo(n)?.errors.length ?? 0) > 0;
}

export function describeRequest(n: NetworkEntry): string {
  const gql = getGraphqlInfo(n);
  const op = gql?.operationName ? ` [${gql.operationName}]` : '';
  const gqlFail = !n.error && (n.status === undefined || n.status < 400) && !!gql && gql.errors.length > 0;
  const outcome = n.error
    ? `failed (${n.error})`
    : gqlFail
      ? `${n.status ?? 200} (GraphQL error: ${firstLine(gql.errors[0]!, 80)})`
      : n.status !== undefined
        ? `${n.status}`
        : 'sent';
  const time = n.durationMs !== undefined ? ` in ${Math.round(n.durationMs)} ms` : '';
  return `${n.method} ${shortUrl(n.url)}${op} → ${outcome}${time}`;
}

export function firstLine(text: string, max = 160): string {
  const line = text.split('\n')[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function consoleLevel(c: ConsoleEntry): TimelineItem['level'] {
  return c.level === 'error' ? 'error' : c.level === 'warn' ? 'warn' : 'info';
}

export function buildTimeline(bundle: Bundle): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const s of bundle.steps) items.push({ t: s.t, kind: 'step', id: s.id, label: describeStep(s), level: 'info' });
  for (const n of bundle.network) {
    items.push({ t: n.t, kind: 'network', id: n.id, label: describeRequest(n), level: isFailedRequest(n) ? 'error' : 'info' });
  }
  for (const c of bundle.console) {
    const repeat = c.count > 1 ? ` (×${c.count})` : '';
    items.push({ t: c.t, kind: 'console', id: c.id, label: `${firstLine(c.message)}${repeat}`, level: consoleLevel(c) });
  }
  for (const l of bundle.layoutShifts) {
    const where = l.sources[0]?.selector ? ` moving ${l.sources[0].selector}` : '';
    items.push({ t: l.t, kind: 'layout-shift', id: l.id, label: `Layout shift ${l.value}${where}`, level: l.value >= 0.1 ? 'warn' : 'info' });
  }
  for (const li of bundle.layoutIssues) items.push({ t: li.t, kind: 'layout-issue', id: li.id, label: `${li.selector}: ${li.detail}`, level: 'warn' });
  bundle.dom.forEach((d, i) => {
    if (d.type === DOM_EVENT.FullSnapshot) items.push({ t: d.timestamp, kind: 'replay', id: `dom-${i}`, label: 'Page snapshot for the replay', level: 'info' });
    if (d.type === DOM_EVENT.Meta) {
      const href = (d.data as { href?: string } | undefined)?.href;
      items.push({ t: d.timestamp, kind: 'page', id: `dom-${i}`, label: `Page ${href ? shortUrl(href) : 'loaded'}`, level: 'info' });
    }
  });
  for (const s of bundle.screenshots) items.push({ t: s.t, kind: 'screenshot', id: s.id, label: s.label ?? 'Screenshot', level: 'info' });
  if (bundle.video) items.push({ t: bundle.video.t, kind: 'video', id: bundle.video.id, label: 'Video starts', level: 'info' });
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.t - b.item.t || ORDER[a.item.kind] - ORDER[b.item.kind] || a.index - b.index)
    .map(({ item }) => item);
}
