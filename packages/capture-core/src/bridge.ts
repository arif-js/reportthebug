/**
 * Passes captured events from the page's own world to an extension's isolated world with
 * window.postMessage. The receiver validates every event, since page code can post anything.
 */
import { CapturedEventSchema, type CapturedEvent, type EventSink } from './events.js';

const TAG = '__reportthebugCapture';

export function createBridgeSender(win: Window, channel = 'reportthebug'): EventSink {
  return (event: CapturedEvent) => {
    try {
      win.postMessage({ [TAG]: channel, event }, '*');
    } catch {
      // Some values cannot be cloned; drop the event rather than break the page.
    }
  };
}

/** Listens for bridged events. Invalid or foreign messages are ignored. Returns an unsubscribe. */
export function listenBridge(win: Window, onEvent: EventSink, channel = 'reportthebug'): () => void {
  const handler = (message: MessageEvent) => {
    if (message.source !== win) return;
    const data = message.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object' || data[TAG] !== channel) return;
    const parsed = CapturedEventSchema.safeParse(data.event);
    if (parsed.success) onEvent(parsed.data);
  };
  win.addEventListener('message', handler);
  return () => win.removeEventListener('message', handler);
}
