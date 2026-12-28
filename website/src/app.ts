type ScenarioId = 'cart' | 'orders' | 'profile';
type TapeKind = 'step' | 'mask' | 'net' | 'err' | 'cls';
type ClientId = 'claude-code' | 'cursor' | 'vscode' | 'claude-desktop' | 'codex' | 'windsurf';

interface ReportSpec {
  filename: string;
  url: string;
  liveHref: string;
  area: string;
  title: string;
  cause: string;
  meta: string[];
  timeline: Array<{ t: string; text: string; fault?: boolean }>;
  toolCall: string;
  toolJson: string;
  diffHtml: string;
  verify: string;
}

interface SetupSpec {
  label: string;
  code: string;
}

const SCENARIO_URLS: Record<ScenarioId, string> = {
  cart: 'https://shop.example/cart/',
  orders: 'https://app.example/orders/',
  profile: 'https://app.example/profile/',
};

const REPORTS: Record<ScenarioId, ReportSpec> = {
  cart: {
    filename: 'reportthebug-cart.html',
    url: 'https://shop.example/cart/',
    liveHref: '/cart/',
    area: 'frontend',
    title: 'Uncaught TypeError in applyCoupon',
    cause: 'findCoupon() returns undefined for unknown codes, then code reads coupon.discount.',
    meta: ['Chrome · macOS', 'source map: src/cart/cart.ts:28', '1 error', 'masked input'],
    timeline: [
      { t: '00:01.2', text: 'click input#coupon' },
      { t: '00:02.0', text: 'input#coupon -> [masked]' },
      { t: '00:03.4', text: 'click button "Apply coupon"' },
      { t: '00:03.4', text: 'TypeError: Cannot read properties of undefined', fault: true },
    ],
    toolCall: 'get_errors("reportthebug-cart.html")',
    toolJson: `{
  "area": "frontend",
  "error": "TypeError: Cannot read properties of undefined (reading 'discount')",
  "mapped": "src/cart/cart.ts:28:46",
  "beforeStep": "click button#apply (Apply coupon)"
}`,
    diffHtml: `<span class="diff-del">- return total - total * (coupon as Coupon).discount;</span>
<span class="diff-add">+ if (!coupon) return total;</span>
<span class="diff-add">+ return total - total * coupon.discount;</span>`,
    verify: 'clickspec.test_from_report() passed in 1.2s',
  },
  orders: {
    filename: 'reportthebug-orders.html',
    url: 'https://app.example/orders/',
    liveHref: '/orders/',
    area: 'backend',
    title: 'GET /api/orders returned 500',
    cause: 'Backend answered 500 { error: "database connection refused" } while the UI showed a generic message.',
    meta: ['Chrome · macOS', 'Authorization: [masked]', 'status 500', '1 console.error'],
    timeline: [
      { t: '00:00.8', text: 'click button "Load orders"' },
      { t: '00:00.9', text: 'GET /api/orders?page=1 (Authorization: [masked])' },
      { t: '00:01.1', text: '500 database connection refused', fault: true },
      { t: '00:01.1', text: 'console.error src/orders/main.ts:14:13', fault: true },
    ],
    toolCall: 'get_failed_requests("reportthebug-orders.html")',
    toolJson: `{
  "area": "backend",
  "method": "GET",
  "url": "/api/orders?page=1",
  "status": 500,
  "headers": { "authorization": "[masked]" },
  "body": { "error": "database connection refused" }
}`,
    diffHtml: `<span class="diff-del">- status.textContent = 'Something went wrong. Please try again.';</span>
<span class="diff-add">+ status.textContent = 'Orders are temporarily unavailable (500).';</span>
<span class="diff-add">+ retryBtn.hidden = false;</span>`,
    verify: 'clickspec.test_from_report() passed in 1.4s',
  },
  profile: {
    filename: 'reportthebug-profile.html',
    url: 'https://app.example/profile/',
    liveHref: '/profile/',
    area: 'layout',
    title: 'Banner shift + 1600px horizontal overflow',
    cause: 'Show details prepends an unreserved banner (CLS 0.24) and appends a fixed-width table.',
    meta: ['Chrome · macOS', 'CLS 0.24', 'overflow +340px', '0 console errors'],
    timeline: [
      { t: '00:01.0', text: 'click button "Show details"' },
      { t: '00:01.1', text: 'layout shift CLS +0.24 on main', fault: true },
      { t: '00:01.1', text: 'horizontal overflow table#details-table (+340px)', fault: true },
    ],
    toolCall: 'get_report_summary("reportthebug-profile.html")',
    toolJson: `{
  "area": "layout",
  "layoutShift": 0.24,
  "overflowPx": 340,
  "culprit": "table#details-table (width: 1600px)",
  "beforeStep": "click button#details (Show details)"
}`,
    diffHtml: `<span class="diff-del">- table.style.width = '1600px';</span>
<span class="diff-add">+ table.style.width = '100%';</span>
<span class="diff-add">+ wrap.style.overflowX = 'auto';</span>`,
    verify: 'clickspec.test_from_report() passed in 0.9s',
  },
};

