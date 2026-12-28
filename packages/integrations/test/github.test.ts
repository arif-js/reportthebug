import { describe, expect, it } from 'vitest';
import {
  GIST_FILE_LIMIT_BYTES,
  GIST_WARNING,
  IntegrationError,
  createGitHubIssue,
  createSecretGist,
  deleteSecretGist,
  parseGitHubRepo,
  sendReportToGitHub,
  verifyGitHub,
} from '../src/index.js';
import { createFakeFetch, jsonResponse, sequence } from './fake-fetch.js';

const token = 'ghp_test_token';

const repoJson = {
  id: 1,
  full_name: 'acme/shop',
  private: true,
  html_url: 'https://github.com/acme/shop',
  has_issues: true,
  permissions: { admin: false, push: true, pull: true },
};

const issueJson = (n = 7) => ({
  id: 100 + n,
  number: n,
  html_url: `https://github.com/acme/shop/issues/${n}`,
  url: `https://api.github.com/repos/acme/shop/issues/${n}`,
  title: 'x',
});

const gistJson = {
  id: 'abc123',
  html_url: 'https://gist.github.com/abc123',
  public: false,
  files: {
    'reportthebug-cart.html': {
      filename: 'reportthebug-cart.html',
      raw_url: 'https://gist.githubusercontent.com/u/abc123/raw/sha/reportthebug-cart.html',
    },
  },
};

async function caught(p: Promise<unknown>): Promise<IntegrationError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IntegrationError);
  return err as IntegrationError;
}

