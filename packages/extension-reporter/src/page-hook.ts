/**
 * Runs in the page's own world at document start, so it sees the page's real fetch,
 * XMLHttpRequest and console. Events go to the content script through window messages.
 * Masking of credentials happens here, before anything leaves the page.
 */
import { createBridgeSender, installConsoleCapture, installLayoutShiftCapture, installNetworkCapture } from 'reportthebug-capture-core';

const FLAG = Symbol.for('reportthebug.pageHook');
const w = window as unknown as Window & typeof globalThis & { [FLAG]?: boolean };
if (!w[FLAG] && window === window.top) {
  Object.defineProperty(w, FLAG, { value: true, enumerable: false });
  const send = createBridgeSender(w);
  installConsoleCapture(w, send);
  installNetworkCapture(w, send);
  installLayoutShiftCapture(w, send);
}
