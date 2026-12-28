/**
 * Step capture: what the user did. Clicks, typing (one step per field, with the final value),
 * selects, checkboxes, form submits, Enter and Escape, scrolls and URL changes.
 * Works from an extension's isolated world as well as the page's own world.
 */
import type { Step, StepTarget, StepType } from 'reportthebug-bundle-schema';
import type { EventSink } from './events.js';
import { getLocators, shortText } from './locators.js';
import { DEFAULT_MASKING, MASKED_VALUE, maskInputValue, maskUrl, type MaskingOptions } from './mask.js';
import { makeId, now } from './util.js';

export interface StepCaptureOptions {
  masking?: MaskingOptions;
  /** Live masking lookup, used when settings load after step capture starts. */
  getMasking?: () => MaskingOptions;
  /** Wait this long after the last keystroke before writing an input step. Default 600 ms. */
  inputDebounceMs?: number;
  /** How often to look for URL changes made by single page apps. Default 250 ms. */
  urlPollMs?: number;
  /** Returns the rrweb node id for an element, when DOM recording is on. */
  nodeIdOf?: (el: Element) => number | undefined;
  clock?: () => number;
}

const INTERACTIVE = 'button, a[href], input, select, textarea, summary, label, [role="button"], [role="link"], [role="checkbox"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [onclick], [contenteditable="true"]';

function closestInteractive(el: Element): Element {
  return el.closest(INTERACTIVE) ?? el;
}