describe('GitHub request shapes', () => {
  it('verifyGitHub sends GET /repos/{owner}/{repo} with the right headers', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, repoJson));
    const info = await verifyGitHub({ token, owner: 'acme', repo: 'shop', fetch: fake.fetch });
    expect(info).toEqual({ fullName: 'acme/shop', private: true, htmlUrl: 'https://github.com/acme/shop', canPush: true, issuesEnabled: true });
    const call = fake.calls[0]!;
    expect(call.method).toBe('GET');
    expect(call.url).toBe('https://api.github.com/repos/acme/shop');
    expect(call.headers['accept']).toBe('application/vnd.github+json');
    expect(call.headers['x-github-api-version']).toBe('2022-11-28');
    expect(call.headers['authorization']).toBe(`Bearer ${token}`);
  });

  it('canPush is false when the permissions block is missing', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { ...repoJson, permissions: undefined }));
    const info = await verifyGitHub({ token, owner: 'acme', repo: 'shop', fetch: fake.fetch });
    expect(info.canPush).toBe(false);
  });

  it('uses a GitHub Enterprise Server API base, with or without a trailing slash', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, repoJson));
    await verifyGitHub({ token, owner: 'acme', repo: 'shop', apiBase: 'https://ghe.example.com/api/v3/', fetch: fake.fetch });
    expect(fake.calls[0]?.url).toBe('https://ghe.example.com/api/v3/repos/acme/shop');
  });

  it('createGitHubIssue sends POST with title, body and labels', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, issueJson(7)));
    const out = await createGitHubIssue({ token, owner: 'acme', repo: 'shop', title: 'Cart crash', body: 'Body', labels: ['bug'], fetch: fake.fetch });
    expect(out).toEqual({ number: 7, url: 'https://github.com/acme/shop/issues/7', apiUrl: 'https://api.github.com/repos/acme/shop/issues/7', labelsDropped: false });
    const call = fake.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe('https://api.github.com/repos/acme/shop/issues');
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.json).toEqual({ title: 'Cart crash', body: 'Body', labels: ['bug'] });
  });

  it('leaves labels out of the body when none are given', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, issueJson(1)));
    await createGitHubIssue({ token, owner: 'acme', repo: 'shop', title: 'T', body: 'B', fetch: fake.fetch });
    expect(fake.calls[0]?.json).toEqual({ title: 'T', body: 'B' });
  });

  it('retries once without labels when GitHub rejects them with 422', async () => {
    const fake = createFakeFetch(
      sequence(
        () => jsonResponse(422, { message: 'Validation Failed', errors: [{ resource: 'Label', code: 'invalid', field: 'labels' }] }),
        () => jsonResponse(201, issueJson(8)),
      ),
    );
    const out = await createGitHubIssue({ token, owner: 'acme', repo: 'shop', title: 'T', body: 'B', labels: ['bug', 'backend'], fetch: fake.fetch });
    expect(out.number).toBe(8);
    expect(out.labelsDropped).toBe(true);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.json).toEqual({ title: 'T', body: 'B', labels: ['bug', 'backend'] });
    expect(fake.calls[1]?.json).toEqual({ title: 'T', body: 'B' });
  });

  it('does not retry a 422 when there were no labels, and does not retry twice', async () => {
    const fake = createFakeFetch(() => jsonResponse(422, { message: 'Validation Failed', errors: [{ field: 'title', code: 'missing_field' }] }));
    const err = await caught(createGitHubIssue({ token, owner: 'acme', repo: 'shop', title: 'T', body: 'B', fetch: fake.fetch }));
    expect(err.status).toBe(422);
    expect(err.message).toMatch(/title missing_field/);
    expect(fake.calls).toHaveLength(1);

    const fake2 = createFakeFetch(() => jsonResponse(422, { message: 'Validation Failed' }));
    await caught(createGitHubIssue({ token, owner: 'acme', repo: 'shop', title: 'T', body: 'B', labels: ['bug'], fetch: fake2.fetch }));
    expect(fake2.calls).toHaveLength(2);
  });

  it('createSecretGist sends POST /gists with public false', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, gistJson));
    const out = await createSecretGist({ token, filename: 'reportthebug-cart.html', content: '<html>report</html>', description: 'Bug report', fetch: fake.fetch });
    expect(out).toEqual({ id: 'abc123', htmlUrl: 'https://gist.github.com/abc123', rawUrl: gistJson.files['reportthebug-cart.html'].raw_url });
    const call = fake.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe('https://api.github.com/gists');
    expect(call.json).toEqual({ description: 'Bug report', public: false, files: { 'reportthebug-cart.html': { content: '<html>report</html>' } } });
  });

  it('refuses a gist file over the safe cap before calling the API', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, gistJson));
    const big = 'a'.repeat(GIST_FILE_LIMIT_BYTES + 1);
    const err = await caught(createSecretGist({ token, filename: 'r.html', content: big, description: 'd', fetch: fake.fetch }));
    expect(err.status).toBe(413);
    expect(err.message).toMatch(/10 MB/);
    expect(fake.calls).toHaveLength(0);
  });

  it('counts the cap in bytes, not characters', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, gistJson));
    const multiByte = 'é'.repeat(GIST_FILE_LIMIT_BYTES / 2 + 1);
    await caught(createSecretGist({ token, filename: 'r.html', content: multiByte, description: 'd', fetch: fake.fetch }));
    expect(fake.calls).toHaveLength(0);
  });

  it('GIST_WARNING says in plain words that secret gists are unlisted, not private', () => {
    expect(GIST_WARNING).toMatch(/unlisted/i);
    expect(GIST_WARNING).toMatch(/not private/i);
    expect(GIST_WARNING).toMatch(/anyone with the link/i);
    expect(GIST_WARNING).not.toMatch(/\u2014/);
  });
});

