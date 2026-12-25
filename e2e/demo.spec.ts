/**
 * Records the README demo with the extension loaded: a coupon bug happens on the cart sample,
 * Report opens the review page, a GitHub issue is created, and the report file is opened offline.
 * GitHub is the local mock server, so nothing leaves the machine and no account is needed.
 * Not part of the normal test run; only playwright.demo.config.ts picks it up.
 * Run it with `pnpm demo`; scripts/demo-gif.sh turns the videos into docs/media/demo.gif.
 */
import { chromium, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMockGitHub } from '../packages/integrations/test/mock-servers';
import { EXTENSION, ROOT, SAMPLES, expect, pressReport, saveReport, setSettings, test as base } from './helpers';

const OUT = join(ROOT, 'demo-out');
const SIZE = { width: 1280, height: 720 };

/** The same browser as the extension tests, with every page recorded. */
const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const profile = mkdtempSync(join(tmpdir(), 'reportthebug-demo-'));
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      acceptDownloads: true,
      viewport: SIZE,
      recordVideo: { dir: join(profile, 'videos'), size: SIZE },
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    await use(context);
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  },
});

async function saveVideo(page: Page, name: string): Promise<void> {
  const video = page.video();
  await page.close();
  await video?.saveAs(join(OUT, name));
}

test('demo: from a bug to a GitHub issue', async ({ context, worker }) => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const github = await startMockGitHub();
  try {
    await setSettings(worker, { github: { token: 'ghp_mock', repo: 'acme/shop', apiBase: github.url, attachAs: 'none' } });

    const page = await context.newPage();
    await page.goto(`${SAMPLES}/cart/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await page.getByLabel('Coupon code').pressSequentially('BOGUS', { delay: 120 });
    await page.waitForTimeout(400);
    await page.getByTestId('apply-coupon').click();
    await page.waitForTimeout(2500);

    const review = await pressReport(context, worker, page);
    await saveVideo(page, '1-bug.webm');
    await expect(review.getByTestId('github-target')).toContainText('acme/shop');
    await review.waitForTimeout(2000);
    const { path } = await saveReport(review, 'demo-cart');
    const send = review.getByTestId('send-github');
    await send.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await review.waitForTimeout(1000);
    if (await review.getByTestId('confirm-public').count()) {
      await review.getByTestId('confirm-public').check();
      await review.waitForTimeout(700);
    }
    // The recording has no mouse pointer, so a ring shows which button is pressed.
    await send.evaluate((el) => Object.assign(el.style, { outline: '3px solid #f59e0b', outlineOffset: '3px' }));
    await review.waitForTimeout(1500);
    await send.click();
    await expect(review.getByTestId('result')).toContainText('Created issue #1');
    await review.getByTestId('result').evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await review.waitForTimeout(3000);
    await saveVideo(review, '2-review.webm');

    const viewer = await context.newPage();
    await context.setOffline(true);
    await viewer.goto(pathToFileURL(path).href, { waitUntil: 'domcontentloaded' });
    await expect(viewer.locator('body')).toHaveAttribute('data-state', 'ready');
    await expect(viewer.getByTestId('suspects')).toContainText('discount');
    await viewer.waitForTimeout(2000);
    for (const tab of [/Steps/, /Console/, /Network/]) {
      await viewer.getByRole('tab', { name: tab }).click();
      await viewer.waitForTimeout(1500);
    }
    await viewer.getByRole('tab', { name: /Overview/ }).click();
    await viewer.getByTestId('play').click();
    await viewer.waitForTimeout(3500);
    await saveVideo(viewer, '3-report.webm');
  } finally {
    await github.close();
  }
});
