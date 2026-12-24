/**
 * Layout signals: layout shifts while the page was used (Layout Instability API) and a check,
 * taken when a report is made, for elements that stick out of the viewport.
 */
import type { LayoutIssue, LayoutShift, Rect } from 'reportthebug-bundle-schema';
import type { EventSink } from './events.js';
import { cssPath } from './locators.js';
import { makeId, now } from './util.js';

interface LayoutShiftEntry extends PerformanceEntry {
  value: number;
  hadRecentInput: boolean;
  sources?: Array<{ node?: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }>;
}

function toRect(r: DOMRectReadOnly | undefined): Rect | undefined {
  if (!r) return undefined;
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
}

/** Records layout shifts of at least `minValue` (default 0.01). Chrome only; a no-op elsewhere. */
export function installLayoutShiftCapture(win: Window & typeof globalThis, emit: EventSink, opts: { minValue?: number } = {}): () => void {
  const min = opts.minValue ?? 0.01;
  if (typeof win.PerformanceObserver !== 'function') return () => undefined;
  const origin = win.performance?.timeOrigin ?? 0;
  let observer: PerformanceObserver | undefined;
  try {
    observer = new win.PerformanceObserver((list) => {
      for (const raw of list.getEntries()) {
        const e = raw as LayoutShiftEntry;
        if (e.value < min) continue;
        const t = Math.round((origin + e.startTime) * 10) / 10;
        const shift: LayoutShift = {
          id: makeId('l'),
          t,
          value: Math.round(e.value * 10000) / 10000,
          hadRecentInput: e.hadRecentInput,
          sources: (e.sources ?? [])
            .filter((s) => s.node && s.node.nodeType === 1)
            .slice(0, 5)
            .map((s) => {
              const prev = toRect(s.previousRect);
              const cur = toRect(s.currentRect);
              return { selector: cssPath(s.node as Element), ...(prev ? { previousRect: prev } : {}), ...(cur ? { currentRect: cur } : {}) };
            }),
        };
        try {
          emit({ kind: 'layout-shift', t, data: shift });
        } catch {
          // ignore
        }
      }
    });
    observer.observe({ type: 'layout-shift', buffered: true });
  } catch {
    return () => undefined;
  }
  return () => observer?.disconnect();
}

/**
 * Finds elements that make the page scroll sideways: the outermost elements whose right edge
 * is past the viewport while their parent's is not. Returns the worst few.
 */
export function checkLayout(doc: Document, opts: { max?: number; clock?: () => number } = {}): LayoutIssue[] {
  const win = doc.defaultView;
  if (!win) return [];
  const t = opts.clock?.() ?? now(win.performance);
  const vw = doc.documentElement.clientWidth || win.innerWidth;
  const scrollWidth = Math.max(doc.documentElement.scrollWidth, doc.body?.scrollWidth ?? 0);
  if (scrollWidth <= vw + 1) return [];
  const offenders: Array<{ el: Element; over: number; rect: DOMRect }> = [];
  const all = Array.from(doc.body?.querySelectorAll('*') ?? []).slice(0, 8000);
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const right = r.right + win.scrollX;
    if (right <= vw + 1) continue;
    const parent = el.parentElement;
    if (parent && parent !== doc.body) {
      const pr = parent.getBoundingClientRect();
      if (pr.right + win.scrollX > vw + 1) continue;
    }
    const style = win.getComputedStyle(el);
    if (style.position === 'fixed' && r.left >= vw) continue;
    offenders.push({ el, over: Math.round(right - vw), rect: r });
  }
  offenders.sort((a, b) => b.over - a.over);
  return offenders.slice(0, opts.max ?? 3).map(({ el, over, rect }) => ({
    id: makeId('li'),
    t,
    kind: 'horizontal-overflow' as const,
    selector: cssPath(el),
    detail: `Sticks out ${over}px past the right edge of a ${vw}px wide viewport, so the page scrolls sideways`,
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
  }));
}
