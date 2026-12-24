// Injected into pages by the viewer tests: captures the page with the shared core, the same way
// the extension does, so a real report can be made in every browser without the extension.
import { assembleBundle, checkLayout, collectEnvironment, startCapture, type CapturedEvent } from 'reportthebug-capture-core';

const events: CapturedEvent[] = [];
const w = window as unknown as Window & typeof globalThis & { __bcFinish?: () => unknown };
// Playwright runs init scripts in every frame, including the blank frames the replay recorder
// makes for itself. Capture only the top page, like the extension does.
if (window === window.top) startCapture(w, (e) => events.push(e), { dom: { checkoutEveryNms: 30_000 } });
w.__bcFinish = () =>
  assembleBundle({
    kind: 'report',
    events,
    environment: collectEnvironment(window),
    generator: { name: 'reportthebug-e2e', version: '0.0.0' },
    layoutIssues: checkLayout(document),
  });
