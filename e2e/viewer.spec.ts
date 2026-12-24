/**
 * Report file tests in Chromium, Firefox and WebKit: goal tests 11 (opens offline) and 12
 * (captured page code never runs in the viewer). Each browser captures a real page with the
 * shared core, the report file is built from it, then opened from disk with the network off.
 */
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Bundle } from 'reportthebug-capture-core';
import { buildReportHtml } from '@reportthebug/report-viewer';
import { ROOT, SAMPLES, logBrowser, writeReport } from './helpers';

test.beforeEach(({ context }) => logBrowser(context));

const CAPTURE = join(ROOT, 'e2e/.build/capture.js');

async function captureReport(page: Page, path: string, act: (page: Page) => Promise<void>): Promise<Bundle> {
  await page.addInitScript({ path: CAPTURE });
  const loaded = page.waitForEvent('load', { timeout: 15_000 }).then(() => true, () => false);
  await page.goto(`${SAMPLES}${path}`, { waitUntil: 'domcontentloaded' });
  console.log(`[viewer test] ${path} load event fired: ${await loaded}`);
  await act(page);
  await page.waitForTimeout(1500);
  return (await page.evaluate(() => (window as unknown as { __bcFinish: () => unknown }).__bcFinish())) as Bundle;
}

async function openOffline(page: Page, file: string): Promise<void> {
  await page.context().setOffline(true);
  const outside: string[] = [];
  // A blocked attempt (the page's content security policy stops it in the browser) is fine;
  // a request that got an answer is not.
  page.on('requestfinished', (r) => {
    if (!r.url().startsWith('file:') && !r.url().startsWith('data:') && !r.url().startsWith('blob:') && !r.url().startsWith('about:')) outside.push(r.url());
  });
  await page.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready');
  expect(outside).toEqual([]);
}

test('test 11: the report opens offline', async ({ page, browserName }) => {
  const bundle = await captureReport(page, '/cart/', async (p) => {
    await p.getByLabel('Coupon code').fill('BOGUS');
    await p.getByTestId('apply-coupon').click();
  });
  const file = writeReport(`viewer-cart-${browserName}`, buildReportHtml(bundle));
  const viewer = await page.context().newPage();
  await openOffline(viewer, file);
  await expect(viewer.getByTestId('title')).toBeVisible();
  await expect(viewer.getByTestId('suspects')).toContainText('discount');
  await viewer.getByRole('tab', { name: /Console/ }).click();
  await expect(viewer.getByTestId('console')).toContainText('TypeError');
  await viewer.getByRole('tab', { name: /Steps/ }).click();
  await expect(viewer.getByTestId('steps')).toContainText('Clicked [data-testid=apply-coupon]');
  await expect(viewer.locator('[data-testid="replay-stage"] iframe')).toHaveCount(1);
  await viewer.getByTestId('play').click();
  await viewer.waitForTimeout(1000);
  await expect(viewer.getByTestId('replay-time')).not.toHaveText(/^0:00\.0 \//);
});

test('test 12: a captured page with script tags runs no script in the viewer', async ({ page, browserName }) => {
  const bundle = await captureReport(page, '/hostile/', async (p) => {
    await p.getByTestId('log').click();
    await p.locator('#clicky').click();
  });
  const html = buildReportHtml(bundle);
  const file = writeReport(`viewer-hostile-${browserName}`, html);
  const viewer = await page.context().newPage();
  const messages: string[] = [];
  await viewer.exposeFunction('__recordMessage', (m: string) => messages.push(m));
  await viewer.addInitScript(() => window.addEventListener('message', (e) => (window as unknown as { __recordMessage: (m: string) => void }).__recordMessage(String(e.data))));
  await openOffline(viewer, file);

  const frame = viewer.locator('[data-testid="replay-stage"] iframe');
  await expect(frame).toHaveCount(1);
  const sandbox = await frame.getAttribute('sandbox');
  expect(sandbox).not.toBeNull();
  expect(sandbox).not.toContain('allow-scripts');

  await viewer.getByTestId('play').click();
  await viewer.waitForTimeout(2500);
  await viewer.getByRole('tab', { name: /Console/ }).click();
  await expect(viewer.getByTestId('console')).toContainText('<img src=x onerror=');
  // The console line is shown as text, not turned into an element.
  await expect(viewer.getByTestId('console').locator('img')).toHaveCount(0);
  await viewer.waitForTimeout(500);

  expect(await viewer.locator('body').getAttribute('data-pwned')).toBeNull();
  expect(messages.filter((m) => m.includes('pwned'))).toEqual([]);
});
