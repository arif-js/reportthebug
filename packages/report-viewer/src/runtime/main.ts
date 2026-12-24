/**
 * The report viewer. Runs inside the single HTML report file, reads the embedded bundle and
 * shows the replay, steps, console, network and device details on one timeline.
 *
 * Safety: captured page code never runs here. The replay lives in an iframe sandboxed without
 * scripts, all captured text is added as text, and the file's content security policy blocks
 * every network request.
 */
import { Replayer } from 'rrweb';
import {
  buildTimeline,
  decodeBundleInline,
  describeStep,
  encodeBundleZip,
  firstLine,
  isFailedRequest,
  shortUrl,
  type Bundle,
  type NetworkEntry,
  type TimelineItem,
} from 'reportthebug-capture-core';
import { EMBED_ID, findSuspects, summarize, toMarkdown, type Suspect } from '@reportthebug/report-tools';
import { clear, formatBytes, formatClock, h } from './dom.js';

type Tab = 'overview' | 'steps' | 'console' | 'network' | 'screenshots' | 'device';

interface ViewerState {
  bundle: Bundle;
  replayer?: Replayer;
  replayStart: number;
  replayEnd: number;
  playing: boolean;
  tab: Tab;
  consoleLevel: 'all' | 'error' | 'warn';
  networkFilter: 'all' | 'failed';
}

function fail(message: string): void {
  const app = document.getElementById('app')!;
  clear(app);
  app.append(h('div', { class: 'fatal', 'data-testid': 'viewer-error' }, h('h1', {}, 'This report could not be opened'), h('p', {}, message)));
  document.body.dataset.state = 'error';
}

function load(): Bundle | undefined {
  const el = document.getElementById(EMBED_ID);
  if (!el?.textContent) {
    fail('The report data is missing from this file.');
    return undefined;
  }
  try {
    return decodeBundleInline(el.textContent);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
    return undefined;
  }
}

function rel(state: ViewerState, t: number): number {
  return (t - state.bundle.meta.startedAt) / 1000;
}

function chip(label: string, value: string, tone = ''): HTMLElement {
  return h('span', { class: `chip ${tone}` }, h('span', { class: 'chip-label' }, label), value);
}

function seek(state: ViewerState, t: number): void {
  if (!state.replayer) return;
  const offset = Math.min(Math.max(0, t - state.replayStart), state.replayEnd - state.replayStart);
  state.replayer.pause(offset);
  state.playing = false;
  updatePlayer(state);
}

let updatePlayer: (state: ViewerState) => void = () => undefined;

