import { chromium, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReport } from '@reportthebug/report-tools';
import type { Bundle } from 'reportthebug-capture-core';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const EXTENSION = join(ROOT, 'packages/extension-reporter/build-test');
export const SAMPLES = 'http://127.0.0.1:4173';
export const REPORTS_DIR = join(ROOT, 'test-results/reports');

type Fixtures = { context: BrowserContext; worker: Worker; extensionId: string };

/** A Chromium profile with the test build of the extension loaded. */
export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext(join(tmpdir(), `bc-profile-${Date.now()}-${Math.random()}`), {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
      viewport: { width: 1280, height: 720 },
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    logBrowser(context);
    await use(context);
    await context.close();
  },
  worker: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    worker.on('console', (m) => console.log(`[worker ${m.type()}] ${m.text()}`));
    // Register the capture scripts now (the same call the extension makes on install), so the
    // tests do not race the install event, and show why if it fails.
    const registered = await worker.evaluate(async () => {
      const api = (globalThis as unknown as { __reportthebugTest?: { syncContentScripts: () => Promise<void> } }).__reportthebugTest;
      if (!api) return { ok: false, detail: 'test hook missing: is this the test build?' };
      try {
        await api.syncContentScripts();
      } catch (err) {
        return { ok: false, detail: `syncContentScripts failed: ${err instanceof Error ? err.message : String(err)}` };
      }
      const scripts = await chrome.scripting.getRegisteredContentScripts();
      const perms = await chrome.permissions.getAll();
      return { ok: scripts.length === 2, detail: JSON.stringify({ scripts: scripts.map((x) => [x.id, x.world, x.matches]), origins: perms.origins }) };
    });
    console.log(`[fixture] content scripts: ${registered.detail}`);
    if (!registered.ok) throw new Error(`Capture scripts are not registered: ${registered.detail}`);
    await use(worker);
  },
  extensionId: async ({ worker }, use) => {
    await use(new URL(worker.url()).host);
  },
});

export const expect = test.expect;

/** Prints page errors and console errors to the test output, so CI logs show what went wrong. */
export function logBrowser(context: BrowserContext): void {
  let shown = 0;
  context.on('weberror', (e) => {
    if (shown++ > 5) return;
    const err = e.error();
    console.log(`[page error] ${err.message}\n${(err.stack ?? '').split('\n').slice(0, 25).join('\n')}`);
  });
  context.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.log(`[page ${m.type()}] ${m.location().url} ${m.text()}`);
  });
}

export async function expectEventually(fn: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await fn().catch(() => false)) return;
    if (Date.now() > end) throw new Error('Timed out waiting for a condition');
    await new Promise((r) => setTimeout(r, 200));
  }
}

export async function setSettings(worker: Worker, settings: Record<string, unknown>): Promise<void> {
  await worker.evaluate(async (s) => {
    const current = ((await chrome.storage.local.get('settings')).settings ?? {}) as Record<string, unknown>;
    await chrome.storage.local.set({ settings: { ...current, ...s } });
  }, settings);
}

/** Presses Report for the tab showing `page`, the same as the toolbar button, and returns the review page. */
export async function pressReport(context: BrowserContext, worker: Worker, page: Page): Promise<Page> {
  const url = page.url();
  const reviewPromise = context.waitForEvent('page', { predicate: (p) => p.url().includes('review.html') });
  const result = await worker.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === u);
    if (!tab?.id) return { ok: false, error: `no tab for ${u}` };
    const api = (globalThis as unknown as { __reportthebugTest: { report: (id: number) => Promise<{ ok: boolean; error?: string }> } }).__reportthebugTest;
    return api.report(tab.id);
  }, url);
  if (!result.ok) throw new Error(`Report failed: ${'error' in result ? result.error : ''}`);
  const review = await reviewPromise;
  await review.waitForLoadState('domcontentloaded');
  await review.getByTestId('save-html').waitFor();
  return review;
}

/** Clicks "Save report file" and reads the saved report back. */
export async function saveReport(review: Page, name: string): Promise<{ html: string; bundle: Bundle; path: string }> {
  const downloadPromise = review.waitForEvent('download');
  await review.getByTestId('save-html').click();
  const download = await downloadPromise;
  mkdirSync(REPORTS_DIR, { recursive: true });
  const path = join(REPORTS_DIR, `${name}.html`);
  await download.saveAs(path);
  const html = readFileSync(path, 'utf8');
  return { html, bundle: loadReport(html).bundle, path };
}

export function writeReport(name: string, html: string): string {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const path = join(REPORTS_DIR, `${name}.html`);
  writeFileSync(path, html);
  return path;
}
