// Checks that a release can be cut: every published package and server.json carry the same
// version, and (with --tag) that the git tag matches it. Run in CI on every push, and again
// by the release workflow before anything is published.
import { readFileSync } from 'node:fs';

const PUBLISHED = ['packages/bundle-schema', 'packages/capture-core', 'packages/mcp'];
const args = process.argv.slice(2);
const tagIndex = args.indexOf('--tag');
const tag = tagIndex >= 0 ? args[tagIndex + 1] : undefined;

const problems = [];
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const versions = PUBLISHED.map((dir) => {
  const pkg = read(`${dir}/package.json`);
  if (pkg.private) problems.push(`${pkg.name} is marked private, so it cannot be published`);
  return { name: pkg.name, version: pkg.version };
});
const version = versions[0].version;
for (const v of versions) if (v.version !== version) problems.push(`${v.name} is ${v.version}, expected ${version}`);

const server = read('server.json');
const mcp = read('packages/mcp/package.json');
if (server.version !== version) problems.push(`server.json version is ${server.version}, expected ${version}`);
if (server.packages?.[0]?.version !== version) problems.push(`server.json packages[0].version is ${server.packages?.[0]?.version}, expected ${version}`);
if (server.packages?.[0]?.identifier !== mcp.name) problems.push(`server.json packages[0].identifier must be ${mcp.name}`);
if (mcp.mcpName !== server.name) problems.push(`packages/mcp/package.json mcpName must be ${server.name}`);
if (server.description.length > 100) problems.push(`server.json description has ${server.description.length} characters; the MCP Registry allows 100`);
if (tag && tag !== `v${version}`) problems.push(`tag ${tag} does not match version v${version}`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`release check ok: ${versions.map((v) => v.name).join(', ')} at ${version}${tag ? `, tag ${tag}` : ''}`);
