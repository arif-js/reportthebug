/**
 * Small local servers that act like the parts of the GitHub REST API and the
 * Linear GraphQL API that reportthebug uses. They keep everything in memory and
 * serve uploaded content back, so unit tests and browser end to end tests can
 * run the full send flows with no account and no network.
 *
 * GitHub: pass `url` as the client's `apiBase`.
 * Linear: pass `endpoint` as the client's `endpoint`.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockError {
  status: number;
  message: string;
}

export interface MockGitHubIssue {
  number: number;
  owner: string;
  repo: string;
  title: string;
  body: string;
  labels: string[];
  html_url: string;
  url: string;
}

export interface MockGist {
  id: string;
  description: string;
  public: boolean;
  files: Record<string, { content: string; raw_url: string }>;
  html_url: string;
}

export interface MockGitHubState {
  repos: string[];
  issues: MockGitHubIssue[];
  gists: MockGist[];
  /** When true, any issue sent with labels gets a 422, like a repo that refuses them. */
  rejectLabels: boolean;
  /** When set, the next API request fails with this answer, then it is cleared. */
  nextError?: MockError;
  /** Every request the server saw, for checks. */
  requests: Array<{ method: string; path: string; authorization?: string }>;
}

export interface MockGitHub {
  /** Base URL, use it as the GitHub client's apiBase. */
  url: string;
  state: MockGitHubState;
  close: () => Promise<void>;
}

export interface MockGitHubOptions {
  /** The token the server accepts. Default "ghp_mock". */
  token?: string;
  /** Repos that exist, as owner/name. Default ["acme/shop"]. */
  repos?: string[];
  port?: number;
}

export interface MockLinearTeam {
  id: string;
  key: string;
  name: string;
}

export interface MockLinearUpload {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  /** Filled once the bytes are PUT. */
  content?: Uint8Array;
  uploadUrl: string;
  assetUrl: string;
}

export interface MockLinearIssue {
  id: string;
  identifier: string;
  teamId: string;
  title: string;
  description: string;
  url: string;
}

export interface MockLinearState {
  teams: MockLinearTeam[];
  uploads: MockLinearUpload[];
  issues: MockLinearIssue[];
  nextError?: MockError;
  requests: Array<{ method: string; path: string; authorization?: string }>;
}

export interface MockLinear {
  url: string;
  /** GraphQL endpoint, use it as the Linear client's endpoint. */
  endpoint: string;
  state: MockLinearState;
  close: () => Promise<void>;
}

export interface MockLinearOptions {
  /** The key the server accepts, sent as is or with "Bearer ". Default "lin_api_mock". */
  apiKey?: string;
  teams?: MockLinearTeam[];
  port?: number;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Cache-Control, X-GitHub-Api-Version, x-mock-upload, x-goog-content-length-range',
  'Access-Control-Expose-Headers': '*',
};

function readBody(req: IncomingMessage): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...headers });
  res.end(JSON.stringify(body));
}

function sendRaw(res: ServerResponse, status: number, body: string | Uint8Array, contentType: string): void {
  res.writeHead(status, { 'Content-Type': contentType, ...CORS });
  res.end(body);
}

/** Answers a browser preflight, allowing every header the request asks for (a wildcard does not cover Authorization). */
function preflight(req: IncomingMessage, res: ServerResponse): void {
  const asked = req.headers['access-control-request-headers'];
  res.writeHead(204, { ...CORS, ...(asked ? { 'Access-Control-Allow-Headers': asked } : {}), 'Access-Control-Max-Age': '600' });
  res.end();
}

async function listen(server: Server, port = 0): Promise<string> {
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: actual } = server.address() as AddressInfo;
  return `http://127.0.0.1:${actual}`;
}

function closer(server: Server): () => Promise<void> {
  return () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
}

