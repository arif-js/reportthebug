/**
 * Goal tests 17 to 19 on the real seeded reports the extension tests saved, through the built
 * MCP server over stdio (the same way an MCP client or the Inspector talks to it). It also
 * prints what an agent would read, which is the evidence for the manual test 20.
 * Runs after extension.spec.ts in the same project.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { REPORTS_DIR, ROOT } from './helpers';

const SEEDED = ['cart-thrown-error', 'orders-failed-request', 'profile-broken-layout'];
const SECRETS = ['sample-secret-token-123456', 'BOGUS'];

let client: Client;

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; json: Record<string, unknown>; isImage: boolean }> {
  const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }>; isError?: boolean };
  expect(result.isError ?? false, `${name} failed: ${result.content[0]?.text ?? ''}`).toBe(false);
  const text = result.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
  return { text, json: JSON.parse(result.content.find((c) => c.type === 'text')?.text ?? '{}') as Record<string, unknown>, isImage: result.content.some((c) => c.type === 'image') };
}

test.beforeAll(async () => {
  client = new Client({ name: 'e2e', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(ROOT, 'packages/mcp/dist/cli.js'), '--dir', REPORTS_DIR] }));
});

test.afterAll(async () => {
  await client?.close();
});

test('test 17 and 19: every tool answers on each seeded report, with secrets still masked', async () => {
  for (const name of SEEDED) expect(existsSync(join(REPORTS_DIR, `${name}.html`)), `${name}.html was saved by the extension tests`).toBe(true);
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toContain('get_repro_steps');
  const { prompts } = await client.listPrompts();
  expect(prompts.map((p) => p.name)).toContain('fix_this_bug');

  const listed = await call('list_reports', {});
  expect(listed.text).toContain('cart-thrown-error');
  for (const name of SEEDED) {
    const report = join(REPORTS_DIR, `${name}.html`);
    const answers = [
      await call('get_report_summary', { report }),
      await call('get_errors', { report, repoRoot: join(ROOT, 'samples') }),
      await call('get_failed_requests', { report }),
      await call('get_repro_steps', { report }),
      await call('get_timeline', { report, around: 'first-error' }),
      await call('get_screenshot', { report }),
      await call('find_suspects', { report }),
      await call('draft_issue', { report }),
    ];
    expect(answers[5]!.isImage).toBe(true);
    for (const a of answers) for (const secret of SECRETS) expect(a.text).not.toContain(secret);
  }

  const repro = await call('get_repro_steps', { report: join(REPORTS_DIR, 'cart-thrown-error.html') });
  const steps = repro.json.steps as Array<{ type: string; masked?: boolean; envVar?: string; firstErrorAfter?: boolean; locator?: { value?: string } }>;
  expect(steps.some((s) => s.type === 'input' && s.masked === true && !!s.envVar)).toBe(true);
  expect(steps.some((s) => s.firstErrorAfter === true && s.locator?.value === 'apply-coupon')).toBe(true);
});

test('test 18: a minified stack trace maps to the original file and line in the sample repo', async () => {
  const errors = await call('get_errors', { report: join(REPORTS_DIR, 'cart-thrown-error.html'), repoRoot: join(ROOT, 'samples') });
  const text = errors.text;
  expect(text).toContain('src/cart/cart.ts');
  expect(text).toContain('(coupon as Coupon).discount');
});

test('test 20 evidence: what an agent reads for each seeded bug', async () => {
  for (const name of SEEDED) {
    const report = join(REPORTS_DIR, `${name}.html`);
    const suspects = await call('find_suspects', { report });
    const errors = await call('get_errors', { report, repoRoot: join(ROOT, 'samples') });
    const failed = await call('get_failed_requests', { report });
    console.log(`\n===== ${name} =====\n[find_suspects] ${suspects.text}\n[get_errors] ${errors.text.slice(0, 3000)}\n[get_failed_requests] ${failed.text.slice(0, 2000)}`);
  }
});
