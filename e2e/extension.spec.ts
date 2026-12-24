/**
 * Browser tests with the extension loaded: goal tests 9, 10, 12 (capture side), 13, 14, 15, 16.
 * Reports made here are saved to test-results/reports/ for the MCP checks and test 20.
 */
import type { Worker } from '@playwright/test';
import { describeStep, isFailedRequest } from 'reportthebug-capture-core';
import { findSuspects, getErrors } from '@reportthebug/report-tools';
import { startMockGitHub, startMockLinear } from '../packages/integrations/test/mock-servers';
import { SAMPLES, expect, pressReport, saveReport, setSettings, test } from './helpers';

interface VideoHooks {
  videos: { put: (v: { id: string; mimeType: string; bytes: Uint8Array; startedAt: number; endedAt: number }) => Promise<void>; ids: () => Promise<string[]> };
  keepStoppedVideo: (v: { id: string; tabId: number; startedAt: number; endedAt: number; size: number }) => Promise<void>;
}

test.describe('test 9: each seeded bug shows up with the right step', () => {
  test('thrown error in the cart', async ({ context, worker }) => {
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/cart/`);
    await page.getByLabel('Coupon code').fill('BOGUS');
    await page.getByTestId('apply-coupon').click();
    await page.waitForTimeout(2500);
    const review = await pressReport(context, worker, page);
    const { bundle } = await saveReport(review, 'cart-thrown-error');

    const error = bundle.console.find((c) => c.level === 'error' && c.source === 'error');
    expect(error?.message).toContain("Cannot read properties of undefined (reading 'discount')");
    const before = bundle.steps.filter((s) => s.t <= error!.t).pop()!;
    expect(before.type).toBe('click');
    expect(before.target?.locators[0]).toMatchObject({ kind: 'testid', value: 'apply-coupon' });
    const typed = bundle.steps.find((s) => s.type === 'input');
    expect(typed).toMatchObject({ masked: true, value: '[masked]' });
    expect(JSON.stringify(bundle)).not.toContain('BOGUS');
    expect(bundle.dom.length).toBeGreaterThan(2);
    expect(bundle.screenshots).toHaveLength(1);
    expect(findSuspects(bundle)[0]).toMatchObject({ kind: 'uncaught-error' });
    const [mapped] = await getErrors(bundle);
    expect(mapped!.location).toContain('/cart/assets/app.min.js');
  });

  test('failed request on the orders page', async ({ context, worker }) => {
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/orders/`);
    await page.getByTestId('load-orders').click();
    await expect(page.getByRole('status')).toHaveText('Something went wrong. Please try again.');
    await page.waitForTimeout(2500);
    const review = await pressReport(context, worker, page);
    const { bundle } = await saveReport(review, 'orders-failed-request');

    const failed = bundle.network.find((n) => n.url.includes('/api/orders'));
    expect(failed).toMatchObject({ method: 'GET', status: 500, type: 'fetch' });
    expect(failed!.requestHeaders.authorization).toBe('[masked]');
    expect(failed!.responseBody?.text).toContain('database connection refused');
    const step = bundle.steps.find((s) => s.id === failed!.stepId)!;
    expect(describeStep(step)).toBe('Clicked [data-testid=load-orders]');
    expect(JSON.stringify(bundle)).not.toContain('sample-secret-token-123456');
    expect(bundle.console.some((c) => c.message.includes('Could not load orders: 500'))).toBe(true);
    expect(findSuspects(bundle).find((s) => s.kind === 'failed-request')?.title).toBe('GET /api/orders?page=1 returned 500');
  });

  test('broken layout on the profile page', async ({ context, worker }) => {
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/profile/`);
    await page.getByTestId('show-details').click();
    await page.waitForTimeout(2500);
    const review = await pressReport(context, worker, page);
    const { bundle } = await saveReport(review, 'profile-broken-layout');

    expect(bundle.layoutIssues.map((l) => l.selector)).toContain('#details-table');
    const click = bundle.steps.find((s) => s.type === 'click')!;
    expect(click.target?.locators[0]).toMatchObject({ kind: 'testid', value: 'show-details' });
    const kinds = findSuspects(bundle).map((s) => s.kind);
    expect(kinds).toContain('layout-overflow');
    expect(bundle.layoutShifts.length).toBeGreaterThan(0);
  });
});

test('test 10: Report 30 seconds after the bug still captures it', async ({ context, worker }) => {
  test.setTimeout(120_000);
  const page = await context.newPage();
  await page.goto(`${SAMPLES}/cart/`);
  await page.getByLabel('Coupon code').fill('NOPE');
  await page.getByTestId('apply-coupon').click();
  await page.waitForTimeout(30_000);
  const review = await pressReport(context, worker, page);
  const { bundle } = await saveReport(review, 'cart-after-30s');
  expect(bundle.console.some((c) => c.message.includes("reading 'discount'"))).toBe(true);
  expect(bundle.steps.some((s) => s.type === 'click')).toBe(true);
  expect(bundle.dom.some((d) => d.type === 2)).toBe(true);
});

test('the report spans a page reload', async ({ context, worker }) => {
  const page = await context.newPage();
  await page.goto(`${SAMPLES}/cart/`);
  await page.getByLabel('Coupon code').fill('X');
  await page.getByTestId('apply-coupon').click();
  await page.waitForTimeout(2500);
  await page.reload();
  await page.waitForTimeout(1000);
  const review = await pressReport(context, worker, page);
  const { bundle } = await saveReport(review, 'cart-reload');
  expect(bundle.console.some((c) => c.message.includes("reading 'discount'"))).toBe(true);
  expect(bundle.steps.some((s) => s.type === 'reload')).toBe(true);
});

test('test 12 (capture side): a page with scripts is captured without its scripts', async ({ context, worker }) => {
  const page = await context.newPage();
  await page.goto(`${SAMPLES}/hostile/`);
  await page.getByTestId('log').click();
  await page.waitForTimeout(2500);
  const review = await pressReport(context, worker, page);
  const { bundle } = await saveReport(review, 'hostile-page');
  expect(bundle.console.some((c) => c.message.includes('<img src=x'))).toBe(true);
  // rrweb drops script elements from the snapshot.
  expect(JSON.stringify(bundle.dom)).not.toContain('inline-script');
});

test('test 13: a strict content security policy page still captures network and console', async ({ context, worker }) => {
  const page = await context.newPage();
  const cspErrors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && /Content Security Policy|Trusted Type/i.test(m.text()) && cspErrors.push(m.text()));
  await page.goto(`${SAMPLES}/strict/`);
  await page.getByTestId('ping').click();
  await expect(page.locator('#out')).toHaveText('pinged');
  await page.waitForTimeout(2500);
  const review = await pressReport(context, worker, page);
  const { bundle } = await saveReport(review, 'strict-csp');
  expect(bundle.network.find((n) => n.url.endsWith('/api/ping'))).toMatchObject({ status: 200 });
  expect(bundle.console.some((c) => c.message === 'strict page error after ping 200')).toBe(true);
  expect(bundle.steps.some((s) => s.type === 'click')).toBe(true);
  expect(cspErrors).toEqual([]);
});

test('test 14: GitHub issue with a readable summary and a reachable report', async ({ context, worker }) => {
  const github = await startMockGitHub();
  try {
    await setSettings(worker, { github: { token: 'ghp_mock', repo: 'acme/shop', apiBase: github.url, attachAs: 'gist' } });
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/orders/`);
    await page.getByTestId('load-orders').click();
    await page.waitForTimeout(2500);
    const review = await pressReport(context, worker, page);
    await expect(review.getByTestId('github-target')).toContainText('acme/shop');
    const isPublic = await review.getByTestId('confirm-public').count();
    if (isPublic) await review.getByTestId('confirm-public').check();
    await review.getByTestId('send-github').click();
    await expect(review.getByTestId('result')).toContainText('Created issue #1');
    expect(github.state.issues).toHaveLength(1);
    const issue = github.state.issues[0]!;
    expect(issue.title).toContain('/api/orders');
    expect(issue.body).toContain('### Steps to reproduce');
    expect(issue.body).toContain('GET /api/orders?page=1');
    const gist = github.state.gists[0]!;
    expect(gist.public).toBe(false);
    const rawUrl = Object.values(gist.files)[0]!.raw_url;
    expect(issue.body).toContain(rawUrl);
    const raw = await (await fetch(rawUrl)).text();
    expect(raw).toContain('id="reportthebug-data"');
  } finally {
    await github.close();
  }
});