const SETUP_SNIPPETS: Record<ClientId, SetupSpec> = {
  'claude-code': {
    label: 'Run in your project folder',
    code: 'claude mcp add reportthebug -- npx -y reportthebug-mcp --include-downloads',
  },
  cursor: {
    label: '.cursor/mcp.json',
    code: `{
  "mcpServers": {
    "reportthebug": {
      "command": "npx",
      "args": ["-y", "reportthebug-mcp", "--include-downloads"]
    }
  }
}`,
  },
  vscode: {
    label: '.vscode/mcp.json',
    code: `{
  "servers": {
    "reportthebug": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "reportthebug-mcp", "--include-downloads"]
    }
  }
}`,
  },
  'claude-desktop': {
    label: 'claude_desktop_config.json',
    code: `{
  "mcpServers": {
    "reportthebug": {
      "command": "npx",
      "args": ["-y", "reportthebug-mcp", "--dir", "/path/to/your/project", "--include-downloads"]
    }
  }
}`,
  },
  codex: {
    label: 'Run in terminal',
    code: 'codex mcp add reportthebug -- npx -y reportthebug-mcp --include-downloads',
  },
  windsurf: {
    label: '~/.codeium/windsurf/mcp_config.json',
    code: `{
  "mcpServers": {
    "reportthebug": {
      "command": "npx",
      "args": ["-y", "reportthebug-mcp", "--include-downloads"]
    }
  }
}`,
  },
};

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

