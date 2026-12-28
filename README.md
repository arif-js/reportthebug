<div align="center">

<img src="docs/media/icon.png" alt="reportthebug icon: a green bug between code brackets" width="112" height="112">

# reportthebug

**One click bug reports that your AI agent can read and fix.**

A Chrome extension saves the replay, console errors, network calls and steps in a single local HTML file. An MCP server lets Claude, Cursor or any MCP client read the report and find the cause.

[![npm](https://img.shields.io/npm/v/reportthebug-mcp)](https://www.npmjs.com/package/reportthebug-mcp)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/gbehmjaldkponikohijgmneichoecoff?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/reportthebug/gbehmjaldkponikohijgmneichoecoff)
[![CI](https://github.com/arif-js/reportthebug/actions/workflows/ci.yml/badge.svg)](https://github.com/arif-js/reportthebug/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-8A2BE2)](https://modelcontextprotocol.io)
[![Glama](https://glama.ai/mcp/servers/arif-js/reportthebug/badges/score.svg)](https://glama.ai/mcp/servers/arif-js/reportthebug)
[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/arif-js/reportthebug)
[![Node](https://img.shields.io/node/v/reportthebug-mcp)](https://nodejs.org)
[![GitHub stars](https://img.shields.io/github/stars/arif-js/reportthebug?style=social)](https://github.com/arif-js/reportthebug)

[What it does](#what-it-does) · [Use it](#use-it) · [For AI agents](#for-ai-agents) · [Packages](#packages) · [Develop](#develop) · [Docs](#docs)

</div>

---

![A coupon bug on the sample cart, then the review page creates a GitHub issue, then the report opened offline: likely cause, steps, console, network and replay](docs/media/demo.gif)

Status: version 0.2.0. Available on the [Chrome Web Store](https://chromewebstore.google.com/detail/reportthebug/gbehmjaldkponikohijgmneichoecoff) and npm.

## What it does

- **Catches the bug that already happened.** With site access on, the extension keeps the last few minutes of a tab (3 by default), so pressing Report after the bug still has it. The buffer survives reloads.
- **Everything in one file.** The report is one HTML file with a replay of the page, the steps taken, console errors with stack traces, every request with status, timing and bodies, layout problems, a screenshot and device details, all on one timeline. It opens offline in any browser.
- **Private by default.** Passwords, typed values, Authorization and Cookie headers, tokens in URLs, JWTs and API keys are masked before anything is saved. A scan lists anything else that looks private (emails, card numbers) before you save. Nothing leaves your computer until you choose where it goes, and offline mode turns every upload off.
- **Safe to open.** The report file allows only its own script: captured page code never runs, and the file makes no network requests.
- **Send it anywhere.** Save the file, copy a Markdown summary, or create a GitHub or Linear issue with your own token.
- **Made for AI agents.** `reportthebug-mcp` lets Claude and other MCP clients read a report: errors mapped back to your source files, failed requests, the timeline before the error, and a ranked list of likely causes.

## Use it

1. Install [reportthebug from the Chrome Web Store](https://chromewebstore.google.com/detail/reportthebug/gbehmjaldkponikohijgmneichoecoff).
2. Open the page with the bug, click the reportthebug icon and turn on site access, so the last few minutes are kept.
3. When something breaks, press **Report bug** (or Alt+Shift+B). Check the review page, draw on the screenshot, then save the file or send an issue.

To load the extension by hand instead, download `reportthebug-extension-<version>.zip` from the [latest release](https://github.com/arif-js/reportthebug/releases/latest) and unzip it, or build `packages/extension-reporter/build` from source:

```
pnpm install
pnpm --filter @reportthebug/extension-reporter build
```

Then open `chrome://extensions`, turn on Developer mode, press **Load unpacked** and pick that folder.

Try it on the sample apps, each seeded with a known bug:

```
pnpm --filter reportthebug-samples serve
```

## For AI agents

See [packages/mcp/README.md](packages/mcp/README.md). To add it to Claude Code, run this in your project folder:

```
claude mcp add reportthebug -- npx -y reportthebug-mcp
```

## Packages

| Package | What it is |
| --- | --- |
| `packages/capture-core` | Shared capture: steps, replay, network, console, masking, rolling buffer, bundle format. Also used by clickspec |
| `packages/bundle-schema` | The versioned bundle format |
| `packages/report-tools` | Reads reports and answers questions about them |
| `packages/report-viewer` | Builds the single file HTML report |
| `packages/integrations` | GitHub and Linear clients |
| `packages/ui-kit` | Shared extension UI parts on Raditail |
| `packages/extension-reporter` | The Chrome extension |
| `packages/mcp` | The MCP server |
| `samples` | Sample apps with seeded bugs |

## Develop

```
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm e2e
```

`pnpm e2e` needs Playwright browsers (`pnpm exec playwright install --with-deps chromium firefox webkit`); CI runs it on every push.

## Releases

A tagged release publishes `reportthebug-bundle-schema`, `reportthebug-capture-core` and `reportthebug-mcp` to npm with provenance from GitHub Actions, attaches the Chrome extension zip to the GitHub Release, and lists the MCP server on the MCP Registry.

## Docs

- [Privacy policy](docs/privacy.md): what the extension records, how long it is kept, and when it leaves your computer
- [Technical analysis](docs/technical-analysis.md): architecture, components, MCP tools
- [Edge cases](docs/edge-cases.md)
- [Goals and test cases](docs/goals-and-tests.md): the definition of done for version 1

## Support

If reportthebug helped you, please consider giving it a star on GitHub or leaving a review on the [Chrome Web Store](https://chromewebstore.google.com/detail/gbehmjaldkponikohijgmneichoecoff/reviews).

Found a bug or have a suggestion? Open an [issue](https://github.com/arif-js/reportthebug/issues).

## License

MIT. See [LICENSE](LICENSE).
