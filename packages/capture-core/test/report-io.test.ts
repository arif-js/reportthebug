import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EMBED_ID, readReportFile } from '../src/index.js';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'reports');

describe('v2 test 14: readReportFile loads golden v1 report fixtures identically', () => {
  it('loads HTML, zip and JSON fixtures to the exact same bundle', () => {
    const jsonText = readFileSync(join(fixturesDir, 'v1-cart.json'), 'utf8');
    const zipBytes = new Uint8Array(readFileSync(join(fixturesDir, 'v1-cart.reportthebug.zip')));
    const htmlText = readFileSync(join(fixturesDir, 'v1-cart.html'), 'utf8');

    const fromJson = readReportFile(jsonText);
    const fromZip = readReportFile(zipBytes);
    const fromHtml = readReportFile(htmlText);

    expect(fromJson.format).toBe('json');
    expect(fromZip.format).toBe('zip');
    expect(fromHtml.format).toBe('html');

    expect(fromZip.bundle).toEqual(fromJson.bundle);
    expect(fromHtml.bundle).toEqual(fromJson.bundle);

    expect(fromJson.bundle.schemaVersion).toBe(1);
    expect(fromJson.bundle.steps).toHaveLength(2);
    expect(fromJson.bundle.console).toHaveLength(1);
    expect(fromJson.bundle.network).toHaveLength(1);
    expect(fromJson.bundle.screenshots).toHaveLength(1);
  });

  it('throws a clear error when an HTML file has no embedded report', () => {
    expect(() => readReportFile(`<!doctype html><html><body>No ${EMBED_ID} here</body></html>`)).toThrow(/no embedded bug report/i);
  });
});
