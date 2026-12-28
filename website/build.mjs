import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(root, '..');
const out = join(root, 'dist');
const samplesDist = join(repoRoot, 'samples', 'dist');
const mediaDir = join(repoRoot, 'docs', 'media');

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'assets'), { recursive: true });
mkdirSync(join(out, 'privacy'), { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'app.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'es2020',
  outfile: join(out, 'assets', 'site.js'),
  logLevel: 'warning',
});

cpSync(join(root, 'src', 'index.html'), join(out, 'index.html'));
cpSync(join(root, 'src', 'styles.css'), join(out, 'styles.css'));
cpSync(join(root, 'src', 'privacy', 'index.html'), join(out, 'privacy', 'index.html'));

for (const asset of ['icon.svg', 'icon.png', 'social-preview.png']) {
  cpSync(join(mediaDir, asset), join(out, asset));
}

if (!existsSync(samplesDist)) {
  throw new Error(`Missing samples/dist. Run "pnpm --filter reportthebug-samples build" first.`);
}

for (const entry of ['cart', 'orders', 'profile', 'strict', 'shared.css']) {
  cpSync(join(samplesDist, entry), join(out, entry), { recursive: true });
}

const headers = [
  '/*',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: no-referrer',
  '',
  '/strict/*',
  "  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'",
  '',
].join('\n');

writeFileSync(join(out, '_headers'), headers, 'utf8');
console.log(`website built in ${out}`);
