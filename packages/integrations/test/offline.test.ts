/** Goal test 16 at unit level: with offline mode on, no client function lets a request leave. */
import { describe, expect, it } from 'vitest';
import {
  OfflineModeError,
  createGitHubIssue,
  createLinearIssue,
  createSecretGist,
  sendReportToGitHub,
  sendReportToLinear,
  uploadLinearFile,
  verifyGitHub,
  verifyLinear,
  type ClientOptions,
} from '../src/index.js';
import { createFakeFetch, jsonResponse } from './fake-fetch.js';

const report = { filename: 'r.html', html: '<html></html>' };
const gh = { token: 't', owner: 'acme', repo: 'shop' };
const lin = { apiKey: 'k' };

const clients: Array<[string, (o: ClientOptions) => Promise<unknown>]> = [
  ['verifyGitHub', (o) => verifyGitHub({ ...gh, ...o })],
  ['createGitHubIssue', (o) => createGitHubIssue({ ...gh, title: 'T', body: 'B', labels: ['bug'], ...o })],
  ['createSecretGist', (o) => createSecretGist({ token: 't', filename: 'r.html', content: 'x', description: 'd', ...o })],
  ['sendReportToGitHub (gist)', (o) => sendReportToGitHub({ ...gh, issue: { title: 'T', body: 'B', labels: [] }, report, attachAs: 'gist', ...o })],
  ['sendReportToGitHub (none)', (o) => sendReportToGitHub({ ...gh, issue: { title: 'T', body: 'B', labels: [] }, report, attachAs: 'none', ...o })],
  ['verifyLinear', (o) => verifyLinear({ ...lin, ...o })],
  ['uploadLinearFile', (o) => uploadLinearFile({ ...lin, filename: 'r.html', contentType: 'text/html', content: 'x', ...o })],
  ['createLinearIssue', (o) => createLinearIssue({ ...lin, teamId: 't1', title: 'T', description: 'D', ...o })],
  ['sendReportToLinear', (o) => sendReportToLinear({ ...lin, teamId: 't1', issue: { title: 'T', body: 'B' }, report, ...o })],
];

describe('test 16 (unit): offline mode stops every request', () => {
  for (const [name, run] of clients) {
    it(`${name} makes zero fetch calls and throws OfflineModeError`, async () => {
      const fake = createFakeFetch(() => jsonResponse(200, {}));
      const err = await run({ fetch: fake.fetch, offline: () => true }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(OfflineModeError);
      expect(fake.calls).toHaveLength(0);
    });

    it(`${name} with an async offline check also makes zero calls`, async () => {
      const fake = createFakeFetch(() => jsonResponse(200, {}));
      await expect(run({ fetch: fake.fetch, offline: async () => true })).rejects.toBeInstanceOf(OfflineModeError);
      expect(fake.calls).toHaveLength(0);
    });
  }

  it('offline mode turned on halfway stops the rest of a flow', async () => {
    let offline = false;
    const fake = createFakeFetch(() => {
      offline = true;
      return jsonResponse(201, { id: 'g', html_url: 'https://gist.github.com/g', files: { 'r.html': { raw_url: 'https://gist.githubusercontent.com/raw/r.html' } } });
    });
    await expect(
      sendReportToGitHub({ ...gh, issue: { title: 'T', body: 'B', labels: [] }, report, attachAs: 'gist', fetch: fake.fetch, offline: () => offline }),
    ).rejects.toBeInstanceOf(OfflineModeError);
    expect(fake.calls).toHaveLength(1);
  });

  it('with no fetch passed in, the guard still wraps globalThis.fetch', async () => {
    const original = globalThis.fetch;
    let called = 0;
    globalThis.fetch = (async () => {
      called++;
      return jsonResponse(200, {});
    }) as typeof fetch;
    try {
      await expect(verifyGitHub({ ...gh, offline: () => true })).rejects.toBeInstanceOf(OfflineModeError);
      await expect(verifyLinear({ ...lin, offline: () => true })).rejects.toBeInstanceOf(OfflineModeError);
      expect(called).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });
});