function renderReplay(state: ViewerState, container: HTMLElement): void {
  const { bundle } = state;
  const stage = h('div', { class: 'stage', 'data-testid': 'replay-stage' });
  container.append(stage);
  if (bundle.dom.length < 2) {
    const shot = bundle.screenshots[bundle.screenshots.length - 1];
    if (shot?.dataUrl) stage.append(h('img', { class: 'stage-shot', src: shot.dataUrl, alt: 'Screenshot of the page' }));
    else stage.append(h('p', { class: 'empty' }, 'No replay was recorded for this report.'));
    return;
  }
  let replayer: Replayer;
  try {
    replayer = new Replayer(bundle.dom as never, {
      root: stage,
      skipInactive: false,
      showWarning: false,
      showDebug: false,
      mouseTail: false,
      triggerFocus: false,
      UNSAFE_replayCanvas: false,
      speed: 1,
    });
  } catch (err) {
    stage.append(h('p', { class: 'empty' }, `The replay could not be started: ${err instanceof Error ? err.message : String(err)}`));
    return;
  }
  state.replayer = replayer;
  const meta = replayer.getMetaData();
  state.replayStart = meta.startTime;
  state.replayEnd = meta.endTime;

  // Make sure the replay frame can never run scripts, whatever the player defaults are.
  const frame = stage.querySelector('iframe');
  if (frame) {
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', 'Replay of the page');
  }

  const fit = () => {
    const wrapper = stage.querySelector<HTMLElement>('.replayer-wrapper');
    if (!wrapper || !frame) return;
    const w = Number(frame.getAttribute('width')) || frame.offsetWidth || 1280;
    const fh = Number(frame.getAttribute('height')) || frame.offsetHeight || 720;
    const scale = Math.min(stage.clientWidth / w, 1);
    wrapper.style.transform = `scale(${scale})`;
    wrapper.style.transformOrigin = 'top left';
    stage.style.height = `${Math.round(fh * scale)}px`;
  };
  new ResizeObserver(fit).observe(stage);
  replayer.on('resize', () => setTimeout(fit, 0));
  setTimeout(fit, 0);

  const playBtn = h('button', { class: 'btn', 'data-testid': 'play' }, 'Play');
  const time = h('span', { class: 'time', 'data-testid': 'replay-time' }, '0:00.0');
  const total = (state.replayEnd - state.replayStart) / 1000;
  const scrub = h('input', { type: 'range', min: 0, max: Math.max(1, Math.round(total * 10)), value: 0, class: 'scrub', 'aria-label': 'Replay position' }) as HTMLInputElement;
  const speed = h('select', { class: 'speed', 'aria-label': 'Replay speed' }, ...['0.5', '1', '2', '4'].map((s) => h('option', { value: s, selected: s === '1' }, `${s}x`))) as HTMLSelectElement;
  const markers = h('div', { class: 'markers' });
  for (const item of buildTimeline(bundle)) {
    if (item.kind !== 'step' && item.level === 'info') continue;
    if (item.t < state.replayStart || item.t > state.replayEnd) continue;
    const left = ((item.t - state.replayStart) / Math.max(1, state.replayEnd - state.replayStart)) * 100;
    markers.append(
      h('button', {
        class: `marker ${item.level} ${item.kind}`,
        style: `left:${left}%`,
        title: item.label,
        'aria-label': item.label,
        onclick: () => seek(state, item.t),
      }),
    );
  }

  updatePlayer = (s) => {
    if (!s.replayer) return;
    const now = s.replayer.getCurrentTime();
    time.textContent = `${formatClock(now / 1000)} / ${formatClock(total)}`;
    scrub.value = String(Math.round(now / 100));
    playBtn.textContent = s.playing ? 'Pause' : 'Play';
  };

  playBtn.addEventListener('click', () => {
    if (state.playing) {
      replayer.pause();
      state.playing = false;
    } else {
      const at = replayer.getCurrentTime();
      replayer.play(at >= state.replayEnd - state.replayStart - 50 ? 0 : at);
      state.playing = true;
    }
    updatePlayer(state);
  });
  scrub.addEventListener('input', () => {
    replayer.pause(Number(scrub.value) * 100);
    state.playing = false;
    updatePlayer(state);
  });
  speed.addEventListener('change', () => replayer.setConfig({ speed: Number(speed.value) }));
  replayer.on('finish', () => {
    state.playing = false;
    updatePlayer(state);
  });
  setInterval(() => state.playing && updatePlayer(state), 100);
  replayer.pause(0);
  updatePlayer(state);

  container.append(h('div', { class: 'controls' }, playBtn, time, h('div', { class: 'scrub-wrap' }, scrub, markers), speed));
}

function timeButton(state: ViewerState, t: number): HTMLElement {
  return h('button', { class: 'at', title: 'Show this moment in the replay', onclick: () => seek(state, t) }, `${rel(state, t).toFixed(1)}s`);
}

