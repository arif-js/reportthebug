# AGENTS.md: reportthebug

<!-- agent-protocol:start -->
> **Maintainer notes.** If a `STATUS.md` file exists in this folder, read it before any change and update it before you finish. It holds private working notes and is not part of this repository: never commit it, and never copy from it into tracked files.
<!-- agent-protocol:end -->

This is the single source of agent instructions for every tool. `CLAUDE.md` and `GEMINI.md` only point here. Edit this file, never those.

## 1. What this is

reportthebug is a Chrome extension that turns a bug into one complete report in one click: replay, console errors, network calls, steps and device details, saved as one offline HTML file or a GitHub or Linear issue, with secrets masked. An MCP server lets AI agents read reports and find the cause. It also hosts the shared capture packages that clickspec uses. Stage: version 1 built, not released yet. Stack: TypeScript, pnpm workspaces, Chrome Manifest V3 extension (React, Raditail, Tailwind 3, built with esbuild), rrweb, fflate, zod (zod/mini in the shared packages and the report file), the official MCP TypeScript SDK, Vitest, Playwright.

## 2. Source of truth docs

- `docs/goals-and-tests.md`: the definition of done for version 1 and every test case. Wins on conflict.
- `docs/technical-analysis.md`: architecture, components, MCP tools.
- `docs/edge-cases.md`: required behavior for edge cases.

## 3. Commands

Setup:

```
pnpm install
```

Unit tests, lint, typecheck, build:

```
pnpm test
pnpm lint
pnpm typecheck
pnpm build
```

Browser tests (need Playwright browsers; CI runs them on every push):

```
pnpm exec playwright install --with-deps chromium firefox webkit
pnpm e2e
```

Sample apps with seeded bugs on http://localhost:4173:

```
pnpm --filter reportthebug-samples serve
```

Build the extension (load `packages/extension-reporter/build` as an unpacked extension):

```
pnpm --filter @reportthebug/extension-reporter build
```

Pack the shared packages for other projects before they are on npm:

```
pnpm pack:shared
```

## 4. Architecture map

- `packages/bundle-schema/`: shared versioned bundle format, zod/mini (published to npm later, also used by clickspec)
- `packages/capture-core/`: shared capture of steps with locators, DOM changes (rrweb), network, console, layout shifts, masking, the rolling buffer with IndexedDB chunks, bundle assembly, the redaction scan, zip and inline formats (published to npm later, also used by clickspec)
- `packages/report-tools/`: opens reports and answers questions about them (summary, source mapped errors, failed requests, timeline, suspects, Markdown, issue drafts). Used by the viewer, the extension and the MCP server
- `packages/report-viewer/`: builds the single file HTML report; `src/runtime/` is the viewer itself (plain TypeScript, no framework, so captured text is only ever set as text), bundled by `scripts/build-runtime.mjs` into `src/generated/runtime.ts` (not committed)
- `packages/integrations/`: GitHub and Linear clients with the offline guard; `test/mock-servers.ts` imitates both APIs for tests
- `packages/ui-kit/`: shared popup and panel parts on Raditail
- `packages/extension-reporter/`: the Chrome extension. `page-hook.ts` (page world: console, network, layout shifts), `content.ts` (isolated world: steps, replay, buffer), `background.ts` (chunk store, script registration, report drafts), `offscreen.ts` (tab video), `src/pages/` (popup, settings, review page with the screenshot editor)
- `packages/mcp/`: `reportthebug-mcp`, the MCP server over stdio
- `samples/`: sample apps with seeded bugs (cart: thrown error, orders: failed request, profile: broken layout) plus a strict CSP page and a page full of scripts
- `e2e/`: Playwright tests with the extension loaded, and viewer tests in Chromium, Firefox and WebKit

Packages point their `exports` at `src` through a `source` condition, so tests and builds use the sources directly; `dist` is only for packing.

## 5. Non negotiable rules

- Nothing is uploaded unless the user chooses where it goes; offline mode turns every integration off.
- Inputs, Authorization, Cookie and token like URL values are masked before anything is saved.
- The replay runs in a sandboxed iframe with scripts off; captured page code must never run in the viewer.
- MCP tools are read only and never post anything.
- `capture-core` and `bundle-schema` must stay free of reportthebug only logic and follow semver, because clickspec depends on them.
- No server cost: everything runs on the user's machine, in the browser, or in the user's own CI.
- Never commit secrets, tokens or `.env` files.

## 6. Conventions

- Work in a loop for every phase: write the tests first, build, run them, fix, and repeat until every test for that phase passes. A phase is not done while any of its tests fail.
- TypeScript strict mode, zod for every external input, Vitest for unit tests.
- UI uses Raditail components and stays consistent across screens.
- Docs use simple words and no em dashes; commands go in code blocks with no inline comments.

## 7. Release, deploy and store sync

- Not released yet.
- Release pipeline: `.github/workflows/release.yml` runs only on a `v*` tag and publishes to npm through OIDC Trusted Publishing, then calls `.github/workflows/mcp-registry.yml`. `scripts/check-release.mjs` (run in CI) checks that every published package and `server.json` carry one version; with `--publish` it also refuses what cannot be published yet.
- Glama: `Dockerfile` builds and starts `reportthebug-mcp` over stdio and `glama.json` names `arif-js` as maintainer. The `Glama image` workflow (`.github/workflows/glama.yml`, every push on any branch) builds the image and runs `scripts/mcp-smoke.sh`; keep both passing whenever the MCP package or its build changes.
- npm names: published packages are unscoped (`reportthebug-bundle-schema`, `reportthebug-capture-core`, `reportthebug-mcp`) under the maintainer's own npm account; there is no npm organization.
- Demo GIF: `.github/workflows/demo.yml` is run by hand and uploads `docs/media/demo.gif` as an artifact.
- Ask the maintainer before any version change, tag, npm publish, Chrome Web Store upload, MCP Registry listing or deploy.
- Releases publish from GitHub Actions with npm OIDC Trusted Publishing; never `npm publish` locally.

## 8. Known gaps and hazards

- Chrome can stop the extension's background worker when idle, so the rolling buffer lives in the content script and is flushed every two seconds to IndexedDB (extension origin) through the worker.
- GitHub has no public API to attach files to issues. The extension either saves the file for the user to drag into the issue, or (opt in, with a warning) puts it in a secret gist, which is unlisted, not private.
- The replay needs a full snapshot before the window starts, so the DOM recorder takes a new one every 30 seconds and a bundle keeps the last one before its window.
- Requests from web workers and service workers are not captured (each report says so).
- Without site access, Report injects capture on the spot (activeTab), so the report covers only that moment and says so.
- The test build (`build.mjs --test`) grants all sites up front and exposes a test hook in the worker; never ship it.

## 9. Definition of done

- All tests in `docs/goals-and-tests.md` for the current phase pass.
- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass, and the CI browser tests (`pnpm e2e`) pass.
