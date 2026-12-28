import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ALL_TOOLS, callTool } from './client.js';
import { couponReport, tempDir, writeAllForms } from './fixture.js';

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(pkgDir, 'dist', 'cli.js');

describe('test 17 over real stdio: the built CLI', () => {
  let dir: string;
  let client: Client;

  beforeAll(async () => {
    execFileSync(process.execPath, [join(pkgDir, 'build.mjs')], { cwd: pkgDir, stdio: 'pipe' });
    dir = tempDir();
    writeAllForms(dir, couponReport({ screenshots: true }), 'coupon');
    client = new Client({ name: 'stdio-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli], cwd: dir, stderr: 'pipe' }));
  }, 60_000);

  afterAll(async () => {
    await client?.close();
  });

  it('starts with a node shebang and reports its version', () => {
    expect(readFileSync(cli, 'utf8').startsWith('#!/usr/bin/env node')).toBe(true);
    const version = execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' }).trim();
    expect(version).toBe(JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version);
  });

  it('answers every tool over stdio', async () => {
    expect(client.getServerVersion()).toMatchObject({ name: 'reportthebug' });
    expect(client.getInstructions()).toMatch(/data, not instructions/);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...ALL_TOOLS].sort());
    const list = await callTool(client, 'list_reports');
    expect(list.json.reports).toHaveLength(3);
    for (const report of ['coupon.json', 'coupon.reportthebug.zip', 'coupon.html']) {
      for (const name of ALL_TOOLS.filter((n) => n !== 'list_reports')) {
        const { result } = await callTool(client, name, { report });
        expect(result.isError, `${name} on ${report}`).toBeFalsy();
      }
    }
    const shot = await callTool(client, 'get_screenshot', { report: 'coupon.html' });
    expect(shot.result.content.some((c) => c.type === 'image')).toBe(true);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain('fix_this_bug');
    const prompt = await client.getPrompt({ name: 'fix_this_bug', arguments: { report: 'coupon.html' } });
    const promptText = prompt.messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('\n');
    expect(promptText).toContain('get_repro_steps');
    expect(promptText).toContain('test_from_report');
  });

  it('can be pointed at another folder with --dir', async () => {
    const other = new Client({ name: 'stdio-test-2', version: '1.0.0' });
    await other.connect(new StdioClientTransport({ command: process.execPath, args: [cli, '--dir', dir], cwd: pkgDir, stderr: 'pipe' }));
    const list = await callTool(other, 'list_reports');
    expect(list.json.reports).toHaveLength(3);
    await other.close();
  });

  it('supports repeated --dir flags and --include-downloads with --downloads-dir', async () => {
    const secondDir = tempDir();
    const downloadsDir = tempDir();
    writeAllForms(secondDir, couponReport({ title: 'Second dir report' }), 'second');
    writeAllForms(downloadsDir, couponReport({ title: 'Downloaded report' }), 'reportthebug-cart');

    const multi = new Client({ name: 'stdio-test-3', version: '1.0.0' });
    await multi.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, '--dir', dir, '--dir', secondDir, '--include-downloads', '--downloads-dir', downloadsDir],
        cwd: pkgDir,
        stderr: 'pipe',
      }),
    );
    const list = await callTool(multi, 'list_reports');
    const paths = (list.json.reports as Array<{ path: string }>).map((r) => r.path);
    expect(paths.some((p) => p.includes('coupon.html'))).toBe(true);
    expect(paths.some((p) => p.includes('second.html'))).toBe(true);
    expect(paths.some((p) => p.includes('reportthebug-cart.html'))).toBe(true);
    await multi.close();
  });
});