function renderOverview(state: ViewerState, panel: HTMLElement): void {
  const s = summarize(state.bundle);
  const suspects = findSuspects(state.bundle).slice(0, 5);
  panel.append(h('h2', {}, 'Likely cause'));
  if (!suspects.length) panel.append(h('p', { class: 'muted' }, 'No errors, failed requests or layout problems were found. Check the steps and the replay.'));
  const list = h('ol', { class: 'suspects', 'data-testid': 'suspects' });
  suspects.forEach((x: Suspect) => list.append(h('li', { class: `suspect ${x.kind}` }, h('div', { class: 'suspect-title' }, x.title, ' ', timeButton(state, x.at)), h('div', { class: 'muted' }, x.reason))));
  panel.append(list);
  panel.append(
    h('div', { class: 'stats' },
      chip('Errors', String(s.errorCount), s.errorCount ? 'bad' : ''),
      chip('Failed requests', String(s.failedRequestCount), s.failedRequestCount ? 'bad' : ''),
      chip('Requests', String(s.requestCount)),
      chip('Steps', String(s.steps.length)),
      chip('Likely area', s.likelyArea),
    ),
  );
  const notes = [...s.notCaptured];
  if (s.maskedValues) notes.unshift(`${s.maskedValues} sensitive values were masked before this report was saved.`);
  if (state.bundle.redaction.maskInputs) notes.push('Typed values are masked.');
  if (state.bundle.video) notes.push(`A video was recorded separately as ${state.bundle.video.file}.`);
  if (notes.length) {
    panel.append(h('h3', {}, 'Notes'));
    const ul = h('ul', { class: 'notes', 'data-testid': 'notes' });
    notes.forEach((n) => ul.append(h('li', {}, n)));
    panel.append(ul);
  }
  if (state.bundle.meta.description) panel.append(h('h3', {}, 'What the reporter said'), h('p', { class: 'description' }, state.bundle.meta.description));
}

function renderSteps(state: ViewerState, panel: HTMLElement): void {
  if (!state.bundle.steps.length) {
    panel.append(h('p', { class: 'muted' }, 'No steps were recorded.'));
    return;
  }
  const ol = h('ol', { class: 'steps', 'data-testid': 'steps' });
  for (const step of state.bundle.steps) ol.append(h('li', {}, timeButton(state, step.t), ' ', describeStep(step)));
  panel.append(ol);
}

function renderConsole(state: ViewerState, panel: HTMLElement): void {
  const filters = h('div', { class: 'filters' });
  const list = h('div', { class: 'log', 'data-testid': 'console' });
  const draw = () => {
    clear(filters);
    for (const level of ['all', 'error', 'warn'] as const) {
      filters.append(h('button', { class: `filter ${state.consoleLevel === level ? 'on' : ''}`, onclick: () => { state.consoleLevel = level; draw(); } }, level === 'all' ? 'All' : level === 'error' ? 'Errors' : 'Warnings'));
    }
    clear(list);
    const rows = state.bundle.console.filter((c) => state.consoleLevel === 'all' || c.level === state.consoleLevel);
    if (!rows.length) list.append(h('p', { class: 'muted' }, 'Nothing here.'));
    for (const c of rows) {
      const body = h('div', { class: 'log-body' }, h('pre', { class: 'log-message' }, c.message));
      if (c.stack && c.stack !== c.message) {
        const details = h('details', {}, h('summary', {}, 'Stack trace'), h('pre', { class: 'stack' }, c.stack));
        body.append(details);
      }
      if (c.file) body.append(h('div', { class: 'muted small' }, `${c.file}${c.line ? `:${c.line}:${c.column ?? 0}` : ''}`));
      list.append(
        h('div', { class: `log-row ${c.level}` },
          timeButton(state, c.t),
          h('span', { class: `badge ${c.level}` }, c.level),
          body,
          c.count > 1 ? h('span', { class: 'count', title: 'Times this line repeated' }, `×${c.count}`) : null,
        ),
      );
    }
  };
  draw();
  panel.append(filters, list);
}

function kv(record: Record<string, string>): HTMLElement {
  const entries = Object.entries(record);
  if (!entries.length) return h('p', { class: 'muted small' }, 'None recorded.');
  const table = h('table', { class: 'kv' });
  for (const [k, v] of entries) table.append(h('tr', {}, h('th', {}, k), h('td', {}, v)));
  return table;
}