test('test 15: Linear issue with the report attached', async ({ context, worker }) => {
  const linear = await startMockLinear();
  try {
    await setSettings(worker, { linear: { apiKey: 'lin_api_mock', teamId: 'team-eng-0001', teamName: 'Engineering (ENG)', endpoint: linear.endpoint } });
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/cart/`);
    await page.getByLabel('Coupon code').fill('BAD');
    await page.getByTestId('apply-coupon').click();
    await page.waitForTimeout(2500);
    const review = await pressReport(context, worker, page);
    await review.getByTestId('send-linear').click();
    await expect(review.getByTestId('result')).toContainText('in Linear');
    expect(linear.state.issues).toHaveLength(1);
    const issue = linear.state.issues[0]!;
    expect(issue.title).toContain("reading 'discount'");
    expect(linear.state.uploads[0]!.content).toBeDefined();
    expect(issue.description).toContain(linear.state.uploads[0]!.assetUrl);
  } finally {
    await linear.close();
  }
});

test('test 16: offline mode sends nothing out of the extension', async ({ context, worker }) => {
  const github = await startMockGitHub();
  const outside: string[] = [];
  context.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith(SAMPLES) && !url.startsWith('chrome-extension://') && !url.startsWith('data:') && !url.startsWith('blob:')) outside.push(url);
  });
  try {
    await setSettings(worker, { offline: true, github: { token: 'ghp_mock', repo: 'acme/shop', apiBase: github.url, attachAs: 'gist' }, linear: { apiKey: 'lin_api_mock', teamId: 'team-eng-0001', teamName: 'ENG', endpoint: 'https://api.linear.app/graphql' } });
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/orders/`);
    await page.getByTestId('load-orders').click();
    await page.waitForTimeout(2500);
    const review = await pressReport(context, worker, page);
    await expect(review.getByTestId('offline-notice')).toBeVisible();
    await expect(review.getByTestId('send-github')).toHaveCount(0);
    await expect(review.getByTestId('send-linear')).toHaveCount(0);
    await saveReport(review, 'offline');
    await review.waitForTimeout(1000);
    expect(github.state.requests).toEqual([]);
    expect(outside).toEqual([]);
    const failed = (await saveReport(review, 'offline-2')).bundle.network.filter(isFailedRequest);
    expect(failed.length).toBeGreaterThan(0);
  } finally {
    await github.close();
  }
});

