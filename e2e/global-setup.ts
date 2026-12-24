import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Builds the test extension and the small capture script the viewer tests inject. */
export default async function globalSetup(): Promise<void> {
  const root = fileURLToPath(new URL('..', import.meta.url));
  execFileSync(process.execPath, [join(root, 'packages/extension-reporter/scripts/build.mjs'), '--test'], { stdio: 'inherit' });
  await build({
    entryPoints: [join(root, 'e2e/capture-entry.ts')],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    conditions: ['source'],
    outfile: join(root, 'e2e/.build/capture.js'),
    logLevel: 'warning',
  });
}