function bodyView(label: string, body: NetworkEntry['requestBody']): HTMLElement | null {
  if (!body) return null;
  let content: HTMLElement;
  if (body.text !== undefined) {
    let text = body.text;
    if (body.kind === 'json') {
      try {
        text = JSON.stringify(JSON.parse(body.text), null, 2);
      } catch {
        // keep as is
      }
    }
    content = h('pre', { class: 'body' }, text);
  } else {
    const why = { binary: 'Binary content, only details kept.', too_large: 'Too large to keep.', not_captured: 'Not captured.', unreadable: 'Could not be read.', empty: 'Empty.' }[body.reason ?? 'not_captured'];
    content = h('p', { class: 'muted small' }, `${why} ${body.mimeType ?? ''} ${formatBytes(body.size)}`.trim());
  }
  return h('div', {}, h('h4', {}, label), content);
}

function renderNetwork(state: ViewerState, panel: HTMLElement): void {
  const filters = h('div', { class: 'filters' });
  const table = h('div', { class: 'net', 'data-testid': 'network' });
  const draw = () => {
    clear(filters);
    for (const f of ['all', 'failed'] as const) {
      filters.append(h('button', { class: `filter ${state.networkFilter === f ? 'on' : ''}`, onclick: () => { state.networkFilter = f; draw(); } }, f === 'all' ? 'All' : 'Failed'));
    }
    clear(table);
    const rows = state.bundle.network.filter((n) => state.networkFilter === 'all' || isFailedRequest(n));
    if (!rows.length) table.append(h('p', { class: 'muted' }, 'No requests here.'));
    for (const n of rows) {
      const failed = isFailedRequest(n);
      const details = h('details', { class: `net-row ${failed ? 'bad' : ''}` },
        h('summary', {},
          timeButton(state, n.t),
          h('span', { class: 'method' }, n.method),
          h('span', { class: 'url', title: n.url }, shortUrl(n.url)),
          h('span', { class: `status ${failed ? 'bad' : ''}` }, n.error ? 'failed' : n.status !== undefined ? String(n.status) : n.type),
          h('span', { class: 'muted small' }, n.durationMs !== undefined ? `${Math.round(n.durationMs)} ms` : ''),
        ),
        h('div', { class: 'net-details' },
          h('p', { class: 'small' }, h('strong', {}, 'URL '), n.url),
          n.error ? h('p', { class: 'small bad-text' }, h('strong', {}, 'Error '), n.error) : null,
          h('h4', {}, 'Request headers'), kv(n.requestHeaders),
          h('h4', {}, 'Response headers'), kv(n.responseHeaders),
          bodyView('Request body', n.requestBody),
          bodyView('Response body', n.responseBody),
        ),
      );
      table.append(details);
    }
  };
  draw();
  panel.append(filters, table);
}

function renderScreenshots(state: ViewerState, panel: HTMLElement): void {
  if (!state.bundle.screenshots.length) {
    panel.append(h('p', { class: 'muted' }, 'No screenshots in this report.'));
    return;
  }
  for (const s of state.bundle.screenshots) {
    if (!s.dataUrl) continue;
    panel.append(h('figure', { class: 'shot' }, h('img', { src: s.dataUrl, alt: s.label ?? 'Screenshot' }), h('figcaption', { class: 'muted small' }, `${s.label ?? 'Screenshot'} at ${rel(state, s.t).toFixed(1)}s${s.annotated ? ', with notes drawn on it' : ''}`)));
  }
}

function renderDevice(state: ViewerState, panel: HTMLElement): void {
  const e = state.bundle.environment;
  panel.append(
    kv({
      Page: e.url,
      Title: e.title ?? '',
      Browser: `${e.browser.name} ${e.browser.version}`,
      OS: `${e.os.name} ${e.os.version}`.trim(),
      Viewport: `${e.viewport.width} × ${e.viewport.height}`,
      Screen: `${e.screen.width} × ${e.screen.height} at ${e.screen.pixelRatio}x`,
      Language: e.language ?? '',
      'Time zone': e.timezone ?? '',
      'User agent': e.userAgent,
      'Report made': state.bundle.meta.createdAt,
      'Made with': `${state.bundle.meta.generator.name} ${state.bundle.meta.generator.version}`,
    }),
  );
}