describe('sendReportToGitHub', () => {
  const report = { filename: 'reportthebug-cart.html', html: '<html>full report</html>' };

  it('gist flow: makes the gist first, then the issue with a link to it', async () => {
    const fake = createFakeFetch((call) => (call.url.endsWith('/gists') ? jsonResponse(201, gistJson) : jsonResponse(201, issueJson(9))));
    const out = await sendReportToGitHub({
      token,
      owner: 'acme',
      repo: 'shop',
      issue: { title: 'Cart crash', body: '## Summary', labels: ['bug'] },
      report,
      attachAs: 'gist',
      fetch: fake.fetch,
    });
    expect(fake.calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST https://api.github.com/gists', 'POST https://api.github.com/repos/acme/shop/issues']);
    expect(out).toEqual({ issueUrl: 'https://github.com/acme/shop/issues/9', issueNumber: 9, gistUrl: 'https://gist.github.com/abc123', gistRawUrl: gistJson.files['reportthebug-cart.html'].raw_url, labelsDropped: false });
    const gistBody = fake.calls[0]?.json as { public: boolean; files: Record<string, { content: string }> };
    expect(gistBody.public).toBe(false);
    expect(gistBody.files['reportthebug-cart.html']?.content).toBe(report.html);
    const body = (fake.calls[1]?.json as { body: string }).body;
    expect(body.startsWith('## Summary')).toBe(true);
    expect(body).toContain('https://gist.github.com/abc123');
    expect(body).toContain(gistJson.files['reportthebug-cart.html'].raw_url);
    expect((fake.calls[1]?.json as { labels: string[] }).labels).toEqual(['bug']);
  });

  it('none flow: no gist, and the body tells the reader the file is attached by the reporter', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, issueJson(10)));
    const out = await sendReportToGitHub({ token, owner: 'acme', repo: 'shop', issue: { title: 'T', body: 'Summary', labels: [] }, report, attachAs: 'none', fetch: fake.fetch });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.url).toBe('https://api.github.com/repos/acme/shop/issues');
    expect(out).toEqual({ issueUrl: 'https://github.com/acme/shop/issues/10', issueNumber: 10, labelsDropped: false });
    const body = (fake.calls[0]?.json as { body: string }).body;
    expect(body).toContain('reportthebug-cart.html');
    expect(body).toMatch(/attached .*by the reporter/i);
    expect(fake.calls[0]?.json).not.toHaveProperty('labels');
  });

  it('gist flow without a report file fails before any call', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, gistJson));
    const err = await caught(sendReportToGitHub({ token, owner: 'acme', repo: 'shop', issue: { title: 'T', body: 'B', labels: [] }, attachAs: 'gist', fetch: fake.fetch }));
    expect(err.message).toMatch(/report file/i);
    expect(fake.calls).toHaveLength(0);
  });

  it('a report too large for a gist fails before any call', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, gistJson));
    const big = { filename: 'r.html', html: 'x'.repeat(GIST_FILE_LIMIT_BYTES + 10) };
    const err = await caught(sendReportToGitHub({ token, owner: 'acme', repo: 'shop', issue: { title: 'T', body: 'B', labels: [] }, report: big, attachAs: 'gist', fetch: fake.fetch }));
    expect(err.status).toBe(413);
    expect(fake.calls).toHaveLength(0);
  });

  it('when the issue fails after the gist was made, the error names the gist and includes reuse details', async () => {
    const fake = createFakeFetch((call) => (call.url.endsWith('/gists') ? jsonResponse(201, gistJson) : jsonResponse(404, { message: 'Not Found' })));
    const err = await caught(sendReportToGitHub({ token, owner: 'acme', repo: 'shop', issue: { title: 'T', body: 'B', labels: [] }, report, attachAs: 'gist', fetch: fake.fetch }));
    expect(err.status).toBe(404);
    expect(err.message).toContain('https://gist.github.com/abc123');
    expect(err.details).toMatchObject({
      gistId: 'abc123',
      gistUrl: 'https://gist.github.com/abc123',
      gistRawUrl: gistJson.files['reportthebug-cart.html'].raw_url,
    });
  });

  it('reuses existingGist on retry without uploading a second gist', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, issueJson(12)));
    const existingGist = {
      id: 'abc123',
      htmlUrl: 'https://gist.github.com/abc123',
      rawUrl: gistJson.files['reportthebug-cart.html'].raw_url,
    };
    const out = await sendReportToGitHub({
      token,
      owner: 'acme',
      repo: 'shop',
      issue: { title: 'Retry', body: 'Summary', labels: ['bug'] },
      report,
      attachAs: 'gist',
      existingGist,
      fetch: fake.fetch,
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.url).toBe('https://api.github.com/repos/acme/shop/issues');
    expect((fake.calls[0]?.json as { body: string }).body).toContain(existingGist.htmlUrl);
    expect(out.gistUrl).toBe(existingGist.htmlUrl);
    expect(out.gistRawUrl).toBe(existingGist.rawUrl);
  });

  it('deleteSecretGist sends DELETE and treats 204 and 404 as success', async () => {
    const okFake = createFakeFetch(() => new Response(null, { status: 204 }));
    await deleteSecretGist({ token, gistId: 'abc123', fetch: okFake.fetch });
    expect(okFake.calls[0]?.method).toBe('DELETE');
    expect(okFake.calls[0]?.url).toBe('https://api.github.com/gists/abc123');

    const goneFake = createFakeFetch(() => jsonResponse(404, { message: 'Not Found' }));
    await deleteSecretGist({ token, gistId: 'abc123', fetch: goneFake.fetch });
    expect(goneFake.calls).toHaveLength(1);
  });

  it('keeps the report link when a huge summary is cut to fit the body limit', async () => {
    const fake = createFakeFetch((call) => (call.url.endsWith('/gists') ? jsonResponse(201, gistJson) : jsonResponse(201, issueJson(11))));
    await sendReportToGitHub({ token, owner: 'acme', repo: 'shop', issue: { title: 'T', body: 'y'.repeat(80_000), labels: [] }, report, attachAs: 'gist', fetch: fake.fetch });
    const body = (fake.calls[1]?.json as { body: string }).body;
    expect(body.length).toBeLessThanOrEqual(65_536);
    expect(body).toContain('https://gist.github.com/abc123');
    expect(body).toMatch(/cut to fit/i);
  });
});

