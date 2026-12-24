import { describe, expect, it } from 'vitest';
import { IntegrationError, createLinearIssue, sendReportToLinear, uploadLinearFile, verifyLinear } from '../src/index.js';
import { createFakeFetch, jsonResponse, type RecordedCall } from './fake-fetch.js';

const apiKey = 'lin_api_testkey';
const endpoint = 'https://api.linear.app/graphql';

const uploadAnswer = {
  data: {
    fileUpload: {
      success: true,
      uploadFile: {
        uploadUrl: 'https://storage.example.com/upload/abc?sig=1',
        assetUrl: 'https://uploads.linear.app/abc/reportthebug-cart.html',
        headers: [{ key: 'x-goog-content-length-range', value: '0,1000000' }],
      },
    },
  },
};

const issueAnswer = {
  data: {
    issueCreate: {
      success: true,
      issue: { id: 'issue-uuid', identifier: 'ENG-42', url: 'https://linear.app/acme/issue/ENG-42/cart-crash' },
    },
  },
};

function gqlBody(call: RecordedCall): { query: string; variables?: Record<string, unknown> } {
  return call.json as { query: string; variables?: Record<string, unknown> };
}

async function caught(p: Promise<unknown>): Promise<IntegrationError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IntegrationError);
  return err as IntegrationError;
}

describe('Linear request shapes', () => {
  it('verifyLinear queries viewer and teams with the key sent as is', async () => {
    const fake = createFakeFetch(() =>
      jsonResponse(200, {
        data: {
          viewer: { id: 'u1', name: 'Ada', email: 'ada@example.com' },
          teams: { nodes: [{ id: 't1', key: 'ENG', name: 'Engineering' }] },
        },
      }),
    );
    const out = await verifyLinear({ apiKey, fetch: fake.fetch });
    expect(out).toEqual({ viewer: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, teams: [{ id: 't1', key: 'ENG', name: 'Engineering' }] });
    const call = fake.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(endpoint);
    expect(call.headers['authorization']).toBe(apiKey);
    expect(call.headers['content-type']).toBe('application/json');
    const body = gqlBody(call);
    expect(body.query).toContain('viewer');
    expect(body.query).toMatch(/teams[\s\S]*nodes[\s\S]*id[\s\S]*key[\s\S]*name/);
  });

  it('sends an OAuth token with its Bearer prefix untouched', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { data: { viewer: { id: 'u1', name: 'Ada' }, teams: { nodes: [] } } }));
    await verifyLinear({ apiKey: 'Bearer oauth-token', fetch: fake.fetch });
    expect(fake.calls[0]?.headers['authorization']).toBe('Bearer oauth-token');
  });

  it('uses a custom endpoint', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { data: { viewer: { id: 'u1', name: 'Ada' }, teams: { nodes: [] } } }));
    await verifyLinear({ apiKey, endpoint: 'http://127.0.0.1:9999/graphql', fetch: fake.fetch });
    expect(fake.calls[0]?.url).toBe('http://127.0.0.1:9999/graphql');
  });

  it('uploadLinearFile asks for an upload URL, then PUTs the bytes with the given headers', async () => {
    const fake = createFakeFetch((call) => (call.url === endpoint ? jsonResponse(200, uploadAnswer) : new Response(null, { status: 200 })));
    const url = await uploadLinearFile({ apiKey, filename: 'reportthebug-cart.html', contentType: 'text/html', content: '<html>héllo</html>', fetch: fake.fetch });
    expect(url).toBe('https://uploads.linear.app/abc/reportthebug-cart.html');
    expect(fake.calls).toHaveLength(2);

    const mutation = gqlBody(fake.calls[0]!);
    expect(mutation.query).toContain('fileUpload(');
    expect(mutation.query).toMatch(/uploadFile[\s\S]*uploadUrl[\s\S]*assetUrl[\s\S]*headers[\s\S]*key[\s\S]*value/);
    const size = new TextEncoder().encode('<html>héllo</html>').length;
    expect(mutation.variables).toEqual({ contentType: 'text/html', filename: 'reportthebug-cart.html', size });

    const put = fake.calls[1]!;
    expect(put.method).toBe('PUT');
    expect(put.url).toBe('https://storage.example.com/upload/abc?sig=1');
    expect(put.headers['content-type']).toBe('text/html');
    expect(put.headers['cache-control']).toBe('public, max-age=31536000');
    expect(put.headers['x-goog-content-length-range']).toBe('0,1000000');
    expect(put.headers['authorization']).toBeUndefined();
    expect(new TextDecoder().decode(put.bytes)).toBe('<html>héllo</html>');
  });

  it('uploadLinearFile accepts bytes', async () => {
    const fake = createFakeFetch((call) => (call.url === endpoint ? jsonResponse(200, uploadAnswer) : new Response(null, { status: 200 })));
    const bytes = new Uint8Array([1, 2, 3, 4]);
    await uploadLinearFile({ apiKey, filename: 'a.bin', contentType: 'application/octet-stream', content: bytes, fetch: fake.fetch });
    expect(gqlBody(fake.calls[0]!).variables?.size).toBe(4);
    expect(Array.from(fake.calls[1]!.bytes!)).toEqual([1, 2, 3, 4]);
  });

  it('a failed PUT becomes an IntegrationError', async () => {
    const fake = createFakeFetch((call) => (call.url === endpoint ? jsonResponse(200, uploadAnswer) : new Response('denied', { status: 403 })));
    const err = await caught(uploadLinearFile({ apiKey, filename: 'a.html', contentType: 'text/html', content: 'x', fetch: fake.fetch }));
    expect(err.service).toBe('linear');
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/upload/i);
  });

  it('createLinearIssue sends issueCreate with team, title and description', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, issueAnswer));
    const out = await createLinearIssue({ apiKey, teamId: 't1', title: 'Cart crash', description: '## Summary', fetch: fake.fetch });
    expect(out).toEqual({ id: 'issue-uuid', identifier: 'ENG-42', url: 'https://linear.app/acme/issue/ENG-42/cart-crash' });
    const body = gqlBody(fake.calls[0]!);
    expect(body.query).toContain('issueCreate(');
    expect(body.variables).toEqual({ input: { teamId: 't1', title: 'Cart crash', description: '## Summary' } });
  });

  it('issueCreate with success false is an error', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { data: { issueCreate: { success: false, issue: null } } }));
    const err = await caught(createLinearIssue({ apiKey, teamId: 't1', title: 'T', description: 'D', fetch: fake.fetch }));
    expect(err.message).toMatch(/did not create/i);
  });
});

