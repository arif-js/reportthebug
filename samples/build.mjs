// Builds the sample apps into dist/: minified scripts with source maps, like a real deploy.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'public'), out, { recursive: true });

for (const app of ['cart', 'orders', 'profile', 'strict']) {
  await build({
    entryPoints: [join(root, 'src', app, 'main.ts')],
    bundle: true,
    minify: true,
    sourcemap: 'external',
    format: 'iife',
    target: 'es2020',
    outfile: join(out, app, 'assets', 'app.min.js'),
    sourceRoot: '',
    logLevel: 'warning',
  });
  cpSync(join(root, 'src', app, 'index.html'), join(out, app, 'index.html'));
}
mkdirSync(join(out, 'hostile'), { recursive: true });
cpSync(join(root, 'src', 'hostile', 'index.html'), join(out, 'hostile', 'index.html'));
console.log(`samples built in ${out}`);
