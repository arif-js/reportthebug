/**
 * Goal tests 14 and 15 against the real GitHub and Linear APIs.
 * They run only when the env vars below are set, and are skipped otherwise:
 *   REPORTTHEBUG_TEST_GITHUB_TOKEN and REPORTTHEBUG_TEST_GITHUB_REPO (owner/name)
 *   REPORTTHEBUG_TEST_LINEAR_KEY and REPORTTHEBUG_TEST_LINEAR_TEAM (team id or key)
 * Each run leaves one issue (and on GitHub one secret gist) in the test place.
 */
import { describe, expect, it } from 'vitest';
import { parseGitHubRepo, sendReportToGitHub, sendReportToLinear, verifyGitHub, verifyLinear } from '../src/index.js';

const env = process.env;
const ghToken = env.REPORTTHEBUG_TEST_GITHUB_TOKEN ?? '';
const ghRepo = env.REPORTTHEBUG_TEST_GITHUB_REPO ?? '';
const linKey = env.REPORTTHEBUG_TEST_LINEAR_KEY ?? '';
const linTeam = env.REPORTTHEBUG_TEST_LINEAR_TEAM ?? '';

const stamp = new Date().toISOString();
const marker = `reportthebug-live-${Date.now()}`;
const report = { filename: `${marker}.html`, html: `<!doctype html><html><body><h1>reportthebug live test</h1><p>${marker}</p></body></html>` };

describe.skipIf(!ghToken || !ghRepo)('test 14 (live): GitHub issue with a reachable report', () => {
  it('creates an issue whose body links a secret gist that serves the report', { timeout: 60_000 }, async () => {
    const parsed = parseGitHubRepo(ghRepo);
    expect(parsed, 'REPORTTHEBUG_TEST_GITHUB_REPO must look like owner/name').toBeDefined();
    const { owner, repo } = parsed!;
    const info = await verifyGitHub({ token: ghToken, owner, repo });
    expect(info.fullName.toLowerCase()).toBe(`${owner}/${repo}`.toLowerCase());

    const out = await sendReportToGitHub({
      token: ghToken,
      owner,
      repo,
      issue: { title: `reportthebug live test ${stamp}`, body: `## Live test\n\nMarker: ${marker}`, labels: ['bug'] },
      report,
      attachAs: 'gist',
    });
    expect(out.issueUrl).toMatch(/^https:\/\//);
    expect(out.gistUrl).toBeDefined();

    const issueRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${out.issueNumber}`, {
      headers: { Authorization: `Bearer ${ghToken}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    expect(issueRes.status).toBe(200);
    const issue = (await issueRes.json()) as { title: string; body: string };
    expect(issue.title).toBe(`reportthebug live test ${stamp}`);
    expect(issue.body).toContain(marker);
    expect(issue.body).toContain(out.gistUrl!);

    const raw = await fetch(out.gistRawUrl!);
    expect(raw.status).toBe(200);
    expect(await raw.text()).toContain(marker);
  });
});

describe.skipIf(!linKey || !linTeam)('test 15 (live): Linear issue with an uploaded report', () => {
  it('creates an issue whose description links the uploaded file', { timeout: 60_000 }, async () => {
    const { teams } = await verifyLinear({ apiKey: linKey });
    const team = teams.find((t) => t.id === linTeam || t.key.toLowerCase() === linTeam.toLowerCase());
    expect(team, 'REPORTTHEBUG_TEST_LINEAR_TEAM must be a team id or key the key can see').toBeDefined();

    const out = await sendReportToLinear({
      apiKey: linKey,
      teamId: team!.id,
      issue: { title: `reportthebug live test ${stamp}`, body: `## Live test\n\nMarker: ${marker}` },
      report,
    });
    expect(out.identifier).toMatch(new RegExp(`^${team!.key}-\\d+$`));
    expect(out.issueUrl).toMatch(/^https:\/\/linear\.app\//);
    expect(out.fileUrl).toMatch(/^https:\/\//);

    const asset = await fetch(out.fileUrl!, { headers: { Authorization: linKey } });
    expect(asset.status).toBe(200);
    expect(await asset.text()).toContain(marker);
  });
});