test('Report on a browser page is refused with a reason', async ({ context, worker }) => {
  const page = await context.newPage();
  await page.goto('chrome://version');
  const result = await worker.evaluate(async () => {
    // Extensions cannot even read the address of browser pages unless the user clicked the
    // toolbar button there, so pick the newest tab.
    const tabs = await chrome.tabs.query({});
    const tab = tabs.sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0]!;
    const api = (globalThis as unknown as { __reportthebugTest: { report: (id: number) => Promise<{ ok: boolean; error?: string }> } }).__reportthebugTest;
    return api.report(tab.id!);
  });
  expect(result.ok).toBe(false);
  expect(result.error).toMatch(/cannot be captured|no page the extension can read/);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`settings fields are readable in ${colorScheme} mode`, async ({ context, worker }) => {
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme });
    await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    const colors = await page.getByLabel('GitHub repository').evaluate((el) => {
      const light = (color: string): number => {
        const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
        return 0.299 * r + 0.587 * g + 0.114 * b;
      };
      const field = getComputedStyle(el);
      return { back: light(field.backgroundColor), text: light(field.color), example: light(getComputedStyle(el, '::placeholder').color) };
    });
    expect(Math.abs(colors.text - colors.back)).toBeGreaterThan(150);
    expect(Math.abs(colors.example - colors.back)).toBeGreaterThan(90);
    expect(Math.abs(colors.example - colors.text)).toBeGreaterThan(40);
  });
}

test.describe('a video that was stopped before Report', () => {
  const keepVideo = (worker: Worker, url: string, id: string) =>
    worker.evaluate(
      async ([u, videoId]) => {
        const tab = (await chrome.tabs.query({})).find((t) => t.url === u)!;
        const api = (globalThis as unknown as { __reportthebugTest: VideoHooks }).__reportthebugTest;
        const now = Date.now();
        await api.videos.put({ id: videoId!, mimeType: 'video/webm', bytes: new Uint8Array([1, 2, 3]), startedAt: now - 1000, endedAt: now });
        await api.keepStoppedVideo({ id: videoId!, tabId: tab.id!, startedAt: now - 1000, endedAt: now, size: 3 });
      },
      [url, id],
    );
  const videoIds = (worker: Worker) => worker.evaluate(() => (globalThis as unknown as { __reportthebugTest: VideoHooks }).__reportthebugTest.videos.ids());

  test('goes with the next report from that tab', async ({ context, worker }) => {
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/cart/`);
    await keepVideo(worker, page.url(), 'vid-kept');
    const review = await pressReport(context, worker, page);
    await expect(review.getByRole('button', { name: 'Save video (.webm)' })).toBeVisible();
    await page.close();
    expect(await videoIds(worker)).toEqual(['vid-kept']);
  });

  test('is deleted when the tab closes', async ({ context, worker }) => {
    const page = await context.newPage();
    await page.goto(`${SAMPLES}/cart/`);
    await keepVideo(worker, page.url(), 'vid-dropped');
    expect(await videoIds(worker)).toEqual(['vid-dropped']);
    await page.close();
    await expect.poll(() => videoIds(worker)).toEqual([]);
  });
});
