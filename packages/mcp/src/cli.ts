#!/usr/bin/env node
/** reportthebug-mcp: starts the MCP server over stdio. Nothing listens on a port. */
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, VERSION } from './server.js';

const HELP = `reportthebug-mcp ${VERSION}

A local MCP server over stdio that lets AI agents read reportthebug bug reports.
All tools are read only and never post anything.

Usage:
  reportthebug-mcp [--dir <folder>]

Options:
  --dir <folder>   Folder to look for reports in and to resolve relative paths from.
                   Default: the folder the server was started in.
  --version        Print the version.
  --help           Print this help.
`;

function main(argv: string[]): void {
  let dir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP);
      return;
    }
    if (arg === '--version' || arg === '-v') {
      process.stdout.write(`${VERSION}\n`);
      return;
    }
    if (arg === '--dir' || arg === '--cwd') {
      dir = argv[++i];
      if (!dir) fail(`${arg} needs a folder.`);
      continue;
    }
    if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
      continue;
    }
    fail(`Unknown option ${arg}. Run reportthebug-mcp --help.`);
  }
  const cwd = resolve(dir ?? process.env.REPORTTHEBUG_DIR ?? process.cwd());
  try {
    if (!statSync(cwd).isDirectory()) fail(`${cwd} is not a folder.`);
  } catch {
    fail(`${cwd} does not exist.`);
  }
  // The client went away: stop quietly instead of crashing on a closed pipe.
  process.stdout.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE') process.exit(0);
    throw err;
  });
  const server = createServer({ cwd });
  const transport = new StdioServerTransport();
  server.connect(transport).then(
    () => process.stderr.write(`reportthebug-mcp ${VERSION} ready (stdio), reading reports from ${cwd}\n`),
    (err: unknown) => fail(err instanceof Error ? err.message : String(err)),
  );
  const shutdown = () => {
    void server.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function fail(message: string): never {
  process.stderr.write(`reportthebug-mcp: ${message}\n`);
  process.exit(1);
}

main(process.argv.slice(2));