let idCounter = 0;
function newId(prefix: string): string {
  idCounter++;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export async function startMockGitHub(opts: MockGitHubOptions = {}): Promise<MockGitHub> {
  const token = opts.token ?? 'ghp_mock';
  const state: MockGitHubState = { repos: opts.repos ?? ['acme/shop'], issues: [], gists: [], rejectLabels: false, requests: [] };
  let base = '';

  const server = createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => send(res, 500, { message: String(err) }));
  });

  const findRepo = (owner: string, repo: string): string | undefined => state.repos.find((r) => r.toLowerCase() === `${owner}/${repo}`.toLowerCase());

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', base).pathname;
    if (method === 'OPTIONS') return preflight(req, res);
    const authorization = req.headers.authorization;
    state.requests.push({ method, path, ...(authorization ? { authorization } : {}) });
    const bytes = await readBody(req);

    let m: RegExpMatchArray | null;

    // Pages a reader would open: raw gist files, gist pages and issue pages. No token needed.
    if (method === 'GET' && (m = path.match(/^\/raw\/gists\/([^/]+)\/(.+)$/))) {
      const gist = state.gists.find((g) => g.id === m![1]);
      const file = gist?.files[decodeURIComponent(m[2]!)];
      return file ? sendRaw(res, 200, file.content, 'text/plain; charset=utf-8') : sendRaw(res, 404, 'Not Found', 'text/plain');
    }
    if (method === 'GET' && (m = path.match(/^\/gist\/([^/]+)$/))) {
      const gist = state.gists.find((g) => g.id === m![1]);
      return gist ? sendRaw(res, 200, `<html><body>Gist ${gist.id}</body></html>`, 'text/html') : sendRaw(res, 404, 'Not Found', 'text/plain');
    }
    if (method === 'GET' && (m = path.match(/^\/web\/([^/]+)\/([^/]+)\/issues\/(\d+)$/))) {
      const issue = state.issues.find((i) => `${i.owner}/${i.repo}` === `${m![1]}/${m![2]}` && i.number === Number(m![3]));
      return issue ? sendRaw(res, 200, `<html><body><h1>${issue.title.replace(/</g, '&lt;')}</h1></body></html>`, 'text/html') : sendRaw(res, 404, 'Not Found', 'text/plain');
    }

    // API from here on.
    if (state.nextError) {
      const e = state.nextError;
      delete state.nextError;
      return send(res, e.status, { message: e.message });
    }
    if (authorization !== `Bearer ${token}`) return send(res, 401, { message: 'Bad credentials', status: '401' });

    if (method === 'GET' && (m = path.match(/^\/repos\/([^/]+)\/([^/]+)$/))) {
      const full = findRepo(m[1]!, m[2]!);
      if (!full) return send(res, 404, { message: 'Not Found', status: '404' });
      return send(res, 200, {
        id: 1,
        full_name: full,
        private: true,
        html_url: `${base}/web/${full}`,
        has_issues: true,
        permissions: { admin: false, push: true, pull: true },
      });
    }

    if (method === 'POST' && (m = path.match(/^\/repos\/([^/]+)\/([^/]+)\/issues$/))) {
      const full = findRepo(m[1]!, m[2]!);
      if (!full) return send(res, 404, { message: 'Not Found', status: '404' });
      const input = parseJson(bytes) as { title?: unknown; body?: unknown; labels?: unknown } | undefined;
      if (!input || typeof input.title !== 'string' || !input.title) {
        return send(res, 422, { message: 'Validation Failed', errors: [{ resource: 'Issue', field: 'title', code: 'missing_field' }] });
      }
      const labels = Array.isArray(input.labels) ? input.labels.filter((l): l is string => typeof l === 'string') : [];
      if (labels.length && state.rejectLabels) {
        return send(res, 422, { message: 'Validation Failed', errors: [{ resource: 'Label', field: 'labels', code: 'invalid' }] });
      }
      const [owner, repo] = full.split('/') as [string, string];
      const number = state.issues.filter((i) => `${i.owner}/${i.repo}` === full).length + 1;
      const issue: MockGitHubIssue = {
        number,
        owner,
        repo,
        title: input.title,
        body: typeof input.body === 'string' ? input.body : '',
        labels,
        html_url: `${base}/web/${full}/issues/${number}`,
        url: `${base}/repos/${full}/issues/${number}`,
      };
      state.issues.push(issue);
      return send(res, 201, { id: 1000 + number, ...issue, labels: labels.map((name) => ({ name })) });
    }

    if (method === 'GET' && (m = path.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/))) {
      const issue = state.issues.find((i) => `${i.owner}/${i.repo}`.toLowerCase() === `${m![1]}/${m![2]}`.toLowerCase() && i.number === Number(m![3]));
      if (!issue) return send(res, 404, { message: 'Not Found' });
      return send(res, 200, { id: 1000 + issue.number, ...issue, labels: issue.labels.map((name) => ({ name })) });
    }

    if (method === 'POST' && path === '/gists') {
      const input = parseJson(bytes) as { description?: unknown; public?: unknown; files?: Record<string, { content?: unknown }> } | undefined;
      const files = input?.files && typeof input.files === 'object' ? input.files : undefined;
      if (!files || !Object.keys(files).length) return send(res, 422, { message: 'Validation Failed', errors: [{ resource: 'Gist', field: 'files', code: 'missing_field' }] });
      const id = newId('g');
      const stored: MockGist['files'] = {};
      for (const [name, f] of Object.entries(files)) {
        if (typeof f?.content !== 'string' || !f.content) return send(res, 422, { message: 'Validation Failed', errors: [{ resource: 'Gist', field: 'files', code: 'missing_field' }] });
        stored[name] = { content: f.content, raw_url: `${base}/raw/gists/${id}/${encodeURIComponent(name)}` };
      }
      const gist: MockGist = { id, description: typeof input?.description === 'string' ? input.description : '', public: input?.public === true, files: stored, html_url: `${base}/gist/${id}` };
      state.gists.push(gist);
      return send(res, 201, gistJson(gist));
    }

    if (method === 'GET' && (m = path.match(/^\/gists\/([^/]+)$/))) {
      const gist = state.gists.find((g) => g.id === m![1]);
      return gist ? send(res, 200, gistJson(gist)) : send(res, 404, { message: 'Not Found' });
    }

    return send(res, 404, { message: 'Not Found' });
  }

  base = await listen(server, opts.port);
  return { url: base, state, close: closer(server) };
}

