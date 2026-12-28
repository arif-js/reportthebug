/**
 * GitHub client (REST API) that runs with the user's own token.
 * Works with github.com and with GitHub Enterprise Server through apiBase.
 */
import * as z from 'zod/mini';
import { IntegrationError } from './errors.js';
import { guardedFrom, type ClientOptions, type FetchLike } from './guard.js';
import { byteLength, fitBody, formatMb, readBody, send, unexpected } from './http.js';

export const GITHUB_API = 'https://api.github.com';
export const GITHUB_API_VERSION = '2022-11-28';
/** The safe size cap for one gist file. */
export const GIST_FILE_LIMIT_BYTES = 10 * 1024 * 1024;
/** GitHub refuses issue bodies longer than this many characters. */
export const GITHUB_BODY_LIMIT = 65_536;
/** GitHub refuses issue titles longer than this many characters. */
export const GITHUB_TITLE_LIMIT = 256;

/** Shown before the user chooses to put the report in a secret gist. */
export const GIST_WARNING =
  'A secret gist is unlisted, not private. It does not show up in search or on your profile, but anyone with the link can open it and read the whole report. Only choose this if everyone who can see the issue is allowed to see the report.';

export interface GitHubOptions extends ClientOptions {
  token: string;
  /** API base URL. Default https://api.github.com. For GitHub Enterprise Server use https://HOST/api/v3. */
  apiBase?: string;
}

export interface GitHubRepoOptions extends GitHubOptions {
  owner: string;
  repo: string;
}

export interface GitHubRepoInfo {
  fullName: string;
  private: boolean;
  htmlUrl: string;
  /** True when the token can push, which also means it can label issues. */
  canPush: boolean;
  /** False when issues are turned off for the repo. */
  issuesEnabled: boolean;
}

export interface CreatedGitHubIssue {
  number: number;
  url: string;
  apiUrl: string;
  /** True when GitHub refused the labels and the issue was made without them. */
  labelsDropped: boolean;
}

export interface CreatedGist {
  id: string;
  htmlUrl: string;
  rawUrl: string;
}

export interface GitHubSendResult {
  issueUrl: string;
  issueNumber: number;
  gistUrl?: string;
  gistRawUrl?: string;
  labelsDropped: boolean;
}

const RepoSchema = z.object({
  full_name: z.string(),
  private: z.boolean(),
  html_url: z.string(),
  has_issues: z.optional(z.boolean()),
  permissions: z.optional(z.object({ push: z.optional(z.boolean()) })),
});

const IssueSchema = z.object({
  number: z.int().check(z.positive()),
  html_url: z.string(),
  url: z.string(),
});

const GistSchema = z.object({
  id: z.string().check(z.minLength(1)),
  html_url: z.string(),
  files: z.record(z.string(), z.nullable(z.object({ raw_url: z.optional(z.string()) }))),
});

const ErrorBodySchema = z.object({
  message: z.optional(z.string()),
  errors: z.optional(
    z.array(z.union([z.string(), z.looseObject({ message: z.optional(z.string()), field: z.optional(z.string()), code: z.optional(z.string()) })])),
  ),
});

const NAME = /^[A-Za-z0-9_.-]+$/;

/** Reads "owner/name", a repo URL or an SSH remote. Returns undefined when it is not a repo. */
export function parseGitHubRepo(input: string): { owner: string; repo: string } | undefined {
  let text = input.trim();
  if (!text) return undefined;
  const ssh = text.match(/^[\w.-]+@[\w.-]+:(.+)$/);
  if (ssh) text = ssh[1]!;
  else if (/^https?:\/\//i.test(text)) {
    try {
      text = new URL(text).pathname;
    } catch {
      return undefined;
    }
  }
  const parts = text.replace(/^\/+/, '').split('/');
  const owner = parts[0];
  const repo = parts[1]?.replace(/\.git$/i, '');
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo) || repo === '.' || repo === '..') return undefined;
  return { owner, repo };
}

interface Ctx {
  fetch: FetchLike;
  base: string;
  token: string;
  signal: AbortSignal | undefined;
}

function context(opts: GitHubOptions): Ctx {
  const token = opts.token?.trim() ?? '';
  if (!token) throw new IntegrationError({ service: 'github', status: 401, message: 'No GitHub token is set. Paste a token in settings first.' });
  const base = (opts.apiBase ?? GITHUB_API).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/i.test(base)) {
    throw new IntegrationError({ service: 'github', status: 400, message: `"${base}" is not a valid GitHub API address. Use https://api.github.com or https://HOST/api/v3.` });
  }
  return { fetch: guardedFrom(opts), base, token, signal: opts.signal };
}

