import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { EMBED_ID, EMBED_TYPE } from '@reportthebug/report-tools';
import { connect } from './client.js';
import { couponReport, tempDir, writeFile } from './fixture.js';

describe('corrupted reports', () => {
  let session: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    const dir = tempDir();
    writeFile(join(dir, 'good.json'), JSON.stringify(couponReport()));
    writeFile(join(dir, 'broken.reportthebug.zip'), 'PK this is not really a zip');
    writeFile(join(dir, 'broken.html'), `<!doctype html><html><body><script type="${EMBED_TYPE}" id="${EMBED_ID}">not-base64-gzip!!</script></body></html>`);
    writeFile(join(dir, 'broken.json'), '{"schemaVersion": 1, "meta": {"id": "half');
    writeFile(join(dir, 'future.json'), JSON.stringify({ ...couponReport(), schemaVersion: 99 }));
    session = await connect(dir);
  });

  afterAll(async () => {
    await session.close();
  });

  it('list_reports lists broken files with an error note instead of crashing', async () => {
    const { json, result } = await session.call('list_reports');
    expect(result.isError).toBeFalsy();
    const reports = json.reports as Array<{ path: string; error?: string; id?: string }>;
    const byPath = Object.fromEntries(reports.map((r) => [r.path, r]));
    expect(byPath['good.json']!.error).toBeUndefined();
    expect(byPath['good.json']!.id).toBeTruthy();
    for (const p of ['broken.reportthebug.zip', 'broken.html', 'broken.json', 'future.json']) {
      expect(byPath[p], p).toBeDefined();
      expect(byPath[p]!.error, p).toMatch(/\S/);
    }
    expect(byPath['future.json']!.error).toMatch(/newer/);
    expect(json.unreadable).toBe(4);
  });

  for (const file of ['broken.reportthebug.zip', 'broken.html', 'broken.json']) {
    it(`other tools give a clear error for ${file}`, async () => {
      for (const tool of ['get_report_summary', 'get_errors', 'get_failed_requests', 'get_timeline', 'get_screenshot', 'find_suspects', 'draft_issue']) {
        const { result, json } = await session.call(tool, { report: file });
        expect(result.isError, tool).toBe(true);
        expect(String(json.error)).toContain(`Could not read the report at ${file}`);
      }
    });
  }

  it('rejects bad input with a validation error', async () => {
    const result = await session.client.callTool({ name: 'get_errors', arguments: { report: 'good.json', limit: 0 } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/limit/);
  });
});