function isFormField(el: Element): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export function installStepCapture(doc: Document, emit: EventSink, opts: StepCaptureOptions = {}): () => void {
  const win = doc.defaultView as (Window & typeof globalThis) | null;
  if (!win) return () => undefined;
  const masking = opts.masking ?? DEFAULT_MASKING;
  const currentMasking = () => opts.getMasking?.() ?? masking;
  const clock = opts.clock ?? (() => now(win.performance));
  const debounceMs = opts.inputDebounceMs ?? 600;
  const pendingInputs = new Map<Element, { timer: ReturnType<typeof setTimeout>; t: number }>();
  let lastUrl = win.location.href;

  const describeTarget = (el: Element): StepTarget => {
    let locators = getLocators(el);
    let text = shortText(el) || undefined;
    if (currentMasking().maskAllText) {
      locators = locators.map((l) =>
        l.kind === 'text' || l.kind === 'label' || l.kind === 'placeholder'
          ? { ...l, value: MASKED_VALUE }
          : l.kind === 'role'
            ? { ...l, name: MASKED_VALUE }
            : l,
      );
      text = text ? MASKED_VALUE : undefined;
    }
    let rect: StepTarget['rect'];
    try {
      const r = el.getBoundingClientRect();
      rect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    } catch {
      rect = undefined;
    }
    const nodeId = opts.nodeIdOf?.(el);
    return {
      tag: el.tagName.toLowerCase(),
      locators,
      ...(text ? { text } : {}),
      ...(rect ? { rect } : {}),
      ...(nodeId !== undefined && nodeId > 0 ? { nodeId } : {}),
    };
  };

  const push = (type: StepType, extra: Partial<Step> = {}, t = clock()) => {
    const step: Step = { id: makeId('s'), t, type, url: maskUrl(win.location.href), ...extra };
    try {
      emit({ kind: 'step', t, data: step });
    } catch {
      // never break the page
    }
  };

  const writeInput = (el: Element, t: number) => {
    pendingInputs.delete(el);
    if (!isFormField(el)) {
      // contenteditable
      const raw = (el as HTMLElement).innerText ?? '';
      const { value, masked } = maskInputValue(raw, {}, currentMasking());
      push('input', { target: describeTarget(el), value, ...(masked ? { masked } : {}) }, t);
      return;
    }
    const raw = el.value ?? '';
    const { value, masked } = maskInputValue(raw, { type: el.getAttribute('type'), name: el.getAttribute('name'), id: el.id, autocomplete: el.getAttribute('autocomplete') }, currentMasking());
    push('input', { target: describeTarget(el), value, ...(masked ? { masked } : {}) }, t);
  };

  const flushInputs = () => {
    for (const [el, p] of Array.from(pendingInputs)) {
      clearTimeout(p.timer);
      writeInput(el, p.t);
    }
  };

  const onClick = (event: MouseEvent) => {
    const raw = event.target as Element | null;
    if (!raw || raw.nodeType !== 1) return;
    // A click on a text field that is being typed into is not interesting on its own.
    flushInputs();
    const el = closestInteractive(raw);
    push(event.type === 'dblclick' ? 'dblclick' : 'click', { target: describeTarget(el) });
  };

  const onInput = (event: Event) => {
    const el = event.target as Element | null;
    if (!el || el.nodeType !== 1) return;
    if (isFormField(el)) {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      if (el.tagName.toLowerCase() === 'select' || type === 'checkbox' || type === 'radio' || type === 'file' || type === 'range' || type === 'color' || type === 'date') {
        return; // handled by change
      }
    }
    const existing = pendingInputs.get(el);
    if (existing) clearTimeout(existing.timer);
    const t = existing?.t ?? clock();
    pendingInputs.set(el, { t, timer: setTimeout(() => writeInput(el, t), debounceMs) });
  };

  const onChange = (event: Event) => {
    const el = event.target as Element | null;
    if (!el || el.nodeType !== 1 || !isFormField(el)) return;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (tag === 'select') {
      const select = el as HTMLSelectElement;
      const chosen = Array.from(select.selectedOptions).map((o) => o.text.trim() || o.value);
      const value = currentMasking().maskAllText ? MASKED_VALUE : chosen.join(', ');
      push('select', { target: describeTarget(el), value });
      return;
    }
    if (type === 'checkbox' || type === 'radio') {
      push('check', { target: describeTarget(el), value: (el as HTMLInputElement).checked ? 'checked' : 'unchecked' });
      return;
    }
    if (type === 'file') {
      const files = (el as HTMLInputElement).files;
      push('change', { target: describeTarget(el), value: `${files?.length ?? 0} file(s)`, masked: true });
      return;
    }
    if (pendingInputs.has(el)) {
      const p = pendingInputs.get(el)!;
      clearTimeout(p.timer);
      writeInput(el, p.t);
      return;
    }
    if (['range', 'color', 'date', 'datetime-local', 'time', 'month', 'week'].includes(type)) {
      const { value, masked } = maskInputValue((el as HTMLInputElement).value, { type, name: el.getAttribute('name'), id: el.id }, currentMasking());
      push('change', { target: describeTarget(el), value, ...(masked ? { masked } : {}) });
    }
  };

  const onSubmit = (event: Event) => {
    const form = event.target as Element | null;
    if (!form || form.nodeType !== 1) return;
    flushInputs();
    push('submit', { target: describeTarget(form) });
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    const el = event.target as Element | null;
    if (!el || el.nodeType !== 1) return;
    flushInputs();
    push('keydown', { target: describeTarget(el), key: event.key });
  };

  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollStartT = 0;
  const onScroll = (event: Event) => {
    if (event.target !== doc && event.target !== win) return;
    if (!scrollTimer) scrollStartT = clock();
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined;
      push('scroll', { scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY) } }, scrollStartT);
    }, 400);
  };

  const checkUrl = () => {
    const current = win.location.href;
    if (current !== lastUrl) {
      const from = lastUrl;
      lastUrl = current;
      flushInputs();
      const t = clock();
      push('navigate', { fromUrl: maskUrl(from) }, t);
      try {
        emit({ kind: 'page', t, data: { t, url: maskUrl(current), title: doc.title, viewport: { width: win.innerWidth, height: win.innerHeight }, reason: 'navigate' } });
      } catch {
        // ignore
      }
    }
  };

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('dblclick', onClick, true);
  doc.addEventListener('input', onInput, true);
  doc.addEventListener('change', onChange, true);
  doc.addEventListener('submit', onSubmit, true);
  doc.addEventListener('keydown', onKeydown, true);
  doc.addEventListener('scroll', onScroll, true);
  win.addEventListener('popstate', checkUrl);
  win.addEventListener('hashchange', checkUrl);
  const poll = setInterval(checkUrl, opts.urlPollMs ?? 250);
  const onHide = () => flushInputs();
  win.addEventListener('pagehide', onHide);

  // Was this page load a reload?
  try {
    const nav = win.performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === 'reload') push('reload');
  } catch {
    // ignore
  }

  return () => {
    flushInputs();
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('dblclick', onClick, true);
    doc.removeEventListener('input', onInput, true);
    doc.removeEventListener('change', onChange, true);
    doc.removeEventListener('submit', onSubmit, true);
    doc.removeEventListener('keydown', onKeydown, true);
    doc.removeEventListener('scroll', onScroll, true);
    win.removeEventListener('popstate', checkUrl);
    win.removeEventListener('hashchange', checkUrl);
    win.removeEventListener('pagehide', onHide);
    clearInterval(poll);
    if (scrollTimer) clearTimeout(scrollTimer);
  };
}