function repoPath(owner: string, repo: string): string {
  if (!NAME.test(owner) || !NAME.test(repo) || repo === '.' || repo === '..' || owner === '.' || owner === '..') {
    throw new IntegrationError({ service: 'github', status: 400, message: `"${owner}/${repo}" is not a valid repository name. Use owner/name, for example acme/shop.` });
  }
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function errorDetail(body: unknown): string {
  const parsed = ErrorBodySchema.safeParse(body);
  if (!parsed.success) return '';
  const parts = (parsed.data.errors ?? []).map((e) => (typeof e === 'string' ? e : e.message ?? [e.field, e.code].filter(Boolean).join(' '))).filter(Boolean);
  return parts.length ? parts.join('; ') : parsed.data.message ?? '';
}

function minutesUntil(resetHeader: string | null): string {
  const reset = Number(resetHeader);
  if (!resetHeader || !Number.isFinite(reset)) return 'Try again later.';
  const minutes = Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60_000));
  return `Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

function githubError(res: Response, body: unknown): IntegrationError {
  const status = res.status;
  const detail = errorDetail(body);
  const said = detail ? ` GitHub said: ${detail}` : '';
  let message: string;
  const rateLimited = res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail);
  if ((status === 403 || status === 429) && rateLimited) {
    message = `GitHub rate limit reached for this token. ${minutesUntil(res.headers.get('x-ratelimit-reset'))}`;
  } else if (status === 401) {
    message = 'GitHub did not accept the token. It is wrong or has expired. Make a new token and paste it in settings.';
  } else if (status === 403) {
    message = `The token has no access to this. Give it access to the repository with Issues set to read and write (and Gists for the report link).${said}`;
  } else if (status === 404) {
    message = 'Repository not found or the token cannot see it. Check the owner and name, and that the token is allowed to see this repository.';
  } else if (status === 410) {
    message = 'Issues are turned off for this repository. Turn them on in the repository settings, or pick another repository.';
  } else if (status === 422) {
    message = `GitHub rejected the data.${said}`;
  } else if (status >= 500) {
    message = `GitHub is having trouble right now (status ${status}). Try again in a few minutes.`;
  } else {
    message = `GitHub answered with status ${status}.${said}`;
  }
  return new IntegrationError({ service: 'github', status, message });
}

async function request<T>(ctx: Ctx, method: string, path: string, schema: z.ZodMiniType<T>, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    Authorization: `Bearer ${ctx.token}`,
  };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (ctx.signal) init.signal = ctx.signal;
  const res = await send(ctx.fetch, 'github', `${ctx.base}${path}`, init);
  const data = await readBody(res);
  if (!res.ok) throw githubError(res, data);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw unexpected('github', res.status, parsed.error);
  return parsed.data;
}

/** Checks that the repo exists and the token can see it. */
export async function verifyGitHub(opts: GitHubRepoOptions): Promise<GitHubRepoInfo> {
  const ctx = context(opts);
  const repo = await request(ctx, 'GET', repoPath(opts.owner, opts.repo), RepoSchema);
  return {
    fullName: repo.full_name,
    private: repo.private,
    htmlUrl: repo.html_url,
    canPush: repo.permissions?.push === true,
    issuesEnabled: repo.has_issues !== false,
  };
}

export interface CreateGitHubIssueOptions extends GitHubRepoOptions {
  title: string;
  body: string;
  labels?: string[];
}

function cleanTitle(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim() || 'Bug report';
  return t.length > GITHUB_TITLE_LIMIT ? `${t.slice(0, GITHUB_TITLE_LIMIT - 1)}…` : t;
}

/** Creates an issue. If GitHub rejects the labels (422), it tries once more without them. */
export async function createGitHubIssue(opts: CreateGitHubIssueOptions): Promise<CreatedGitHubIssue> {
  const ctx = context(opts);
  const path = `${repoPath(opts.owner, opts.repo)}/issues`;
  const title = cleanTitle(opts.title);
  const body = fitBody(opts.body, '', GITHUB_BODY_LIMIT);
  const labels = (opts.labels ?? []).map((l) => l.trim()).filter(Boolean);
  const toResult = (i: z.infer<typeof IssueSchema>, labelsDropped: boolean): CreatedGitHubIssue => ({ number: i.number, url: i.html_url, apiUrl: i.url, labelsDropped });
  if (!labels.length) return toResult(await request(ctx, 'POST', path, IssueSchema, { title, body }), false);
  try {
    return toResult(await request(ctx, 'POST', path, IssueSchema, { title, body, labels }), false);
  } catch (err) {
    if (!(err instanceof IntegrationError) || err.status !== 422) throw err;
    return toResult(await request(ctx, 'POST', path, IssueSchema, { title, body }), true);
  }
}

export interface CreateSecretGistOptions extends GitHubOptions {
  filename: string;
  content: string;
  description: string;
}

function gistFileName(name: string): string {
  const clean = name.replace(/[\\/]+/g, '-').trim();
  return clean || 'reportthebug-report.html';
}

function checkGistSize(content: string): void {
  if (!content) throw new IntegrationError({ service: 'github', status: 400, message: 'The report file is empty, so there is nothing to put in a gist.' });
  const size = byteLength(content);
  if (size > GIST_FILE_LIMIT_BYTES) {
    throw new IntegrationError({
      service: 'github',
      status: 413,
      message: `The report is ${formatMb(size)}, larger than the 10 MB one gist file can hold. Send the issue without a gist and drag the downloaded report into it instead, or record a shorter report.`,
    });
  }
}

/** Creates a secret (unlisted) gist with one file. See GIST_WARNING before offering this. */
export async function createSecretGist(opts: CreateSecretGistOptions): Promise<CreatedGist> {
  checkGistSize(opts.content);
  const ctx = context(opts);
  const filename = gistFileName(opts.filename);
  const gist = await request(ctx, 'POST', '/gists', GistSchema, { description: opts.description, public: false, files: { [filename]: { content: opts.content } } });
  const rawUrl = gist.files[filename]?.raw_url ?? Object.values(gist.files).find((f) => f?.raw_url)?.raw_url;
  if (!rawUrl) throw unexpected('github', 201);
  return { id: gist.id, htmlUrl: gist.html_url, rawUrl };
}

/** Deletes a secret gist by id. A 404 is treated as already deleted. */
export async function deleteSecretGist(opts: GitHubOptions & { gistId: string }): Promise<void> {
  const id = opts.gistId?.trim() ?? '';
  if (!id) throw new IntegrationError({ service: 'github', status: 400, message: 'No gist id was given to delete.' });
  const ctx = context(opts);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    Authorization: `Bearer ${ctx.token}`,
  };
  const init: RequestInit = { method: 'DELETE', headers };
  if (ctx.signal) init.signal = ctx.signal;
  const res = await send(ctx.fetch, 'github', `${ctx.base}/gists/${encodeURIComponent(id)}`, init);
  if (res.ok || res.status === 404) return;
  throw githubError(res, await readBody(res));
}

export interface SendReportToGitHubOptions extends GitHubRepoOptions {
  issue: { title: string; body: string; labels?: string[] };
  report?: { filename: string; html: string };
  /** "gist" puts the report in a secret gist and links it. "none" tells readers the reporter attaches the file. */
  attachAs: 'gist' | 'none';
  /** Reuse a gist that was already created on an earlier attempt instead of uploading a duplicate. */
  existingGist?: CreatedGist;
}

function gistFooter(name: string, gist: CreatedGist): string {
  return [
    '---',
    `**Full report:** [${name}](${gist.htmlUrl}) ([download the file](${gist.rawUrl})). Save it and open it in any browser; it works offline.`,
    '_The report is in a secret gist: unlisted, not private. Anyone with the link can open it._',
  ].join('\n');
}

function attachedFooter(name?: string): string {
  const file = name ? `\`${name}\`` : 'the report file';
  return ['---', `**Full report:** ${file} is attached to this issue by the reporter (downloaded from reportthebug and dropped in here). Open it in any browser; it works offline.`].join('\n');
}