function download(name: string, bytes: Uint8Array | string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

function render(bundle: Bundle): void {
  const state: ViewerState = { bundle, replayStart: bundle.meta.startedAt, replayEnd: bundle.meta.endedAt, playing: false, tab: 'overview', consoleLevel: 'all', networkFilter: 'all' };
  const s = summarize(bundle);
  const app = document.getElementById('app')!;
  clear(app);
  document.title = `Bug report: ${firstLine(s.title, 80)}`;

  const copyBtn = h('button', { class: 'btn ghost' }, 'Copy Markdown');
  copyBtn.addEventListener('click', () => {
    const md = toMarkdown(bundle);
    if (!navigator.clipboard) {
      download('bug-report.md', md, 'text/markdown');
      return;
    }
    navigator.clipboard.writeText(md).then(
      () => {
        copyBtn.textContent = 'Copied';
      },
      () => download('bug-report.md', md, 'text/markdown'),
    );
  });
  const zipBtn = h('button', { class: 'btn ghost', title: 'The same data as a bundle that other tools can read' }, 'Save bundle (.zip)');
  zipBtn.addEventListener('click', () => download(`${bundle.meta.id}.reportthebug.zip`, encodeBundleZip(bundle), 'application/zip'));

  app.append(
    h('header', { class: 'top' },
      h('div', {},
        h('div', { class: 'brand' }, 'reportthebug report'),
        h('h1', { 'data-testid': 'title' }, s.title),
        h('div', { class: 'meta' },
          chip('Page', shortUrl(s.page)),
          chip('Browser', s.browser),
          chip('OS', s.os || 'Unknown'),
          chip('Viewport', s.viewport),
          chip('Made', new Date(bundle.meta.createdAt).toLocaleString()),
        ),
      ),
      h('div', { class: 'actions' }, copyBtn, zipBtn),
    ),
  );

  const left = h('section', { class: 'left' });
  const right = h('section', { class: 'right' });
  app.append(h('main', { class: 'grid' }, left, right));
  renderReplay(state, left);

  const timeline = h('div', { class: 'timeline', 'data-testid': 'timeline' }, h('h3', {}, 'Timeline'));
  const items = buildTimeline(bundle).filter((i: TimelineItem) => i.kind !== 'replay');
  for (const item of items.slice(-300)) {
    timeline.append(h('div', { class: `tl ${item.level} ${item.kind}` }, timeButton(state, item.t), h('span', { class: 'tl-kind' }, item.kind), h('span', { class: 'tl-label' }, item.label)));
  }
  left.append(timeline);

  const tabs: Array<[Tab, string]> = [
    ['overview', 'Overview'],
    ['steps', `Steps (${bundle.steps.length})`],
    ['console', `Console (${bundle.console.length})`],
    ['network', `Network (${bundle.network.length})`],
    ['screenshots', `Screenshots (${bundle.screenshots.length})`],
    ['device', 'Device'],
  ];
  const tabBar = h('nav', { class: 'tabs', role: 'tablist' });
  const panel = h('div', { class: 'panel', role: 'tabpanel' });
  const show = (tab: Tab) => {
    state.tab = tab;
    clear(tabBar);
    for (const [id, label] of tabs) {
      tabBar.append(h('button', { class: `tab ${id === tab ? 'on' : ''}`, role: 'tab', 'aria-selected': id === tab ? 'true' : 'false', 'data-tab': id, onclick: () => show(id) }, label));
    }
    clear(panel);
    ({ overview: renderOverview, steps: renderSteps, console: renderConsole, network: renderNetwork, screenshots: renderScreenshots, device: renderDevice })[tab](state, panel);
  };
  right.append(tabBar, panel);
  show('overview');
  document.body.dataset.state = 'ready';
  document.body.dataset.errors = String(s.errorCount);
  document.body.dataset.failedRequests = String(s.failedRequestCount);
}

const bundle = load();
if (bundle) {
  try {
    render(bundle);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}
