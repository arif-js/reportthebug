import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { readFileSync, renameSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createRepoSourceMapLoader } from '../src/index.js';
import { connect } from './client.js';
import { couponReport, tempDir, writeFile } from './fixture.js';

const CART_TS = [
  'export interface Cart {',
  '  items: { price: number }[];',
  '  coupon?: { discount: number };',
  '}',
  '',
  'export function total(cart: Cart): number {',
  '  let sum = 0;',
  '  for (const item of cart.items) sum += item.price;',
  '  return sum;',
  '}',
  '',
  'export function applyCoupon(cart: Cart): number {',
  '  return total(cart) - cart.coupon!.discount;',
  '}',
  '',
].join('\n');

const MAIN_TS = "import { applyCoupon } from './cart';\n(globalThis as Record<string, unknown>).apply = () => applyCoupon({ items: [] });\n";

/** Builds the sample app like a real project: minified with an external source map. */
async function buildSampleApp(repo: string, opts: { sourcesContent: boolean }): Promise<{ column: number }> {
  writeFile(join(repo, 'src', 'cart.ts'), CART_TS);
  writeFile(join(repo, 'src', 'main.ts'), MAIN_TS);
  await build({
    entryPoints: [join(repo, 'src', 'main.ts')],
    bundle: true,
    minify: true,
    sourcemap: 'external',
    sourcesContent: opts.sourcesContent,
    outfile: join(repo, 'dist', 'assets', 'app.min.js'),
    format: 'iife',
    logLevel: 'silent',
  });
  const js = readFileSync(join(repo, 'dist', 'assets', 'app.min.js'), 'utf8');
  // The browser throws where the minified code reads ".discount"; columns in stacks are 1 based.
  return { column: js.indexOf('.discount') + 1 };
}

describe('test 18: get_errors maps a minified stack to the original file and line', () => {
  let repo: string;
  let column: number;
  let session: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    repo = tempDir('bc-repo-');
    ({ column } = await buildSampleApp(repo, { sourcesContent: false }));
    writeFile(join(repo, 'reports', 'coupon.json'), JSON.stringify(couponReport({ column })));
    // A decoy map with the same name inside node_modules must lose to the app's own map.
    writeFile(join(repo, 'node_modules', 'other', 'app.min.js.map'), JSON.stringify({ version: 3, sources: ['decoy.ts'], names: [], mappings: 'AAAA' }));
    session = await connect(tempDir('bc-cwd-'));
  });

  afterAll(async () => {
    await session.close();
  });

  it('gives short paths when the repo is opened through a link', async () => {
    const link = join(tempDir('bc-link-'), 'my repo');
    symlinkSync(tempDir('bc-real-'), link);
    await buildSampleApp(link, { sourcesContent: false });
    const loaded = await createRepoSourceMapLoader(link)('http://localhost:4173/assets/app.min.js');
    expect(loaded?.map.sources).toEqual(['src/cart.ts', 'src/main.ts']);
  });

  it('returns the original .ts file, line and snippet', async () => {
    const { json, result } = await session.call('get_errors', { report: join(repo, 'reports', 'coupon.json'), repoRoot: repo });
    expect(result.isError).toBeFalsy();
    const [error] = json.errors as Array<{ location: string; snippet: string; frames: Array<{ original?: { file: string; line: number } }> }>;
    expect(error!.location).toMatch(/^src\/cart\.ts:13:\d+$/);
    expect(error!.snippet).toBe('return total(cart) - cart.coupon!.discount;');
    expect(error!.frames[0]!.original).toMatchObject({ file: 'src/cart.ts', line: 13 });
    expect(json.sourceMaps).toMatchObject({ repoRoot: repo, mappedFrames: 2 });
    expect((json.sourceMaps as { mapsUsed: string[] }).mapsUsed).toEqual(['dist/assets/app.min.js.map']);
  });

  it('uses sourcesContent when the map carries the source', async () => {
    const repo2 = tempDir('bc-repo2-');
    const built = await buildSampleApp(repo2, { sourcesContent: true });
    writeFile(join(repo2, 'r.json'), JSON.stringify(couponReport({ column: built.column })));
    const { json } = await session.call('get_errors', { report: join(repo2, 'r.json'), repoRoot: repo2 });
    expect((json.errors as Array<{ snippet: string }>)[0]!.snippet).toBe('return total(cart) - cart.coupon!.discount;');
  });

  it('follows a sourceMappingURL comment when the map has another name', async () => {
    const repo3 = tempDir('bc-repo3-');
    const built = await buildSampleApp(repo3, { sourcesContent: false });
    const assets = join(repo3, 'dist', 'assets');
    renameSync(join(assets, 'app.min.js.map'), join(assets, 'maps-app.json'));
    const js = readFileSync(join(assets, 'app.min.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '').trimEnd();
    writeFile(join(assets, 'app.min.js'), `${js}\n//# sourceMappingURL=maps-app.json\n`);
    const loader = createRepoSourceMapLoader(repo3);
    const loaded = await loader('http://localhost:4173/assets/app.min.js');
    expect(loaded?.map.sources).toEqual(['src/cart.ts', 'src/main.ts']);
    writeFile(join(repo3, 'r.json'), JSON.stringify(couponReport({ column: built.column })));
    const { json } = await session.call('get_errors', { report: join(repo3, 'r.json'), repoRoot: repo3 });
    expect((json.errors as Array<{ location: string }>)[0]!.location).toMatch(/^src\/cart\.ts:13:/);
  });

  it('never fetches a remote source map and leaves the frame unmapped', async () => {
    const repo4 = tempDir('bc-repo4-');
    writeFile(join(repo4, 'dist', 'app.min.js'), 'var a=1;\n//# sourceMappingURL=https://example.invalid/app.min.js.map\n');
    const loader = createRepoSourceMapLoader(repo4);
    expect(await loader('http://localhost:4173/assets/app.min.js')).toBeUndefined();
  });

  it('leaves frames as they are when no map is found and says so', async () => {
    const empty = tempDir('bc-empty-');
    writeFile(join(empty, 'r.json'), JSON.stringify(couponReport({ column })));
    const { json } = await session.call('get_errors', { report: join(empty, 'r.json'), repoRoot: empty });
    expect((json.errors as Array<{ location: string }>)[0]!.location).toBe(`http://localhost:4173/assets/app.min.js:1:${column}`);
    expect(json.sourceMaps).toMatchObject({ mappedFrames: 0 });
  });

  it('gives a clear error when repoRoot does not exist', async () => {
    const { result, json } = await session.call('get_errors', { report: join(repo, 'reports', 'coupon.json'), repoRoot: join(repo, 'nope') });
    expect(result.isError).toBe(true);
    expect(String(json.error)).toMatch(/repoRoot/);
  });
});
