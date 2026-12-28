/**
 * Linear client (GraphQL API) that runs with the user's own API key.
 * A personal API key is sent as is. An OAuth token is sent as "Bearer TOKEN";
 * pass it with the prefix and it is sent unchanged.
 */
import * as z from 'zod/mini';
import { IntegrationError } from './errors.js';
import { guardedFrom, type ClientOptions, type FetchLike } from './guard.js';
import { fitBody, readBody, send, toBytes, unexpected } from './http.js';

export const LINEAR_API = 'https://api.linear.app/graphql';
/** Linear refuses issue titles longer than this many characters. */
export const LINEAR_TITLE_LIMIT = 255;
/** A safe cap for an issue description, in characters. */
export const LINEAR_DESCRIPTION_LIMIT = 200_000;

export interface LinearOptions extends ClientOptions {
  apiKey: string;
  /** GraphQL endpoint. Default https://api.linear.app/graphql. */
  endpoint?: string;
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
}

export interface LinearVerifyResult {
  viewer: { id: string; name: string; email?: string };
  teams: LinearTeam[];
}

export interface CreatedLinearIssue {
  id: string;
  identifier: string;
  url: string;
}

export interface LinearSendResult {
  issueUrl: string;
  identifier: string;
  fileUrl?: string;
}

const GqlErrorSchema = z.object({
  message: z.string(),
  extensions: z.optional(
    z.looseObject({ type: z.optional(z.string()), code: z.optional(z.string()), userPresentableMessage: z.optional(z.string()) }),
  ),
});

const GqlEnvelope = z.object({
  data: z.optional(z.unknown()),
  errors: z.optional(z.array(GqlErrorSchema)),
});

const VerifyData = z.object({
  viewer: z.object({ id: z.string(), name: z.string(), email: z.optional(z.nullable(z.string())) }),
  teams: z.object({ nodes: z.array(z.object({ id: z.string(), key: z.string(), name: z.string() })) }),
});

const UploadData = z.object({
  fileUpload: z.object({
    success: z.boolean(),
    uploadFile: z.optional(
      z.nullable(
        z.object({
          uploadUrl: z.string().check(z.minLength(1)),
          assetUrl: z.string().check(z.minLength(1)),
          headers: z._default(z.array(z.object({ key: z.string(), value: z.string() })), []),
        }),
      ),
    ),
  }),
});

const IssueData = z.object({
  issueCreate: z.object({
    success: z.boolean(),
    issue: z.optional(z.nullable(z.object({ id: z.string(), identifier: z.string(), url: z.string() }))),
  }),
});

const VERIFY_QUERY = `query ReportTheBugVerify {
  viewer { id name email }
  teams(first: 100) { nodes { id key name } }
}`;

const UPLOAD_MUTATION = `mutation ReportTheBugFileUpload($contentType: String!, $filename: String!, $size: Int!) {
  fileUpload(contentType: $contentType, filename: $filename, size: $size) {
    success
    uploadFile { uploadUrl assetUrl headers { key value } }
  }
}`;

const ISSUE_MUTATION = `mutation ReportTheBugIssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue { id identifier url }
  }
}`;

interface Ctx {
  fetch: FetchLike;
  endpoint: string;
  apiKey: string;
  signal: AbortSignal | undefined;
}

function context(opts: LinearOptions): Ctx {
  const apiKey = opts.apiKey?.trim() ?? '';
  if (!apiKey) throw new IntegrationError({ service: 'linear', status: 401, message: 'No Linear API key is set. Paste a key in settings first.' });
  const endpoint = opts.endpoint ?? LINEAR_API;
  if (!/^https?:\/\/[^/]+/i.test(endpoint)) throw new IntegrationError({ service: 'linear', status: 400, message: `"${endpoint}" is not a valid Linear API address.` });
  return { fetch: guardedFrom(opts), endpoint, apiKey, signal: opts.signal };
}

function httpMessage(status: number): string {
  if (status === 401 || status === 403) return 'Linear did not accept the API key. It is wrong or was revoked. Make a new key in Linear settings and paste it here.';
  if (status === 429) return 'Linear rate limit reached for this key. Try again in a few minutes.';
  if (status >= 500) return `Linear is having trouble right now (status ${status}). Try again in a few minutes.`;
  return `Linear answered with status ${status}.`;
}

function isAuthError(e: z.infer<typeof GqlErrorSchema>): boolean {
  const ext = e.extensions;
  return ext?.code === 'AUTHENTICATION_ERROR' || /authenticat/i.test(ext?.type ?? '');
}

