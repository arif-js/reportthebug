/**
 * DOM recording with rrweb, so a reviewer can replay what happened.
 * Inputs are masked by default (passwords always); "mask all text" hides page text too.
 */
import { record } from 'rrweb';
import type { DomEvent } from 'reportthebug-bundle-schema';
import type { EventSink } from './events.js';
import { DEFAULT_MASKING, type MaskingOptions } from './mask.js';
import { now } from './util.js';

export interface DomCaptureOptions {
  masking?: MaskingOptions;
  /**
   * Take a fresh full snapshot this often, so a rolling buffer that drops old events still
   * has a starting point for the replay. Default 30 seconds.
   */
  checkoutEveryNms?: number;
  /** Elements matching this selector are replaced by an empty box in the replay. */
  blockSelector?: string;
  /** Record canvas content. Heavy, so off by default; suggest tab video for canvas apps. */
  recordCanvas?: boolean;
  /** Inline images as data URLs so the replay works offline. Default true. */
  inlineImages?: boolean;
  clock?: () => number;
}

/** rrweb event types used by the bundle builder. */
export const DOM_EVENT = { DomContentLoaded: 0, Load: 1, FullSnapshot: 2, IncrementalSnapshot: 3, Meta: 4, Custom: 5, Plugin: 6 } as const;

export interface DomRecording {
  stop: () => void;
  /** rrweb node id of an element, to link steps to the replay. */
  nodeIdOf: (el: Element) => number | undefined;
  /** Forces a new full snapshot now. */
  checkout: () => void;
}

export function startDomRecording(emit: EventSink, opts: DomCaptureOptions = {}): DomRecording {
  const masking = opts.masking ?? DEFAULT_MASKING;
  const clock = opts.clock ?? (() => now());
  // rrweb stamps events with Date.now(). Shift them onto the shared performance clock.
  const offset = clock() - Date.now();
  const blockSelector = ['[data-reportthebug-block]', opts.blockSelector].filter(Boolean).join(', ');
  const stop = record({
    emit(event) {
      const t = Math.round((event.timestamp + offset) * 10) / 10;
      const data = { ...event, timestamp: t } as DomEvent;
      try {
        emit({ kind: 'dom', t, data });
      } catch {
        // never break the page
      }
    },
    checkoutEveryNms: opts.checkoutEveryNms ?? 30_000,
    maskAllInputs: masking.maskInputs,
    maskInputOptions: { password: true },
    ...(masking.maskAllText ? { maskTextSelector: '*' } : {}),
    blockSelector,
    recordCanvas: opts.recordCanvas ?? false,
    inlineImages: opts.inlineImages ?? true,
    inlineStylesheet: true,
    collectFonts: false,
    sampling: { mousemove: 50, scroll: 150, media: 800, input: 'last' },
    slimDOMOptions: { script: true, comment: true, headFavicon: true, headWhitespace: true, headMetaSocial: true, headMetaRobots: true, headMetaHttpEquiv: true, headMetaVerification: true, headMetaAuthorship: true },
  });
  return {
    stop: () => stop?.(),
    nodeIdOf: (el) => {
      const id = record.mirror.getId(el);
      return id > 0 ? id : undefined;
    },
    checkout: () => record.takeFullSnapshot(true),
  };
}

/**
 * Keeps the DOM events a replay needs for the window starting at `start`: the last full
 * snapshot at or before `start` (with its Meta event), then everything after it.
 * Events before the first snapshot are useless to a player and are dropped.
 */
export function trimDomEvents(events: DomEvent[], start: number): DomEvent[] {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  let cut = -1;
  for (let i = 0; i < sorted.length; i++) {
    const e = sorted[i]!;
    if (e.type !== DOM_EVENT.FullSnapshot) continue;
    // Prefer starting at the Meta event right before the snapshot.
    let from = i;
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      if (sorted[j]!.type === DOM_EVENT.Meta) {
        from = j;
        break;
      }
    }
    if (e.timestamp <= start || cut === -1) cut = from;
    if (e.timestamp > start) break;
  }
  if (cut === -1) return [];
  return sorted.slice(cut);
}
