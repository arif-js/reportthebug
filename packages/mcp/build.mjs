import { build } from 'esbuild';
import { chmodSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies ?? {});
const external = deps.flatMap((d) => [d, `${d}/*`]);

rmSync(join(here, 'dist'), { recursive: true, force: true });

const result = await build({
  entryPoints: { cli: join(here, 'src/cli.ts'), index: join(here, 'src/index.ts') },
  outdir: join(here, 'dist'),
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  conditions: ['source'],
  external,
  sourcemap: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
});

const bundledPackages = new Set();
for (const out of Object.values(result.metafile.outputs)) {
  for (const [input, info] of Object.entries(out.inputs)) {
    if (info.bytesInOutput === 0) continue;
    const m = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(input);
    if (m) bundledPackages.add(m[1]);
  }
}
const imported = new Set();
for (const out of Object.values(result.metafile.outputs)) {
  for (const imp of out.imports) if (imp.external && !imp.path.startsWith('node:')) imported.add(imp.path.split('/').slice(0, imp.path.startsWith('@') ? 2 : 1).join('/'));
}
const missing = [...imported].filter((name) => !deps.includes(name));
if (missing.length) {
  console.error(`dist imports packages that are not dependencies: ${missing.join(', ')}`);
  process.exit(1);
}
if (bundledPackages.size) {
  console.error(`npm packages were bundled into dist; add them to dependencies instead: ${[...bundledPackages].join(', ')}`);
  process.exit(1);
}

chmodSync(join(here, 'dist/cli.js'), 0o755);
console.log('built dist/cli.js and dist/index.js');
