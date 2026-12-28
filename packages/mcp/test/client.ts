import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createServer, type ServerOptions } from '../src/index.js';

export interface Called {
  result: CallToolResult;
  /** The first text block parsed as JSON. */
  json: Record<string, unknown>;
  /** Every text block joined, for secret checks. */
  text: string;
}

export async function connect(
  cwd: string,
  opts: Omit<ServerOptions, 'cwd'> = {},
): Promise<{ client: Client; call: (name: string, args?: Record<string, unknown>) => Promise<Called>; close: () => Promise<void> }> {
  const server = createServer({ cwd, downloadsDir: null, ...opts });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return {
    client,
    call: (name, args = {}) => callTool(client, name, args),
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

export async function callTool(client: Client, name: string, args: Record<string, unknown> = {}): Promise<Called> {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const texts = result.content.filter((c): c is { type: 'text'; text: string } => c.type === 'text').map((c) => c.text);
  const first = texts[0] ?? '{}';
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(first) as Record<string, unknown>;
  } catch {
    throw new Error(`Tool ${name} did not return JSON: ${first.slice(0, 200)}`);
  }
  return { result, json, text: texts.join('\n') };
}

export const ALL_TOOLS = ['list_reports', 'get_report_summary', 'get_errors', 'get_failed_requests', 'get_repro_steps', 'get_timeline', 'get_screenshot', 'find_suspects', 'draft_issue'];
