#!/usr/bin/env node
/** reportthebug-mcp: starts the MCP server over stdio. Nothing listens on a port. */
import { statSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, VERSION } from './server.js';

const HELP = `reportthebug-mcp ${VERSION}

A local MCP server over stdio that lets AI agents read reportthebug bug reports.
All tools are read only and never post anything.

Usage:
  reportthebug-mcp [--dir <folder>]... [--include-downloads] [--downloads-dir <folder>]

Options:
  --dir <folder>            Folder to look for reports in and resolve relative paths from.
                            Can be repeated to search multiple folders.
                            Default: the folder the server was started in.
  --include-downloads       Also check the Downloads folder for reportthebug-* files by default.
  --downloads-dir <folder>  Override the Downloads folder path.
  --version                 Print the version.
  --help                    Print this help.

Environment variables:
  REPORTTHEBUG_DIR                 One or more folders separated by ${delimiter}.
  REPORTTHEBUG_INCLUDE_DOWNLOADS   Set to 1 or true to check Downloads by default.
`;

function assertDirectory(dir: string): void {
  try {
    if (!statSync(dir).isDirectory()) fail(`${dir} is not a folder.`);
  } catch {
    fail(`${dir} does not exist.`);
  }
}

function main(argv: string[]): void {
  const dirs: string[] = [];
  let includeDownloads = /^(1|true|yes)$/i.test(process.env.REPORTTHEBUG_INCLUDE_DOWNLOADS ?? '');
  let downloadsDir: string | undefined;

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
      const value = argv[++i];
      if (!value) fail(`${arg} needs a folder.`);
      dirs.push(value);
      continue;
    }
    if (arg.startsWith('--dir=')) {
      const value = arg.slice('--dir='.length);
      if (!value) fail('--dir needs a folder.');
      dirs.push(value);
      continue;
    }
    if (arg.startsWith('--cwd=')) {
      const value = arg.slice('--cwd='.length);
      if (!value) fail('--cwd needs a folder.');
      dirs.push(value);
      continue;
    }
    if (arg === '--include-downloads') {
      includeDownloads = true;
      continue;
    }
    if (arg === '--downloads-dir') {
      const value = argv[++i];
      if (!value) fail('--downloads-dir needs a folder.');
      downloadsDir = value;
      continue;
    }
    if (arg.startsWith('--downloads-dir=')) {
      const value = arg.slice('--downloads-dir='.length);
      if (!value) fail('--downloads-dir needs a folder.');
      downloadsDir = value;
      continue;
    }
    fail(`Unknown option ${arg}. Run reportthebug-mcp --help.`);
  }

  if (dirs.length === 0 && process.env.REPORTTHEBUG_DIR) {
    for (const part of process.env.REPORTTHEBUG_DIR.split(delimiter)) {
      if (part.trim()) dirs.push(part.trim());
    }
  }
  const resolvedDirs = dirs.length > 0 ? dirs.map((d) => resolve(d)) : [resolve(process.cwd())];
  for (const d of resolvedDirs) assertDirectory(d);

  const resolvedDownloads = downloadsDir ? resolve(downloadsDir) : undefined;
  if (resolvedDownloads) assertDirectory(resolvedDownloads);

  const [cwd, ...extraDirs] = resolvedDirs;

  // The client went away: stop quietly instead of crashing on a closed pipe.
  process.stdout.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE') process.exit(0);
    throw err;
  });
  const server = createServer({
    cwd: cwd!,
    ...(extraDirs.length ? { extraDirs } : {}),
    includeDownloads,
    ...(resolvedDownloads ? { downloadsDir: resolvedDownloads } : {}),
  });
  const transport = new StdioServerTransport();
  server.connect(transport).then(
    () => process.stderr.write(`reportthebug-mcp ${VERSION} ready (stdio), reading reports from ${resolvedDirs.join(', ')}\n`),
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
