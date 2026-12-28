import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { encodeBundleZip, type Bundle } from 'reportthebug-capture-core';
import { ALL_TOOLS, connect } from './client.js';
import { couponReport, reportHtml, tempDir, writeFile } from './fixture.js';

const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTQyIiwibmFtZSI6IkFsZXgifQ.c2lnbmF0dXJlLXZhbHVlLXNlY3JldA';
const BEARER = 'xyzBearerSecretValue12345';
const QUERY_TOKEN = 'qtok-9f8e7d6c5b4a';
// Made up, and joined here so secret scanners do not report it.
const API_KEY = ['sk', 'live', 'abcdefghijklmnopqrstuvwx'].join('-');
const SECRETS = [JWT, BEARER, QUERY_TOKEN, API_KEY];

/** Puts secrets into a bundle after assembly, so assembleBundle's masking never saw them. */
function leakyBundle(): Bundle {
  const bundle = couponReport({ screenshots: true });
  const err = bundle.console.find((c) => c.id === 'c1')!;
  err.message = `Uncaught Error: session expired for ${JWT}`;
  err.stack = `Error: token ${JWT}\n    at applyCoupon (http://localhost:4173/assets/app.min.js?token=${QUERY_TOKEN}:1:20)`;
  const failed = bundle.network.find((n) => n.id === 'n1')!;
  failed.url = `http://localhost:4173/api/coupons?token=${QUERY_TOKEN}&page=2`;
  failed.responseBody = { kind: 'json', mimeType: 'application/json', text: `{"error":"bad header Authorization: Bearer ${BEARER}","key":"${API_KEY}"}` };
  failed.requestBody = { kind: 'text', mimeType: 'text/plain', text: `Authorization: Bearer ${BEARER}` };
  bundle.steps[0]!.url = `http://localhost:4173/cart?token=${QUERY_TOKEN}`;
  bundle.meta.description = `Seen after login with ${JWT}`;
  bundle.environment.url = `http://localhost:4173/cart?token=${QUERY_TOKEN}`;
  bundle.console.push({ id: 'c9', t: bundle.meta.startedAt + 2150, level: 'error', source: 'console', message: `key ${API_KEY} rejected`, count: 1 });
  return bundle;
}

describe('test 19: masked values stay masked in every MCP answer', () => {
  let dir: string;
  let session: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    dir = tempDir();
    const bundle = leakyBundle();
    writeFile(join(dir, 'leaky.json'), JSON.stringify(bundle));
    // The file itself holds the raw secrets, so only the server's own masking can hide them.
    for (const secret of SECRETS) expect(JSON.stringify(bundle)).toContain(secret);
    writeFile(join(dir, 'leaky.reportthebug.zip'), encodeBundleZip(bundle));
    writeFile(join(dir, 'leaky.html'), reportHtml(bundle));
    session = await connect(dir);
  });

  afterAll(async () => {
    await session.close();
  });

  for (const file of ['leaky.json', 'leaky.reportthebug.zip', 'leaky.html']) {
    it(`no secret appears in any tool answer for ${file}`, async () => {
      const calls: Array<[string, Record<string, unknown>]> = [
        ['list_reports', {}],
        ['get_report_summary', { report: file }],
        ['get_errors', { report: file, repoRoot: dir }],
        ['get_failed_requests', { report: file }],
        ['get_repro_steps', { report: file }],
        ['get_timeline', { report: file }],
        ['get_timeline', { report: file, around: 'first-error' }],
        ['get_screenshot', { report: file }],
        ['find_suspects', { report: file }],
        ['draft_issue', { report: file }],
      ];
      expect(new Set(calls.map((c) => c[0]))).toEqual(new Set(ALL_TOOLS));
      for (const [name, args] of calls) {
        const { text, result } = await session.call(name, args);
        expect(result.isError, `${name} failed: ${text}`).toBeFalsy();
        for (const secret of SECRETS) expect(text, `${name} leaked a secret`).not.toContain(secret);
        if (name === 'get_report_summary' || name === 'get_failed_requests' || name === 'draft_issue') expect(text).toContain('[masked]');
      }
    });
  }

  it('error messages are masked too', async () => {
    writeFile(join(dir, `broken-${API_KEY}.reportthebug.zip`), 'not a zip');
    const { text, result } = await session.call('get_report_summary', { report: `broken-${API_KEY}.reportthebug.zip` });
    expect(result.isError).toBe(true);
    expect(text).not.toContain(API_KEY);
  });
});
