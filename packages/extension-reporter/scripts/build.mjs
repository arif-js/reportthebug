// Builds the Chrome extension into build/ (or build-test/ with --test) and a zip in dist/.
// The test build also grants access to all sites up front, so browser tests need no prompts.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import { readdirSync, statSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const test = process.argv.includes('--test');
const out = join(root, test ? 'build-test' : 'build');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

execFileSync(process.execPath, [join(root, '../report-viewer/scripts/build-runtime.mjs')], { stdio: 'inherit' });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  minify: !test,
  sourcemap: test ? 'inline' : false,
  target: 'chrome120',
  conditions: ['source'],
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"', __REPORTTHEBUG_VERSION__: JSON.stringify(pkg.version), __REPORTTHEBUG_TEST__: JSON.stringify(test) },
  logLevel: 'warning',
};

await build({ ...common, entryPoints: { 'page-hook': join(root, 'src/page-hook.ts'), content: join(root, 'src/content.ts'), offscreen: join(root, 'src/offscreen.ts') }, outdir: out, format: 'iife' });
await build({ ...common, entryPoints: { background: join(root, 'src/background.ts') }, outdir: out, format: 'esm' });
await build({
  ...common,
  entryPoints: { popup: join(root, 'src/pages/popup.tsx'), options: join(root, 'src/pages/options.tsx'), review: join(root, 'src/pages/review.tsx') },
  outdir: out,
  format: 'iife',
  jsx: 'automatic',
});

const tailwind = join(dirname(require.resolve('tailwindcss/package.json')), 'lib/cli.js');
execFileSync(process.execPath, [tailwind, '-c', join(root, 'tailwind.config.mjs'), '-i', join(root, 'src/pages/styles.css'), '-o', join(out, 'styles.css'), '--minify'], { stdio: 'pipe' });
cpSync(join(dirname(require.resolve('raditail/package.json')), 'dist/theme/styles.css'), join(out, 'raditail.css'));
for (const page of ['popup', 'options', 'review']) cpSync(join(root, `src/pages/${page}.html`), join(out, `${page}.html`));
cpSync(join(root, 'src/offscreen.html'), join(out, 'offscreen.html'));
execFileSync(process.execPath, [join(root, 'scripts/icons.mjs'), join(out, 'icons')], { stdio: 'pipe' });

const icons = { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' };
const manifest = {
  manifest_version: 3,
  name: 'reportthebug',
  short_name: 'reportthebug',
  version: pkg.version,
  description: 'One click bug reports: replay, console errors, network calls and steps in one private file.',
  minimum_chrome_version: '120',
  icons,
  action: { default_title: 'Report a bug', default_popup: 'popup.html', default_icon: icons },
  background: { service_worker: 'background.js', type: 'module' },
  options_page: 'options.html',
  permissions: ['activeTab', 'scripting', 'storage', 'unlimitedStorage', 'offscreen', 'tabCapture', 'clipboardWrite'],
  host_permissions: test ? ['<all_urls>'] : [],
  optional_host_permissions: ['<all_urls>'],
  commands: { report: { suggested_key: { default: 'Alt+Shift+B' }, description: 'Report a bug in this tab' } },
  content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
};
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

if (!test) {
  const files = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else files[full.slice(out.length + 1)] = readFileSync(full);
    }
  };
  walk(out);
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist', `reportthebug-extension-${pkg.version}.zip`), zipSync(files));
}
const size = (f) => (statSync(join(out, f)).size / 1024).toFixed(0);
console.log(`extension built in ${out}: content ${size('content.js')} KB, page hook ${size('page-hook.js')} KB, worker ${size('background.js')} KB, review ${size('review.js')} KB`);