function formatTime(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalTenths = Math.floor(clamped / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

const startedAt = performance.now();
let frozenAt: number | null = null;
let activeScenario: ScenarioId = 'cart';
let isCaptured = false;
let clickCount = 0;
let keyCount = 0;
let errorCount = 0;
let activeClient: ClientId = 'claude-code';
let couponLoggedMask = false;

const recTimer = byId('rec-timer');
const recStatusPill = byId('rec-status-pill');
const recStatusText = byId('rec-status-text');
const cntClicks = byId('cnt-clicks');
const cntKeys = byId('cnt-keys');
const cntErrs = byId('cnt-errs');
const cntErrsWrap = byId('cnt-errs-wrap');
const specimenUrl = byId('specimen-url');
const specimenStateBadge = byId('specimen-state-badge');
const specimenHint = byId('specimen-hint');
const benchModeLabel = byId('bench-mode-label');
const actLive = byId('act-live');
const actReport = byId('act-report');
const shutterFlash = byId('shutter-flash');
const tapeList = byId('tape-list');
const btnReportBug = byId<HTMLButtonElement>('btn-report-bug');

function elapsedMs(): number {
  return (frozenAt ?? performance.now()) - startedAt;
}

function updateTimer(): void {
  const display = elapsedMs() % 180_000;
  recTimer.textContent = `${formatTime(display)} / 03:00`;
}

window.setInterval(updateTimer, 100);
updateTimer();

function syncCounters(): void {
  cntClicks.textContent = String(clickCount);
  cntKeys.textContent = String(keyCount);
  cntErrs.textContent = String(errorCount);
  cntErrsWrap.classList.toggle('has-error', errorCount > 0);
}

function appendTape(kind: TapeKind, msg: string, isError = false): void {
  const li = document.createElement('li');
  li.className = isError ? 'tape-row is-err' : 'tape-row';

  const t = document.createElement('span');
  t.className = 'tape-time';
  t.textContent = `+${formatTime(elapsedMs())}`;

  const k = document.createElement('span');
  k.className = `tape-kind k-${kind}`;
  k.textContent = kind;

  const m = document.createElement('span');
  m.className = 'tape-msg';
  if (msg.includes('[masked]')) {
    const parts = msg.split('[masked]');
    parts.forEach((part, idx) => {
      if (part) m.append(document.createTextNode(part));
      if (idx < parts.length - 1) {
        const badge = document.createElement('span');
        badge.className = 'tape-mask-tag';
        badge.textContent = '[masked]';
        m.append(badge);
      }
    });
  } else {
    m.textContent = msg;
  }

  li.append(t, k, m);
  tapeList.append(li);
  while (tapeList.children.length > 24) {
    tapeList.firstElementChild?.remove();
  }
  tapeList.scrollTop = tapeList.scrollHeight;
}

function seedTape(id: ScenarioId): void {
  tapeList.innerHTML = '';
  appendTape('step', `buffering ${SCENARIO_URLS[id]}`);
  if (id === 'cart') {
    appendTape('mask', 'input#coupon prefilled -> [masked]');
  } else if (id === 'orders') {
    appendTape('mask', 'auth header cached -> [masked]');
  } else {
    appendTape('step', 'viewport 1280x720 · CLS 0.00');
  }
}

function resetSpecimenUi(): void {
  couponLoggedMask = false;
  specimenStateBadge.textContent = 'READY';
  specimenStateBadge.classList.remove('is-error');
  btnReportBug.classList.remove('is-ready');
  specimenHint.textContent = 'Break it first, then capture the last 3 minutes.';

  const cartAlert = byId('cart-alert');
  cartAlert.hidden = true;
  cartAlert.textContent = '';

  const ordersStatus = byId('orders-status');
  ordersStatus.textContent = 'Idle. Click to fetch orders.';
  const ordersAlert = byId('orders-alert');
  ordersAlert.hidden = true;
  ordersAlert.textContent = '';

  byId('profile-banner-slot').innerHTML = '';
  byId('profile-overflow-slot').innerHTML = '';
  const profileAlert = byId('profile-alert');
  profileAlert.hidden = true;
  profileAlert.textContent = '';
}

function selectScenario(id: ScenarioId): void {
  activeScenario = id;
  isCaptured = false;
  frozenAt = null;
  recStatusPill.classList.remove('is-captured');
  recStatusText.textContent = 'BUFFERING';
  benchModeLabel.textContent = 'ACT 1 · LIVE SPECIMEN';
  actLive.hidden = false;
  actReport.hidden = true;
  specimenUrl.textContent = SCENARIO_URLS[id];

  document.querySelectorAll<HTMLButtonElement>('.spec-tab').forEach((tab) => {
    const selected = tab.dataset.scenario === id;
    tab.classList.toggle('is-active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });

  document.querySelectorAll<HTMLElement>('.mini-app').forEach((app) => {
    app.hidden = app.dataset.app !== id;
  });

  resetSpecimenUi();
  seedTape(id);
}

function triggerErrorState(badgeText: string): void {
  errorCount += 1;
  syncCounters();
  specimenStateBadge.textContent = badgeText;
  specimenStateBadge.classList.add('is-error');
  btnReportBug.classList.add('is-ready');
  specimenHint.textContent = 'Bug caught in buffer. Press Report bug to inspect.';
}

function renderReport(id: ScenarioId): void {
  const rep = REPORTS[id];
  byId('report-filename').textContent = rep.filename;
  const link = byId<HTMLAnchorElement>('report-live-link');
  link.href = rep.liveHref;
  byId('rep-area').textContent = rep.area;
  byId('rep-title').textContent = rep.title;
  byId('rep-cause').textContent = rep.cause;
  byId('rep-tool-call').textContent = rep.toolCall;
  byId('rep-tool-json').textContent = rep.toolJson;
  byId('rep-diff').innerHTML = rep.diffHtml;
  byId('rep-verify').textContent = rep.verify;

  const metaEl = byId('rep-meta');
  metaEl.innerHTML = '';
  for (const chip of rep.meta) {
    const span = document.createElement('span');
    span.className = 'meta-chip';
    span.textContent = chip;
    metaEl.append(span);
  }

  const timelineEl = byId('rep-timeline');
  timelineEl.innerHTML = '';
  for (const entry of rep.timeline) {
    const li = document.createElement('li');
    if (entry.fault) li.className = 'is-fault';
    const time = document.createElement('span');
    time.className = 'tape-time';
    time.textContent = entry.t;
    const text = document.createElement('span');
    text.textContent = entry.text;
    li.append(time, text);
    timelineEl.append(li);
  }
}

function captureReport(): void {
  if (isCaptured) return;
  isCaptured = true;
  frozenAt = performance.now();
  recStatusPill.classList.add('is-captured');
  recStatusText.textContent = 'CAPTURED';
  benchModeLabel.textContent = 'ACT 2 · OFFLINE REPORT + MCP FIX';

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reveal = (): void => {
    renderReport(activeScenario);
    actLive.hidden = true;
    actReport.hidden = false;
  };

  if (prefersReduced) {
    reveal();
    return;
  }

  shutterFlash.classList.remove('is-flashing');
  void shutterFlash.offsetWidth;
  shutterFlash.classList.add('is-flashing');
  window.setTimeout(reveal, 120);
}

// Track real page interactions in top bar
document.addEventListener(
  'click',
  () => {
    clickCount += 1;
    syncCounters();
  },
  true,
);

document.addEventListener(
  'keydown',
  (ev) => {
    if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && ev.key.length === 1) {
      keyCount += 1;
      syncCounters();
    }
    if (ev.altKey && ev.shiftKey && ev.key.toLowerCase() === 'b') {
      ev.preventDefault();
      if (isCaptured) {
        selectScenario(activeScenario);
      } else {
        document.getElementById('bench')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        captureReport();
      }
    }
  },
  true,
);

// Scenario tab switching
document.querySelectorAll<HTMLButtonElement>('.spec-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const scenario = tab.dataset.scenario as ScenarioId | undefined;
    if (scenario) selectScenario(scenario);
  });
});

// Cart scenario
const demoCoupon = byId<HTMLInputElement>('demo-coupon');
demoCoupon.addEventListener('input', () => {
  if (!couponLoggedMask) {
    couponLoggedMask = true;
    appendTape('mask', 'input#coupon edited -> [masked]');
  }
});

byId('btn-apply-coupon').addEventListener('click', () => {
  appendTape('step', 'click button#apply (Apply coupon)');
  const alert = byId('cart-alert');
  alert.hidden = false;
  alert.textContent = "TypeError: Cannot read properties of undefined (reading 'discount') at src/cart/cart.ts:28:46";
  appendTape('err', "TypeError reading 'discount' at cart.ts:28", true);
  triggerErrorState('1 ERROR');
});

// Orders scenario
byId('btn-load-orders').addEventListener('click', () => {
  appendTape('step', 'click button#load (Load orders)');
  appendTape('net', 'GET /api/orders?page=1 (Authorization: [masked])');
  const status = byId('orders-status');
  status.textContent = 'Something went wrong. Please try again.';
  const alert = byId('orders-alert');
  alert.hidden = false;
  alert.textContent = 'HTTP 500 · { "error": "database connection refused" } · console.error at src/orders/main.ts:14:13';
  appendTape('err', '500 database connection refused', true);
  triggerErrorState('HTTP 500');
});

// Profile scenario
byId('btn-show-details').addEventListener('click', () => {
  appendTape('step', 'click button#details (Show details)');
  const bannerSlot = byId('profile-banner-slot');
  if (!bannerSlot.hasChildNodes()) {
    const banner = document.createElement('div');
    banner.className = 'jump-banner';
    banner.textContent = 'Your profile is 80% complete. Add a phone number to finish.';
    bannerSlot.append(banner);
  }
  const overflowSlot = byId('profile-overflow-slot');
  if (!overflowSlot.hasChildNodes()) {
    const table = document.createElement('table');
    table.className = 'overflow-table';
    const row = table.insertRow();
    for (const label of ['Member since 2021', 'Plan: Pro', 'Seats: 4', 'Region: EU', 'Invoices: 12']) {
      row.insertCell().textContent = label;
    }
    overflowSlot.append(table);
  }
  const alert = byId('profile-alert');
  alert.hidden = false;
  alert.textContent = 'Layout shift CLS +0.24 · table#details-table causes +340px horizontal overflow';
  appendTape('cls', 'layout shift CLS +0.24 on main');
  appendTape('err', 'horizontal overflow +340px (table#details-table)', true);
  triggerErrorState('CLS +0.24');
});

// Capture and reset controls
btnReportBug.addEventListener('click', captureReport);
byId('bar-report-btn').addEventListener('click', () => {
  document.getElementById('bench')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  captureReport();
});
byId('btn-reset-specimen').addEventListener('click', () => selectScenario(activeScenario));

// Hero copy command
const heroCopyBtn = byId<HTMLButtonElement>('hero-copy-cmd');
const heroCopyState = byId('hero-copy-state');
heroCopyBtn.addEventListener('click', async () => {
  const cmd = heroCopyBtn.dataset.copy ?? 'npx -y reportthebug-mcp --include-downloads';
  if (await copyText(cmd)) {
    heroCopyBtn.classList.add('is-copied');
    heroCopyState.textContent = 'Copied';
    window.setTimeout(() => {
      heroCopyBtn.classList.remove('is-copied');
      heroCopyState.textContent = 'Copy';
    }, 1600);
  }
});

// Privacy X-Ray slider
const xrayFrame = byId('xray-frame');
const xrayRange = byId<HTMLInputElement>('xray-range');
function syncXray(): void {
  xrayFrame.style.setProperty('--split', `${xrayRange.value}%`);
}
xrayRange.addEventListener('input', syncXray);
syncXray();

// MCP Setup tabs
const setupFile = byId('setup-file');
const setupCode = byId('setup-code');
const copySetupBtn = byId<HTMLButtonElement>('btn-copy-setup');

function renderClient(client: ClientId): void {
  activeClient = client;
  const spec = SETUP_SNIPPETS[client];
  setupFile.textContent = spec.label;
  setupCode.textContent = spec.code;
  document.querySelectorAll<HTMLButtonElement>('.setup-tab').forEach((tab) => {
    const selected = tab.dataset.client === client;
    tab.classList.toggle('is-active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });
}

document.querySelectorAll<HTMLButtonElement>('.setup-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const client = tab.dataset.client as ClientId | undefined;
    if (client) renderClient(client);
  });
});

copySetupBtn.addEventListener('click', async () => {
  const code = SETUP_SNIPPETS[activeClient].code;
  if (await copyText(code)) {
    copySetupBtn.classList.add('is-copied');
    copySetupBtn.textContent = 'Copied ✓';
    window.setTimeout(() => {
      copySetupBtn.classList.remove('is-copied');
      copySetupBtn.textContent = 'Copy';
    }, 1600);
  }
});

// Initial boot
seedTape('cart');
renderClient('claude-code');