async function gql<T>(ctx: Ctx, query: string, variables: Record<string, unknown>, schema: z.ZodMiniType<T>): Promise<T> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: ctx.apiKey },
    body: JSON.stringify({ query, variables }),
  };
  if (ctx.signal) init.signal = ctx.signal;
  const res = await send(ctx.fetch, 'linear', ctx.endpoint, init);
  const body = await readBody(res);
  const envelope = GqlEnvelope.safeParse(body);
  const first = envelope.success ? envelope.data.errors?.[0] : undefined;
  if (first) {
    const status = isAuthError(first) ? 401 : res.status;
    throw new IntegrationError({ service: 'linear', status, message: first.message });
  }
  if (!res.ok) throw new IntegrationError({ service: 'linear', status: res.status, message: httpMessage(res.status) });
  if (!envelope.success) throw unexpected('linear', res.status, envelope.error);
  const parsed = schema.safeParse(envelope.data.data);
  if (!parsed.success) throw unexpected('linear', res.status, parsed.error);
  return parsed.data;
}

/** Checks the key and lists the teams it can see. */
export async function verifyLinear(opts: LinearOptions): Promise<LinearVerifyResult> {
  const ctx = context(opts);
  const data = await gql(ctx, VERIFY_QUERY, {}, VerifyData);
  const viewer: LinearVerifyResult['viewer'] = { id: data.viewer.id, name: data.viewer.name };
  if (data.viewer.email) viewer.email = data.viewer.email;
  return { viewer, teams: data.teams.nodes };
}

export interface UploadLinearFileOptions extends LinearOptions {
  filename: string;
  contentType: string;
  content: Uint8Array | string;
}

/** Uploads a file to Linear's storage and returns its asset URL. */
export async function uploadLinearFile(opts: UploadLinearFileOptions): Promise<string> {
  const ctx = context(opts);
  const bytes = toBytes(opts.content);
  const filename = opts.filename.replace(/[\\/]+/g, '-').trim() || 'reportthebug-report.html';
  const data = await gql(ctx, UPLOAD_MUTATION, { contentType: opts.contentType, filename, size: bytes.length }, UploadData);
  const upload = data.fileUpload.uploadFile;
  if (!data.fileUpload.success || !upload) throw new IntegrationError({ service: 'linear', status: 200, message: 'Linear did not give an upload address for the report file. Try again.' });

  const headers: Record<string, string> = {};
  for (const h of upload.headers) headers[h.key] = h.value;
  headers['Content-Type'] = opts.contentType;
  headers['Cache-Control'] = 'public, max-age=31536000';
  const init: RequestInit = { method: 'PUT', headers, body: bytes };
  if (ctx.signal) init.signal = ctx.signal;
  const res = await send(ctx.fetch, 'linear', upload.uploadUrl, init);
  if (!res.ok) {
    throw new IntegrationError({ service: 'linear', status: res.status, message: `The report file upload to Linear failed (status ${res.status}). Try again.` });
  }
  return upload.assetUrl;
}

export interface CreateLinearIssueOptions extends LinearOptions {
  teamId: string;
  title: string;
  description: string;
}

function cleanTitle(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim() || 'Bug report';
  return t.length > LINEAR_TITLE_LIMIT ? `${t.slice(0, LINEAR_TITLE_LIMIT - 1)}…` : t;
}

/** Creates an issue in a team. */
export async function createLinearIssue(opts: CreateLinearIssueOptions): Promise<CreatedLinearIssue> {
  const ctx = context(opts);
  const input = { teamId: opts.teamId, title: cleanTitle(opts.title), description: fitBody(opts.description, '', LINEAR_DESCRIPTION_LIMIT) };
  const data = await gql(ctx, ISSUE_MUTATION, { input }, IssueData);
  const issue = data.issueCreate.issue;
  if (!data.issueCreate.success || !issue) throw new IntegrationError({ service: 'linear', status: 200, message: 'Linear did not create the issue. Check the team and try again.' });
  return { id: issue.id, identifier: issue.identifier, url: issue.url };
}

export interface SendReportToLinearOptions extends LinearOptions {
  teamId: string;
  issue: { title: string; body: string };
  report?: { filename: string; html: string };
}

function mdLinkText(text: string): string {
  return text.replace(/[[\]\\]/g, (c) => `\\${c}`);
}

/** Uploads the report file (when given), then creates the issue with a link to it. */
export async function sendReportToLinear(opts: SendReportToLinearOptions): Promise<LinearSendResult> {
  const { issue, report } = opts;
  let fileUrl: string | undefined;
  let footer = '';
  if (report) {
    fileUrl = await uploadLinearFile({ ...opts, filename: report.filename, contentType: 'text/html', content: report.html });
    footer = `---\n**Full report:** [${mdLinkText(report.filename)}](${fileUrl}). Download it and open it in any browser; it works offline.`;
  }
  const description = fitBody(issue.body, footer, LINEAR_DESCRIPTION_LIMIT);
  const created = await createLinearIssue({ ...opts, title: issue.title, description });
  return fileUrl ? { issueUrl: created.url, identifier: created.identifier, fileUrl } : { issueUrl: created.url, identifier: created.identifier };
}