function gistJson(gist: MockGist): unknown {
  const files: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(gist.files)) {
    files[name] = { filename: name, type: 'text/html', size: new TextEncoder().encode(f.content).length, raw_url: f.raw_url, truncated: false, content: f.content };
  }
  return { id: gist.id, html_url: gist.html_url, public: gist.public, description: gist.description, files };
}

export async function startMockLinear(opts: MockLinearOptions = {}): Promise<MockLinear> {
  const apiKey = opts.apiKey ?? 'lin_api_mock';
  const state: MockLinearState = {
    teams: opts.teams ?? [{ id: 'team-eng-0001', key: 'ENG', name: 'Engineering' }],
    uploads: [],
    issues: [],
    requests: [],
  };
  let base = '';

  const server = createServer((req, res) => {
    void handle(req, res).catch((err: unknown) => send(res, 500, { errors: [{ message: String(err) }] }));
  });

  const gqlError = (res: ServerResponse, status: number, message: string, extensions?: Record<string, unknown>): void =>
    send(res, status, { data: null, errors: [{ message, ...(extensions ? { extensions } : {}) }] });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', base).pathname;
    if (method === 'OPTIONS') return preflight(req, res);
    const authorization = req.headers.authorization;
    state.requests.push({ method, path, ...(authorization ? { authorization } : {}) });
    const bytes = await readBody(req);
    let m: RegExpMatchArray | null;

    if (method === 'PUT' && (m = path.match(/^\/upload\/([^/]+)$/))) {
      const up = state.uploads.find((u) => u.id === m![1]);
      if (!up) return sendRaw(res, 404, 'No such upload', 'text/plain');
      if (req.headers['content-type'] !== up.contentType) return sendRaw(res, 400, 'Content-Type does not match the upload', 'text/plain');
      if (req.headers['x-mock-upload'] !== up.id) return sendRaw(res, 403, 'Missing signed header', 'text/plain');
      if (bytes.length !== up.size) return sendRaw(res, 400, 'Size does not match the upload', 'text/plain');
      up.content = bytes;
      return sendRaw(res, 200, '', 'text/plain');
    }

    if (method === 'GET' && (m = path.match(/^\/assets\/([^/]+)\/(.+)$/))) {
      const up = state.uploads.find((u) => u.id === m![1]);
      if (!up?.content) return sendRaw(res, 404, 'Not Found', 'text/plain');
      return sendRaw(res, 200, up.content, up.contentType);
    }

    if (method === 'GET' && (m = path.match(/^\/issue\/([^/]+)$/))) {
      const issue = state.issues.find((i) => i.identifier === m![1]);
      return issue ? sendRaw(res, 200, `<html><body>${issue.identifier}</body></html>`, 'text/html') : sendRaw(res, 404, 'Not Found', 'text/plain');
    }

    if (method !== 'POST' || path !== '/graphql') return sendRaw(res, 404, 'Not Found', 'text/plain');

    if (state.nextError) {
      const e = state.nextError;
      delete state.nextError;
      return gqlError(res, e.status, e.message);
    }
    if (authorization !== apiKey && authorization !== `Bearer ${apiKey}`) {
      return gqlError(res, 400, 'Authentication required, not authenticated', { type: 'authentication error', code: 'AUTHENTICATION_ERROR' });
    }

    const input = parseJson(bytes) as { query?: unknown; variables?: Record<string, unknown> } | undefined;
    const query = typeof input?.query === 'string' ? input.query : '';
    const vars = input?.variables ?? {};

    if (query.includes('fileUpload(')) {
      const { contentType, filename, size } = vars as { contentType?: unknown; filename?: unknown; size?: unknown };
      if (typeof contentType !== 'string' || typeof filename !== 'string' || typeof size !== 'number') return gqlError(res, 400, 'Argument Validation Error');
      const id = newId('u');
      const up: MockLinearUpload = { id, filename, contentType, size, uploadUrl: `${base}/upload/${id}`, assetUrl: `${base}/assets/${id}/${encodeURIComponent(filename)}` };
      state.uploads.push(up);
      return send(res, 200, {
        data: { fileUpload: { success: true, uploadFile: { uploadUrl: up.uploadUrl, assetUrl: up.assetUrl, contentType, filename, size, headers: [{ key: 'x-mock-upload', value: id }] } } },
      });
    }

    if (query.includes('issueCreate(')) {
      const issueInput = (vars as { input?: { teamId?: unknown; title?: unknown; description?: unknown } }).input;
      const team = state.teams.find((t) => t.id === issueInput?.teamId);
      if (!team) return gqlError(res, 200, 'Entity not found: Team', { type: 'invalid input', code: 'INVALID_INPUT' });
      if (typeof issueInput?.title !== 'string' || !issueInput.title) return gqlError(res, 200, 'Argument Validation Error: title should not be empty');
      const n = state.issues.filter((i) => i.teamId === team.id).length + 1;
      const identifier = `${team.key}-${n}`;
      const issue: MockLinearIssue = {
        id: newId('i'),
        identifier,
        teamId: team.id,
        title: issueInput.title,
        description: typeof issueInput.description === 'string' ? issueInput.description : '',
        url: `${base}/issue/${identifier}`,
      };
      state.issues.push(issue);
      return send(res, 200, { data: { issueCreate: { success: true, issue: { id: issue.id, identifier, url: issue.url } } } });
    }

    if (query.includes('viewer')) {
      return send(res, 200, { data: { viewer: { id: 'user-0001', name: 'Mock User', email: 'mock@example.com' }, teams: { nodes: state.teams } } });
    }

    return gqlError(res, 400, 'Unknown query for the mock server');
  }

  base = await listen(server, opts.port);
  return { url: base, endpoint: `${base}/graphql`, state, close: closer(server) };
}