describe('GitHub error mapping', () => {
  const cases: Array<[number, RegExp, Record<string, string>?]> = [
    [401, /token.*wrong or (has )?expired/i],
    [403, /no access/i],
    [403, /rate limit/i, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) }],
    [404, /not found or the token cannot see it/i],
    [410, /turned off/i],
    [422, /rejected/i],
    [500, /GitHub is having trouble/i],
  ];
  for (const [status, pattern, headers] of cases) {
    it(`maps ${status}${headers ? ' (rate limited)' : ''} to a readable IntegrationError`, async () => {
      const fake = createFakeFetch(() => jsonResponse(status, { message: 'GitHub said no' }, headers));
      const err = await caught(verifyGitHub({ token, owner: 'acme', repo: 'shop', fetch: fake.fetch }));
      expect(err.service).toBe('github');
      expect(err.status).toBe(status);
      expect(err.message).toMatch(pattern);
    });
  }

  it('maps a 403 whose message mentions the rate limit to the rate limit message', async () => {
    const fake = createFakeFetch(() => jsonResponse(403, { message: 'You have exceeded a secondary rate limit.' }));
    const err = await caught(verifyGitHub({ token, owner: 'acme', repo: 'shop', fetch: fake.fetch }));
    expect(err.message).toMatch(/rate limit/i);
  });

  it('maps a network failure to status 0', async () => {
    const fake = createFakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const err = await caught(verifyGitHub({ token, owner: 'acme', repo: 'shop', fetch: fake.fetch }));
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/could not reach GitHub/i);
  });

  it('rejects an answer with an unexpected shape', async () => {
    const fake = createFakeFetch(() => jsonResponse(201, { hello: 'world' }));
    const err = await caught(createGitHubIssue({ token, owner: 'acme', repo: 'shop', title: 'T', body: 'B', fetch: fake.fetch }));
    expect(err.message).toMatch(/did not expect/i);
  });

  it('rejects a non JSON answer', async () => {
    const fake = createFakeFetch(() => new Response('<html>proxy login</html>', { status: 200 }));
    const err = await caught(verifyGitHub({ token, owner: 'acme', repo: 'shop', fetch: fake.fetch }));
    expect(err.message).toMatch(/did not expect/i);
  });

  it('refuses an empty token and a bad repo name without calling the API', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, repoJson));
    const e1 = await caught(verifyGitHub({ token: '  ', owner: 'acme', repo: 'shop', fetch: fake.fetch }));
    expect(e1.status).toBe(401);
    const e2 = await caught(verifyGitHub({ token, owner: 'acme', repo: '../evil', fetch: fake.fetch }));
    expect(e2.status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('parseGitHubRepo', () => {
  it('reads owner/name, URLs and .git suffixes', () => {
    expect(parseGitHubRepo('acme/shop')).toEqual({ owner: 'acme', repo: 'shop' });
    expect(parseGitHubRepo(' https://github.com/acme/shop.git ')).toEqual({ owner: 'acme', repo: 'shop' });
    expect(parseGitHubRepo('https://ghe.example.com/acme/shop/issues')).toEqual({ owner: 'acme', repo: 'shop' });
    expect(parseGitHubRepo('git@github.com:acme/shop.git')).toEqual({ owner: 'acme', repo: 'shop' });
  });

  it('returns undefined for input that is not a repo', () => {
    expect(parseGitHubRepo('')).toBeUndefined();
    expect(parseGitHubRepo('shop')).toBeUndefined();
    expect(parseGitHubRepo('a b/c')).toBeUndefined();
  });
});
