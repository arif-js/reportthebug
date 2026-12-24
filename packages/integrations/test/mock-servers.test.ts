/** Full send flows against the local mock servers, using the real global fetch. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IntegrationError, sendReportToGitHub, sendReportToLinear, verifyGitHub, verifyLinear } from '../src/index.js';
import { startMockGitHub, startMockLinear, type MockGitHub, type MockLinear } from './mock-servers.js';

const report = { filename: 'reportthebug-cart.html', html: '<!doctype html><html><body>cart report é</body></html>' };

describe('GitHub flows against the mock server', () => {
  let gh: MockGitHub;
  beforeAll(async () => {
    gh = await startMockGitHub({ token: 'ghp_mock', repos: ['acme/shop'] });
  });
  afterAll(async () => {
    await gh.close();
  });

  it('verifies the repo', async () => {
    const info = await verifyGitHub({ token: 'ghp_mock', owner: 'acme', repo: 'shop', apiBase: gh.url });
    expect(info.fullName).toBe('acme/shop');
    expect(info.canPush).toBe(true);
  });

  it('sends a report with a secret gist, and the gist raw URL serves the report back', async () => {
    const out = await sendReportToGitHub({
      token: 'ghp_mock',
      owner: 'acme',
      repo: 'shop',
      apiBase: gh.url,
      issue: { title: 'Cart crash', body: '## Summary', labels: ['bug'] },
      report,
      attachAs: 'gist',
    });
    expect(out.issueNumber).toBe(1);
    expect(gh.state.gists).toHaveLength(1);
    expect(gh.state.gists[0]?.public).toBe(false);
    const issue = gh.state.issues[0]!;
    expect(issue.title).toBe('Cart crash');
    expect(issue.labels).toEqual(['bug']);
    expect(issue.body).toContain(out.gistUrl!);
    const raw = await fetch(out.gistRawUrl!);
    expect(raw.status).toBe(200);
    expect(await raw.text()).toBe(report.html);
    const page = await fetch(out.issueUrl);
    expect(page.status).toBe(200);
  });

  it('sends a report with no attachment', async () => {
    const out = await sendReportToGitHub({ token: 'ghp_mock', owner: 'acme', repo: 'shop', apiBase: gh.url, issue: { title: 'T2', body: 'B', labels: [] }, report, attachAs: 'none' });
    expect(out.gistUrl).toBeUndefined();
    expect(gh.state.issues.at(-1)?.body).toMatch(/attached .*by the reporter/i);
  });

  it('drops labels the repo rejects and still makes the issue', async () => {
    gh.state.rejectLabels = true;
    try {
      const out = await sendReportToGitHub({ token: 'ghp_mock', owner: 'acme', repo: 'shop', apiBase: gh.url, issue: { title: 'T3', body: 'B', labels: ['bug'] }, attachAs: 'none' });
      expect(out.labelsDropped).toBe(true);
      expect(gh.state.issues.at(-1)?.labels).toEqual([]);
    } finally {
      gh.state.rejectLabels = false;
    }
  });

  it('a wrong token and an unknown repo give readable errors', async () => {
    const e1 = await verifyGitHub({ token: 'wrong', owner: 'acme', repo: 'shop', apiBase: gh.url }).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(IntegrationError);
    expect((e1 as IntegrationError).status).toBe(401);
    const e2 = await verifyGitHub({ token: 'ghp_mock', owner: 'acme', repo: 'nope', apiBase: gh.url }).catch((e: unknown) => e);
    expect((e2 as IntegrationError).status).toBe(404);
  });

  it('can fail the next request on demand', async () => {
    gh.state.nextError = { status: 500, message: 'boom' };
    const e = await verifyGitHub({ token: 'ghp_mock', owner: 'acme', repo: 'shop', apiBase: gh.url }).catch((x: unknown) => x);
    expect((e as IntegrationError).status).toBe(500);
    const ok = await verifyGitHub({ token: 'ghp_mock', owner: 'acme', repo: 'shop', apiBase: gh.url });
    expect(ok.fullName).toBe('acme/shop');
  });
});

describe('Linear flows against the mock server', () => {
  let lin: MockLinear;
  beforeAll(async () => {
    lin = await startMockLinear({ apiKey: 'lin_api_mock' });
  });
  afterAll(async () => {
    await lin.close();
  });

  it('verifies the key and lists teams', async () => {
    const out = await verifyLinear({ apiKey: 'lin_api_mock', endpoint: lin.endpoint });
    expect(out.teams.map((t) => t.key)).toEqual(['ENG']);
  });

  it('uploads the report and makes an issue linking it; the asset serves the bytes back', async () => {
    const team = lin.state.teams[0]!;
    const out = await sendReportToLinear({ apiKey: 'lin_api_mock', endpoint: lin.endpoint, teamId: team.id, issue: { title: 'Cart crash', body: '## Summary' }, report });
    expect(out.identifier).toBe('ENG-1');
    expect(lin.state.uploads).toHaveLength(1);
    expect(lin.state.uploads[0]?.contentType).toBe('text/html');
    expect(lin.state.issues[0]?.description).toContain(out.fileUrl!);
    const asset = await fetch(out.fileUrl!);
    expect(await asset.text()).toBe(report.html);
  });

  it('a wrong key and an unknown team give readable errors', async () => {
    const e1 = await verifyLinear({ apiKey: 'wrong', endpoint: lin.endpoint }).catch((e: unknown) => e);
    expect((e1 as IntegrationError).status).toBe(401);
    const e2 = await sendReportToLinear({ apiKey: 'lin_api_mock', endpoint: lin.endpoint, teamId: 'missing', issue: { title: 'T', body: 'B' } }).catch((e: unknown) => e);
    expect(e2).toBeInstanceOf(IntegrationError);
    expect((e2 as IntegrationError).message).toMatch(/team/i);
  });
});

describe('mock servers answer browser preflights', () => {
  it('allows the Authorization header the extension sends', async () => {
    const gh = await startMockGitHub();
    const lin = await startMockLinear();
    try {
      for (const url of [`${gh.url}/repos/acme/shop/issues`, lin.endpoint]) {
        const res = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'chrome-extension://abc', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
        expect(res.status).toBe(204);
        expect(res.headers.get('access-control-allow-origin')).toBe('*');
        expect(res.headers.get('access-control-allow-headers')).toMatch(/authorization/i);
      }
    } finally {
      await gh.close();
      await lin.close();
    }
  });
});
