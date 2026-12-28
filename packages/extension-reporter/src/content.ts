/**
 * Runs in the extension's isolated world. Keeps the rolling buffer for this tab: steps and the
 * DOM replay are captured here, console and network arrive from the page hook. Every couple of
 * seconds a chunk is written to the extension's own IndexedDB through the service worker, so a
 * reload or a stopped worker loses nothing.
 */
import {
  ChunkedBuffer,
  checkLayout,
  collectEnvironment,
  installStepCapture,
  listenBridge,
  now,
  startCapture,
  type CapturedEvent,
  type Chunk,
  type ChunkStore,
  type DomRecording,
  type NotCaptured,
} from 'reportthebug-capture-core';
import { scrubEarlyEvent } from './lib/early-steps.js';
import type { PageSnapshot, ToContent } from './lib/messages.js';
import { loadSettings, maskingFor } from './lib/settings.js';

declare global {
  interface Window {
    __reportthebugContent?: boolean;
  }
}

/** Sends chunks to the service worker, which owns the IndexedDB store. */
class WorkerChunkStore implements ChunkStore {
  async put(chunk: Chunk): Promise<void> {
    try {
      await chrome.runtime.sendMessage({ type: 'bc:chunk', t0: chunk.t0, t1: chunk.t1, events: chunk.events });
    } catch {
      // The extension was reloaded or the worker is starting; the next flush tries again.
    }
  }
  async list(): Promise<Chunk[]> {
    return [];
  }
  async prune(): Promise<void> {
    // The service worker prunes when it stores chunks.
  }
  async clear(): Promise<void> {}
  async sessions(): Promise<string[]> {
    return [];
  }
}

function notCapturedOnPage(): NotCaptured[] {
  const out: NotCaptured[] = [];
  let crossOrigin = 0;
  for (const frame of Array.from(document.querySelectorAll('iframe'))) {
    try {
      const src = frame.getAttribute('src');
      if (src && new URL(src, location.href).origin !== location.origin) crossOrigin++;
    } catch {
      crossOrigin++;
    }
  }
  if (crossOrigin) out.push({ what: 'cross-origin-iframes', detail: `${crossOrigin} embedded frame${crossOrigin === 1 ? '' : 's'} from other sites ${crossOrigin === 1 ? 'is' : 'are'} not captured.` });
  if (document.querySelector('canvas')) out.push({ what: 'canvas', detail: 'Canvas drawings are not in the replay. Turn on tab video for canvas or WebGL apps.' });
  return out;
}

function main(): void {
  if (window.__reportthebugContent || window !== window.top) return;
  window.__reportthebugContent = true;

  // Start with safe masking defaults before settings load so early clicks and typing are kept without leaking values.
  let currentMasking = { maskInputs: true, maskAllText: false };
  let dom: DomRecording | undefined;
  const early: CapturedEvent[] = [];
  const state: { buffer?: ChunkedBuffer } = {};
  const push = (e: CapturedEvent) => (state.buffer ? state.buffer.push(e) : early.push(e));

  listenBridge(window, push);
  installStepCapture(document, push, { getMasking: () => currentMasking, nodeIdOf: (el) => dom?.nodeIdOf(el) });

  const ready = (async () => {
    const settings = await loadSettings();
    currentMasking = maskingFor(settings, location.href);
    const buffer = new ChunkedBuffer({ sessionKey: 'tab', store: new WorkerChunkStore(), windowMs: (settings.bufferMinutes * 60 + 35) * 1000, flushEveryMs: 2000 });
    for (const e of early.splice(0)) buffer.push(scrubEarlyEvent(e, currentMasking));
    state.buffer = buffer;

    const startDom = () => {
      const handle = startCapture(window as Window & typeof globalThis, push, {
        masking: currentMasking,
        console: false,
        network: false,
        steps: false,
        layoutShifts: false,
        dom: { checkoutEveryNms: 30_000 },
      });
      dom = handle.dom;
    };
    if (document.documentElement) startDom();
    else document.addEventListener('readystatechange', startDom, { once: true });
  })();

  window.addEventListener('pagehide', () => void state.buffer?.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void state.buffer?.flush();
  });

  chrome.runtime.onMessage.addListener((message: ToContent, _sender, sendResponse) => {
    if (message.type === 'bc:ping') {
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'bc:flush') {
      void ready.then(() => state.buffer?.flush()).then(() => sendResponse({ ok: true }));
      return true;
    }
    if (message.type === 'bc:snapshot') {
      void ready.then(() => {
        const snapshot: PageSnapshot = {
          now: now(),
          timeOrigin: performance.timeOrigin,
          environment: collectEnvironment(window),
          layoutIssues: checkLayout(document),
          notCaptured: notCapturedOnPage(),
        };
        sendResponse(snapshot);
      });
      return true;
    }
    return false;
  });
}

main();
