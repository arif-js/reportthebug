/**
 * Records the README demo: a coupon bug happens on the cart sample, the report is built from
 * what the shared capture core kept, and the report file is opened offline and walked through.
 * Not part of the normal test run; only playwright.demo.config.ts picks it up.
 * Run it with `pnpm demo`; scripts/demo-gif.sh turns the videos into docs/media/demo.gif.
 */
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Bundle } from 'reportthebug-capture-core';
import { buildReportHtml } from '@reportthebug/report-viewer';
import { ROOT, SAMPLES, writeReport } from './helpers';

const CAPTURE = join(ROOT, 'e2e/.build/capture.js');
const OUT = join(ROOT, 'demo-out');

test('demo: from a bug to a report', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await page.addInitScript({ path: CAPTURE });
  await page.goto(`${SAMPLES}/cart/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.getByLabel('Coupon code').pressSequentially('BOGUS', { delay: 120 });
  await page.waitForTimeout(500);
  await page.getByTestId('apply-coupon').click();
  await page.waitForTimeout(2000);
  const bundle = (await page.evaluate(() => (window as unknown as { __bcFinish: () => unknown }).__bcFinish())) as Bundle;
  const pageVideo = page.video();
  await page.close();
  await pageVideo?.saveAs(join(OUT, '1-bug.webm'));

  const file = writeReport('demo-cart', buildReportHtml(bundle));
  const viewer = await page.context().newPage();
  await viewer.context().setOffline(true);
  await viewer.goto(pathToFileURL(file).href, { waitUntil: 'domcontentloaded' });
  await expect(viewer.locator('body')).toHaveAttribute('data-state', 'ready');
  await expect(viewer.getByTestId('suspects')).toContainText('discount');
  await viewer.waitForTimeout(2500);
  for (const tab of [/Steps/, /Console/, /Network/]) {
    await viewer.getByRole('tab', { name: tab }).click();
    await viewer.waitForTimeout(2200);
  }
  await viewer.getByRole('tab', { name: /Overview/ }).click();
  await viewer.getByTestId('play').click();
  await viewer.waitForTimeout(4000);
  const viewerVideo = viewer.video();
  await viewer.close();
  await viewerVideo?.saveAs(join(OUT, '2-report.webm'));
});
