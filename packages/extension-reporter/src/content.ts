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
  listenBridge,
  now,
  startCapture,
  type CapturedEvent,
  type Chunk,
  type ChunkStore,
  type NotCaptured,
} from 'reportthebug-capture-core';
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

async function main(): Promise<void> {
  if (window.__reportthebugContent || window !== window.top) return;
  window.__reportthebugContent = true;

  const early: CapturedEvent[] = [];
  const state: { buffer?: ChunkedBuffer } = {};
  const push = (e: CapturedEvent) => (state.buffer ? state.buffer.push(e) : early.push(e));
  // Listen at once, so requests made while settings load are kept.
  listenBridge(window, push);

  const settings = await loadSettings();
  const buffer = new ChunkedBuffer({ sessionKey: 'tab', store: new WorkerChunkStore(), windowMs: (settings.bufferMinutes * 60 + 35) * 1000, flushEveryMs: 2000 });
  for (const e of early.splice(0)) buffer.push(e);
  state.buffer = buffer;

  const masking = maskingFor(settings, location.href);
  const start = () => startCapture(window as Window & typeof globalThis, push, { masking, console: false, network: false, layoutShifts: false, dom: { checkoutEveryNms: 30_000 } });
  if (document.documentElement) start();
  else document.addEventListener('readystatechange', start, { once: true });

  window.addEventListener('pagehide', () => void buffer.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void buffer.flush();
  });

  chrome.runtime.onMessage.addListener((message: ToContent, _sender, sendResponse) => {
    if (message.type === 'bc:ping') {
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'bc:flush') {
      void buffer.flush().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (message.type === 'bc:snapshot') {
      const snapshot: PageSnapshot = {
        now: now(),
        timeOrigin: performance.timeOrigin,
        environment: collectEnvironment(window),
        layoutIssues: checkLayout(document),
        notCaptured: notCapturedOnPage(),
      };
      sendResponse(snapshot);
      return false;
    }
    return false;
  });
}

void main();
