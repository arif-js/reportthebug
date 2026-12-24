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

export function isFailedRequest(n: NetworkEntry): boolean {
  return !!n.error || (n.status !== undefined && n.status >= 400);
}

export function describeRequest(n: NetworkEntry): string {
  const outcome = n.error ? `failed (${n.error})` : n.status !== undefined ? `${n.status}` : 'sent';
  const time = n.durationMs !== undefined ? ` in ${Math.round(n.durationMs)} ms` : '';
  return `${n.method} ${shortUrl(n.url)} → ${outcome}${time}`;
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
