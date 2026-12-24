/**
 * One call to start capturing a page. Pick what runs where:
 * - In the page's own world: console and network (they need the page's real fetch and console).
 * - Anywhere: steps, DOM recording and layout shifts.
 */
import type { EventSink } from './events.js';
import { installConsoleCapture, type ConsoleCaptureOptions } from './console.js';
import { startDomRecording, type DomCaptureOptions, type DomRecording } from './dom.js';
import { installLayoutShiftCapture } from './layout.js';
import { DEFAULT_MASKING, maskUrl, type MaskingOptions } from './mask.js';
import { installNetworkCapture, type NetworkCaptureOptions } from './network.js';
import { installStepCapture, type StepCaptureOptions } from './steps.js';
import { now } from './util.js';

export interface CaptureOptions {
  masking?: MaskingOptions;
  console?: boolean | ConsoleCaptureOptions;
  network?: boolean | NetworkCaptureOptions;
  steps?: boolean | StepCaptureOptions;
  dom?: boolean | DomCaptureOptions;
  layoutShifts?: boolean;
  /** Emit a page marker when capture starts. Default true when steps or dom are on. */
  pageMarker?: boolean;
}

export interface CaptureHandle {
  stop: () => void;
  dom?: DomRecording;
}

function opt<T extends object>(value: boolean | T | undefined, fallback: boolean): T | undefined {
  if (value === undefined) return fallback ? ({} as T) : undefined;
  if (value === false) return undefined;
  if (value === true) return {} as T;
  return value;
}

export function startCapture(win: Window & typeof globalThis, sink: EventSink, opts: CaptureOptions = {}): CaptureHandle {
  const masking = opts.masking ?? DEFAULT_MASKING;
  const stops: Array<() => void> = [];
  const consoleOpts = opt(opts.console, true);
  const networkOpts = opt(opts.network, true);
  const stepOpts = opt(opts.steps, true);
  const domOpts = opt(opts.dom, true);
  if (consoleOpts) stops.push(installConsoleCapture(win, sink, consoleOpts));
  if (networkOpts) stops.push(installNetworkCapture(win, sink, { masking, ...networkOpts }));
  let dom: DomRecording | undefined;
  if (domOpts) {
    dom = startDomRecording(sink, { masking, ...domOpts });
    stops.push(dom.stop);
  }
  if (stepOpts) {
    stops.push(installStepCapture(win.document, sink, { masking, ...(dom ? { nodeIdOf: dom.nodeIdOf } : {}), ...stepOpts }));
  }
  if (opts.layoutShifts ?? true) stops.push(installLayoutShiftCapture(win, sink));
  if (opts.pageMarker ?? (!!stepOpts || !!domOpts)) {
    const t = now(win.performance);
    sink({ kind: 'page', t, data: { t, url: maskUrl(win.location.href), title: win.document.title, viewport: { width: win.innerWidth, height: win.innerHeight }, reason: 'load' } });
  }
  return {
    stop: () => {
      for (const s of stops.reverse()) {
        try {
          s();
        } catch {
          // ignore
        }
      }
    },
    ...(dom ? { dom } : {}),
  };
}