/**
 * Sends a report to GitHub as an issue.
 * With attachAs "gist" the secret gist is made first (unless existingGist is passed), then the issue links it.
 */
export async function sendReportToGitHub(opts: SendReportToGitHubOptions): Promise<GitHubSendResult> {
  const { issue, report, attachAs, existingGist } = opts;
  repoPath(opts.owner, opts.repo);
  if (attachAs === 'gist' && !existingGist) {
    if (!report) throw new IntegrationError({ service: 'github', status: 400, message: 'Sending with a gist needs the report file, and none was given.' });
    checkGistSize(report.html);
  }
  const base: GitHubRepoOptions = { ...opts };
  const labels = issue.labels ?? [];

  if (attachAs === 'none') {
    const body = fitBody(issue.body, attachedFooter(report?.filename), GITHUB_BODY_LIMIT);
    const created = await createGitHubIssue({ ...base, title: issue.title, body, labels });
    return { issueUrl: created.url, issueNumber: created.number, labelsDropped: created.labelsDropped };
  }

  const name = gistFileName(report?.filename ?? 'reportthebug-report.html');
  const gist = existingGist ?? (await createSecretGist({ ...base, filename: name, content: report!.html, description: `reportthebug report: ${cleanTitle(issue.title)}` }));
  const body = fitBody(issue.body, gistFooter(name, gist), GITHUB_BODY_LIMIT);
  try {
    const created = await createGitHubIssue({ ...base, title: issue.title, body, labels });
    return { issueUrl: created.url, issueNumber: created.number, gistUrl: gist.htmlUrl, gistRawUrl: gist.rawUrl, labelsDropped: created.labelsDropped };
  } catch (err) {
    if (!(err instanceof IntegrationError)) throw err;
    throw new IntegrationError({
      service: 'github',
      status: err.status,
      message: `${err.message} The secret gist with the report was already made: ${gist.htmlUrl}. Delete it if you do not need it.`,
      details: { ...err.details, gistUrl: gist.htmlUrl, gistId: gist.id, gistRawUrl: gist.rawUrl },
      cause: err,
    });
  }
}