describe('sendReportToLinear', () => {
  const report = { filename: 'reportthebug-cart.html', html: '<html>full report</html>' };

  it('uploads the file first, then creates the issue with a link to it', async () => {
    const fake = createFakeFetch((call) => {
      if (call.method === 'PUT') return new Response(null, { status: 200 });
      return gqlBody(call).query.includes('fileUpload(') ? jsonResponse(200, uploadAnswer) : jsonResponse(200, issueAnswer);
    });
    const out = await sendReportToLinear({ apiKey, teamId: 't1', issue: { title: 'Cart crash', body: '## Summary' }, report, fetch: fake.fetch });
    expect(fake.calls.map((c) => (c.method === 'PUT' ? 'PUT' : gqlBody(c).query.includes('fileUpload(') ? 'fileUpload' : 'issueCreate'))).toEqual(['fileUpload', 'PUT', 'issueCreate']);
    expect(out).toEqual({ issueUrl: 'https://linear.app/acme/issue/ENG-42/cart-crash', identifier: 'ENG-42', fileUrl: 'https://uploads.linear.app/abc/reportthebug-cart.html' });
    const input = (gqlBody(fake.calls[2]!).variables as { input: { description: string; title: string } }).input;
    expect(input.title).toBe('Cart crash');
    expect(input.description.startsWith('## Summary')).toBe(true);
    expect(input.description).toContain('[reportthebug-cart.html](https://uploads.linear.app/abc/reportthebug-cart.html)');
  });

  it('without a report it only creates the issue', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, issueAnswer));
    const out = await sendReportToLinear({ apiKey, teamId: 't1', issue: { title: 'T', body: 'B' }, fetch: fake.fetch });
    expect(fake.calls).toHaveLength(1);
    expect(out).toEqual({ issueUrl: 'https://linear.app/acme/issue/ENG-42/cart-crash', identifier: 'ENG-42' });
    expect((gqlBody(fake.calls[0]!).variables as { input: { description: string } }).input.description).toBe('B');
  });

  it('when the upload fails, no issue is created', async () => {
    const fake = createFakeFetch((call) => (call.method === 'PUT' ? new Response(null, { status: 500 }) : jsonResponse(200, uploadAnswer)));
    await caught(sendReportToLinear({ apiKey, teamId: 't1', issue: { title: 'T', body: 'B' }, report, fetch: fake.fetch }));
    expect(fake.calls).toHaveLength(2);
  });
});

describe('Linear error mapping', () => {
  it('a GraphQL errors array becomes an IntegrationError with the first message', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { data: null, errors: [{ message: 'Team not found' }, { message: 'second' }] }));
    const err = await caught(createLinearIssue({ apiKey, teamId: 'nope', title: 'T', description: 'D', fetch: fake.fetch }));
    expect(err.service).toBe('linear');
    expect(err.message).toBe('Team not found');
  });

  it('an authentication error is reported with status 401', async () => {
    const fake = createFakeFetch(() =>
      jsonResponse(400, { errors: [{ message: 'Authentication required, not authenticated', extensions: { type: 'authentication error', code: 'AUTHENTICATION_ERROR' } }] }),
    );
    const err = await caught(verifyLinear({ apiKey, fetch: fake.fetch }));
    expect(err.status).toBe(401);
    expect(err.message).toBe('Authentication required, not authenticated');
  });

  it('a non JSON error page is mapped by status', async () => {
    const fake = createFakeFetch(() => new Response('Bad gateway', { status: 502 }));
    const err = await caught(verifyLinear({ apiKey, fetch: fake.fetch }));
    expect(err.status).toBe(502);
    expect(err.message).toMatch(/Linear is having trouble/i);
  });

  it('a rate limit answer says so', async () => {
    const fake = createFakeFetch(() => new Response('', { status: 429 }));
    const err = await caught(verifyLinear({ apiKey, fetch: fake.fetch }));
    expect(err.message).toMatch(/rate limit/i);
  });

  it('a network failure becomes status 0', async () => {
    const fake = createFakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const err = await caught(verifyLinear({ apiKey, fetch: fake.fetch }));
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/could not reach Linear/i);
  });

  it('an unexpected answer shape is rejected', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, { data: { viewer: 'nope' } }));
    const err = await caught(verifyLinear({ apiKey, fetch: fake.fetch }));
    expect(err.message).toMatch(/did not expect/i);
  });

  it('an empty key is refused without a call', async () => {
    const fake = createFakeFetch(() => jsonResponse(200, {}));
    const err = await caught(verifyLinear({ apiKey: '', fetch: fake.fetch }));
    expect(err.status).toBe(401);
    expect(fake.calls).toHaveLength(0);
  });
});
